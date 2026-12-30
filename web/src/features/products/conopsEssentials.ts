import type { ConopsDraftContext, ConopsScenario, DraftConopsField, DraftKpiSuggestion, Product, ProductConops, ProductKpi, ProductVisionContext, Project } from '../../api/types'
import { actorRows, buildConops } from './conopsDocument'
import { AI_KPI, AI_ROLE, filled, withoutLabel } from './conopsShared'
import { retainedScenarios } from './conopsScenarios'
import { conopsDraftContext, draftableFields } from './conopsDraft'
import { countAiHoles } from './conopsText'

// Lot H3 de l'audit « mission CONOPS » : après « Tout préparer par l'IA »,
// trois essentiels restaient vides alors que l'IA pouvait les préparer —
// les mesures d'efficacité, le rôle de chaque acteur, les fiches complètes
// des scénarios retenus. Chacun arrive « à relire » comme le reste ; les
// chiffres que personne n'a donnés restent « [à chiffrer] » (contrôle
// « aucun trou », lot H2).


interface FieldSpec {
  key: string
  label: string
  hint: string
}

const withFields = (product: Product, missions: Project[], fields: FieldSpec[]): ConopsDraftContext => ({ ...conopsDraftContext(product, missions, []), fields })

// --- Fiches de scénario ---

const DETAILS: { part: string; label: string; hint: string; missing: (sc: ConopsScenario) => boolean }[] = [
  { part: 'trigger', label: 'déclencheur', hint: 'Une phrase : l’événement qui lance le scénario.', missing: (sc) => !filled(sc.trigger) },
  {
    part: 'decisionWho',
    label: 'point de décision — qui décide',
    hint: 'Le rôle (tel qu’il figure sur la carte) qui prend la décision clé du scénario : un acteur qui intervient à l’une de ses étapes.',
    missing: (sc) => !filled(sc.decisionPoint?.who),
  },
  {
    part: 'decisionWhat',
    label: 'point de décision — ce qui est décidé',
    hint: 'Ce qui est tranché, en commençant par « de » ou « s’il faut » (ex. « d’engager les moyens », « s’il faut regrouper les appels »).',
    missing: (sc) => !filled(sc.decisionPoint?.what),
  },
  { part: 'decisionWhen', label: 'point de décision — à quel moment', hint: 'L’étape du scénario où la décision se prend.', missing: (sc) => !filled(sc.decisionPoint?.who) && !filled(sc.decisionPoint?.when) },
  {
    part: 'decisionInfo',
    label: 'point de décision — sur quelle information',
    hint: 'Ce que le décideur sait ou voit à ce moment.',
    missing: (sc) => !filled(sc.decisionPoint?.who) && !filled(sc.decisionPoint?.information),
  },
  { part: 'outcome', label: 'résultat', hint: 'Une phrase : l’état final quand le scénario se termine.', missing: (sc) => !filled(sc.outcome) },
  {
    part: 'success',
    label: 'critère de succès',
    hint: 'Observable et mesurable (délai, taux…) ; « [à chiffrer] » si la valeur n’est pas connue.',
    missing: (sc) => !filled(sc.successCriterion),
  },
]

export function scenarioDetailContext(product: Product, missions: Project[]): ConopsDraftContext | null {
  const fields = retainedScenarios(product.conops).flatMap((sc) =>
    DETAILS.filter((d) => d.missing(sc)).map((d) => ({ key: `scn:${sc.id}:${d.part}`, label: `${sc.code} « ${sc.title?.trim() || 'sans titre'} » — ${d.label}`, hint: d.hint })),
  )
  return fields.length > 0 ? withFields(product, missions, fields) : null
}

// Les fiches complétées : seuls les champs encore vides sont remplis ; le
// scénario passe « à relire ».
// Intitulés qu'une réponse de l'IA peut répéter en tête (lot I4).
const DETAIL_LABELS: Record<string, string[]> = {
  trigger: ['Déclencheur'],
  decisionWho: ['Point de décision — qui décide', 'Qui décide', 'Point de décision', 'Décideur'],
  decisionWhat: ['Point de décision — ce qui est décidé', 'Ce qui est décidé', 'Décision'],
  decisionWhen: ['Point de décision — à quel moment', 'À quel moment', 'Moment de la décision', 'Quand'],
  decisionInfo: ['Point de décision — sur quelle information', 'Sur quelle information', 'Information pour décider', 'Information'],
  outcome: ['Résultat attendu', 'Résultat'],
  success: ['Critère de succès'],
}

export function applyScenarioDetails(c: ProductConops, drafts: DraftConopsField[]): { conops: ProductConops; completed: string[] } {
  const byScenario = new Map<string, Record<string, string>>()
  for (const d of drafts) {
    const m = /^scn:(.+):(trigger|decisionWho|decisionWhat|decisionWhen|decisionInfo|outcome|success)$/.exec(d.key)
    const text = m && d.text?.trim() ? withoutLabel(d.text, DETAIL_LABELS[m[2]]) : ''
    if (!m || !text) continue
    byScenario.set(m[1], { ...(byScenario.get(m[1]) ?? {}), [m[2]]: text })
  }
  const completed: string[] = []
  const scenarios = c.scenarios.map((sc) => {
    const parts = byScenario.get(sc.id)
    if (!parts) return sc
    const dp = sc.decisionPoint ?? {}
    const next: ConopsScenario = {
      ...sc,
      trigger: filled(sc.trigger) ? sc.trigger : (parts.trigger ?? sc.trigger),
      outcome: filled(sc.outcome) ? sc.outcome : (parts.outcome ?? sc.outcome),
      successCriterion: filled(sc.successCriterion) ? sc.successCriterion : (parts.success ?? sc.successCriterion),
      // Lot K4 : chaque partie du point de décision se complète si elle est
      // vide ; rien de ce qui est écrit n'est remplacé.
      decisionPoint: {
        ...dp,
        who: filled(dp.who) ? dp.who : (parts.decisionWho ?? dp.who),
        what: filled(dp.what) ? dp.what : (parts.decisionWhat ?? dp.what),
        when: filled(dp.when) ? dp.when : (parts.decisionWhen ?? dp.when),
        information: filled(dp.information) ? dp.information : (parts.decisionInfo ?? dp.information),
      },
    }
    completed.push(sc.id)
    return next
  })
  const pending = new Set([...(c.aiPending ?? []), ...completed.map((id) => `scenario:${id}`)])
  return { conops: { ...c, scenarios, aiPending: [...pending] }, completed }
}

// --- Rôles des acteurs ---

export function roleContext(product: Product, missions: Project[]): ConopsDraftContext | null {
  const fields = actorRows(product, missions)
    .filter((a) => !filled(a.role))
    .map((a) => ({
      key: AI_ROLE(a.name),
      label: `Rôle de « ${a.name} » dans l’opération`,
      hint: `Une à deux phrases : ce que fait ${a.system ? 'ce système' : 'cet acteur'} dans les missions (${[...a.missions].join(', ')}), ce qu’il décide, ce dont il a besoin — d’après ses activités sur les cartes, sans rien inventer.`,
    }))
  return fields.length > 0 ? withFields(product, missions, fields) : null
}

// « Serveur : prend les commandes » → « Prend les commandes » (lot I4).
export function rolesFromDrafts(drafts: DraftConopsField[]): { key: string; text: string }[] {
  return drafts.flatMap((d) => {
    if (!d.key.startsWith('role:') || !d.text?.trim()) return []
    const name = d.key.slice('role:'.length)
    return [{ key: d.key, text: withoutLabel(d.text, [`Rôle de « ${name} » dans l’opération`, `Rôle de ${name}`, name, 'Rôle']) }]
  })
}

// Le rôle s'écrit dans la description de l'acteur, dans chaque mission où
// il n'en a pas (ni « à propos » ni description) : c'est ce que lit le §3.
export function withRoles(project: Project, roles: { key: string; text: string }[]): Project {
  const byKey = new Map(roles.map((r) => [r.key, r.text]))
  let changed = false
  const fill = <T extends { name: string; about?: string; description?: string }>(actor: T): T => {
    const text = byKey.get(AI_ROLE(actor.name))
    if (!text || filled(actor.about) || filled(actor.description)) return actor
    changed = true
    return { ...actor, description: text }
  }
  const actors = project.actors.map(fill)
  const target = project.target ? { ...project.target, actors: project.target.actors.map(fill) } : undefined
  return changed ? { ...project, actors, ...(target ? { target } : {}) } : project
}

// Rejeter un rôle proposé : la description posée par l'IA est retirée.
export function withoutRole(project: Project, key: string, text: string): Project {
  let changed = false
  const clear = <T extends { name: string; description?: string }>(actor: T): T => {
    if (AI_ROLE(actor.name) !== key || actor.description?.trim() !== text.trim()) return actor
    changed = true
    return { ...actor, description: '' }
  }
  const actors = project.actors.map(clear)
  const target = project.target ? { ...project.target, actors: project.target.actors.map(clear) } : undefined
  return changed ? { ...project, actors, ...(target ? { target } : {}) } : project
}

export const roleOf = (product: Product, missions: Project[], key: string) => actorRows(product, missions).find((a) => AI_ROLE(a.name) === key)

// --- Mesures d'efficacité ---

export function kpiContext(product: Product, missions: Project[]): ProductVisionContext {
  const c = product.conops
  return {
    productName: product.name,
    visionStatement: product.visionStatement ?? '',
    differentiators: product.differentiators,
    pillars: product.pillars,
    conops: {
      problem: c.problem?.trim() || undefined,
      limitations: c.limitations?.trim() || undefined,
      changeReasons: c.changeReasons?.trim() || undefined,
      missions: missions.map((m) => m.name),
      successCriteria: retainedScenarios(c).flatMap((sc) => (filled(sc.successCriterion) ? [`${sc.code} : ${sc.successCriterion!.trim()}`] : [])),
    },
  }
}

const newKpiId = () => `kpi_${crypto.randomUUID().slice(0, 8)}`
const blankFigure = (v?: string) => (v?.trim() ? v.trim() : '[à chiffrer]')

// Les mesures proposées s'ajoutent (pas de doublon de nom) ; une valeur
// absente devient « [à chiffrer] » : c'est un trou, que l'exploitant comble.
export function withKpiSuggestions(product: Product, suggestions: DraftKpiSuggestion[]): { product: Product; added: ProductKpi[] } {
  const names = new Set(product.kpis.map((k) => k.name.trim().toLowerCase()))
  const added: ProductKpi[] = []
  for (const s of suggestions) {
    const name = s.name?.trim()
    if (!name || names.has(name.toLowerCase())) continue
    names.add(name.toLowerCase())
    added.push({
      id: newKpiId(),
      name,
      definition: s.definition?.trim() || undefined,
      unit: s.unit?.trim() || undefined,
      baseline: blankFigure(s.baseline),
      target: blankFigure(s.target),
      pillar: s.pillar?.trim() || undefined,
      // Lot K5 : l'échéance, quand le cadrage la donne — sinon le contrôle
      // « pour quand » la demande (pas de trou « [à préciser] » imposé).
      horizon: s.horizon?.trim() || undefined,
    })
  }
  if (added.length === 0) return { product, added }
  const c = product.conops
  return {
    product: { ...product, kpis: [...product.kpis, ...added], conops: { ...c, aiPending: [...(c.aiPending ?? []), ...added.map((k) => AI_KPI(k.id))] } },
    added,
  }
}

// Écrire (ou corriger) le rôle d'un acteur dans les missions : sa
// description, sauf si une fiche « à propos » le décrit déjà (elle prime).
export function setRole(project: Project, key: string, text: string): Project {
  let changed = false
  const write = <T extends { name: string; about?: string; description?: string }>(actor: T): T => {
    if (AI_ROLE(actor.name) !== key || filled(actor.about) || actor.description === text) return actor
    changed = true
    return { ...actor, description: text }
  }
  const actors = project.actors.map(write)
  const target = project.target ? { ...project.target, actors: project.target.actors.map(write) } : undefined
  return changed ? { ...project, actors, ...(target ? { target } : {}) } : project
}

// --- Trous à combler (mesure finale des lots H) ---
// Un trou laissé par l'IA (« [à chiffrer] »…) dans un texte déjà validé ne
// se voyait que par le contrôle « aucun trou » : il fallait aller le
// chercher dans le mode Expert. Chaque trou est désormais listé là où il
// est, et se comble sur place, dans « Vérifier ».
type RiskPart = 'text' | 'effect' | 'mitigation'
const RISK_PART_LABEL: Record<RiskPart, string> = { text: 'risque', effect: 'conséquence', mitigation: 'parade' }

export interface HoleSpot {
  id: string
  label: string
  text: string
  where: { kind: 'field'; key: string } | { kind: 'listItem'; key: string; index: number } | { kind: 'scenario'; scenarioId: string; part: ScenarioPart } | { kind: 'hypothesis'; hypothesisId: string; part: 'text' | 'risk' | 'verification' } | { kind: 'risk'; riskId: string; part: RiskPart } | { kind: 'role'; key: string }
}
type ScenarioPart = 'trigger' | 'outcome' | 'successCriterion' | 'rationale' | 'who' | 'what' | 'when' | 'information'
const SCENARIO_PARTS: { part: ScenarioPart; label: string }[] = [
  { part: 'trigger', label: 'déclencheur' },
  { part: 'who', label: 'qui décide' },
  { part: 'what', label: 'ce qui est décidé' },
  { part: 'when', label: 'moment de la décision' },
  { part: 'information', label: 'information pour décider' },
  { part: 'outcome', label: 'résultat' },
  { part: 'successCriterion', label: 'critère de succès' },
  { part: 'rationale', label: 'pourquoi ce scénario' },
]
const scenarioPart = (sc: ConopsScenario, part: ScenarioPart) =>
  part === 'who' || part === 'what' || part === 'when' || part === 'information' ? sc.decisionPoint?.[part] : (sc[part] as string | undefined)

export function holeSpots(product: Product, missions: Project[]): HoleSpot[] {
  const c = product.conops
  const spots: HoleSpot[] = []
  for (const f of draftableFields(buildConops(product, missions, { document: true }))) {
    // Les risques ont leurs parties (lot K5), relevées plus bas.
    if (f.key === 'risks') continue
    const value = c[f.key]
    if (Array.isArray(value))
      (value as string[]).forEach((item, index) => {
        if (countAiHoles(item) > 0) spots.push({ id: `list:${f.key}:${index}`, label: `${f.label} (élément ${index + 1})`, text: item, where: { kind: 'listItem', key: f.key, index } })
      })
    else if (typeof value === 'string' && countAiHoles(value) > 0) spots.push({ id: `field:${f.key}`, label: f.label, text: value, where: { kind: 'field', key: f.key } })
  }
  for (const sc of c.scenarios)
    for (const { part, label } of SCENARIO_PARTS) {
      const text = scenarioPart(sc, part)
      if (text && countAiHoles(text) > 0) spots.push({ id: `scn:${sc.id}:${part}`, label: `${sc.code} « ${sc.title?.trim() || 'sans titre'} » — ${label}`, text, where: { kind: 'scenario', scenarioId: sc.id, part } })
    }
  for (const h of c.hypotheses ?? [])
    for (const part of ['text', 'risk', 'verification'] as const) {
      const text = h[part]
      if (text && countAiHoles(text) > 0) spots.push({ id: `hyp:${h.id}:${part}`, label: `${h.code} — ${part === 'text' ? 'hypothèse' : part === 'risk' ? 'risque' : 'vérification'}`, text, where: { kind: 'hypothesis', hypothesisId: h.id, part } })
    }
  for (const r of c.risks ?? [])
    for (const part of ['text', 'effect', 'mitigation'] as const) {
      const text = r[part]
      if (text && countAiHoles(text) > 0) spots.push({ id: `risk:${r.id}:${part}`, label: `${r.code} — ${RISK_PART_LABEL[part]}`, text, where: { kind: 'risk', riskId: r.id, part } })
    }
  for (const a of actorRows(product, missions))
    if (countAiHoles(a.role) > 0) spots.push({ id: `role:${a.name}`, label: `Rôle de « ${a.name} »`, text: a.role, where: { kind: 'role', key: AI_ROLE(a.name) } })
  return spots
}

// Combler un trou du document (le rôle d'un acteur s'écrit sur les missions, voir setRole).
export function fillHole(product: Product, spot: HoleSpot, text: string): Product {
  const c = product.conops
  const w = spot.where
  if (w.kind === 'field') return { ...product, conops: { ...c, [w.key]: text } }
  if (w.kind === 'listItem') return { ...product, conops: { ...c, [w.key]: ((c[w.key as keyof ProductConops] as string[]) ?? []).map((x, i) => (i === w.index ? text : x)) } }
  if (w.kind === 'scenario')
    return {
      ...product,
      conops: {
        ...c,
        scenarios: c.scenarios.map((sc) => {
          if (sc.id !== w.scenarioId) return sc
          if (w.part === 'who' || w.part === 'what' || w.part === 'when' || w.part === 'information') return { ...sc, decisionPoint: { ...(sc.decisionPoint ?? {}), [w.part]: text } }
          return { ...sc, [w.part]: text }
        }),
      },
    }
  if (w.kind === 'hypothesis') return { ...product, conops: { ...c, hypotheses: (c.hypotheses ?? []).map((h) => (h.id === w.hypothesisId ? { ...h, [w.part]: text } : h)) } }
  if (w.kind === 'risk') return { ...product, conops: { ...c, risks: (c.risks ?? []).map((r) => (r.id === w.riskId ? { ...r, [w.part]: text } : r)) } }
  return product
}
