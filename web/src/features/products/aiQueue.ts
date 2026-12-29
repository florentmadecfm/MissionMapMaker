import type { Product, ProductConops, Project } from '../../api/types'
import { buildConops } from './conopsDocument'
import { draftableFields } from './conopsDraft'
import { openChallenges } from './conopsChallenges'
import { openComments } from './conopsReview'
import { AI_REVIEWER } from './conopsText'
import { pendingProposals } from './conopsTarget'
import type { JourneyStep } from './journey'
import { roleOf } from './conopsEssentials'
import { quoteFound } from './conopsBrief'
import { countAiHoles } from './conopsText'
import { genericFields, misplacedDecisions } from './conopsSubstance'

// Lot G4 : une seule file pour tout ce que l'IA a proposé et que personne
// n'a encore relu — champs du document, Cibles, scénarios — plutôt que de
// les chercher dans six étapes. Valider, aller voir, ou rejeter.

type QueueKind = 'field' | 'target' | 'scenario' | 'hypothesis' | 'kpi' | 'role'

export interface QueueItem {
  key: string
  kind: QueueKind
  // Clé du champ, identifiant de la mission ou du scénario.
  ref: string
  title: string
  preview: string
  step: JourneyStep
  // Lot H2 : groupe de relecture (section du document, hypothèses, Cibles,
  // scénarios) et son rang dans l'ordre du document.
  group: string
  order: number
  // Champ du document à plusieurs éléments (une ligne par élément).
  list?: boolean
  // Lot H4 : la phrase du brief qui fonde la proposition, et si elle y
  // figure bien (sinon, citation à vérifier).
  evidence?: { quote: string; found: boolean }
  // Trous (« [à chiffrer] »…) dans la proposition.
  holes?: number
  // Lot I1 : ce qui sonne creux ou faux dans la proposition (texte qui ne
  // cite rien du CONOPS, décideur absent de la mission), à corriger avant
  // de valider.
  warning?: string
}

// Le texte proposé se lit en entier dans la file (lot H2) : on relit là où
// on valide, sans aller le chercher dans une autre étape.
const cut = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function reviewQueue(product: Product, missions: Project[]): QueueItem[] {
  const c = product.conops
  const doc = buildConops(product, missions)
  const fields = new Map(draftableFields(doc).map((f) => [f.key as string, f]))
  const sectionOf = new Map(
    doc.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === 'field' || b.kind === 'listField' ? [[b.field as string, { number: s.number, title: s.title }] as const] : []))),
  )
  const items: QueueItem[] = []
  for (const key of pendingProposals(c, missions, product.kpis)) {
    const [kind, ...rest] = key.split(':')
    const ref = rest.join(':')
    if (kind === 'field') {
      const f = fields.get(ref)
      const value = c[ref as keyof ProductConops]
      const text = Array.isArray(value) ? value.join(' ; ') : typeof value === 'string' ? value : ''
      const cadrage = ['problem', 'exclusions', 'limitations', 'changeReasons', 'changePriorities', 'changesNotRetained', 'risks'].includes(ref)
      const section = sectionOf.get(ref)
      items.push({
        key,
        kind: 'field',
        ref,
        title: `${f?.label ?? ref} (${section ? `§${section.number}` : 'document'})`,
        preview: cut(text),
        step: cadrage ? 'cadrer' : 'rediger',
        group: section ? `§${section.number} ${section.title}` : 'Document',
        order: section ? Number(section.number) || 99 : 99,
        list: f?.list,
      })
    } else if (kind === 'target') {
      const m = missions.find((x) => x.id === ref)
      if (!m?.target) continue
      items.push({ key, kind: 'target', ref, title: `Cible de « ${m.name} »`, preview: `${m.target.activities.length} activités, ${m.target.interactions.length} échanges : ${cut(m.target.activities.map((a) => a.name).join(', '))}`, step: 'cartographier', group: 'Cibles des missions', order: 5.5 })
    } else if (kind === 'scenario') {
      const sc = c.scenarios.find((x) => x.id === ref)
      if (!sc) continue
      items.push({ key, kind: 'scenario', ref, title: `${sc.code} — ${sc.title?.trim() || 'sans titre'}`, preview: cut(
          [
            sc.trigger?.trim() && `Déclencheur : ${sc.trigger.trim()}`,
            sc.decisionPoint?.who?.trim() && `Décide : ${sc.decisionPoint.who.trim()}${sc.decisionPoint.what?.trim() ? ` — ${sc.decisionPoint.what.trim()}` : ''}`,
            sc.outcome?.trim() && `Résultat : ${sc.outcome.trim()}`,
            sc.successCriterion?.trim() && `Critère de succès : ${sc.successCriterion.trim()}`,
          ]
            .filter(Boolean)
            .join(' — '),
        ), step: 'scenariser', group: 'Scénarios opérationnels', order: 6.5 })
    } else if (kind === 'kpi') {
      // Lot H3 : mesure d'efficacité proposée.
      const k = product.kpis.find((x) => `kpi:${x.id}` === key)
      if (!k) continue
      const figure = (v?: string) => `${v?.trim() || '—'}${k.unit?.trim() && v?.trim() && /\d/.test(v) ? ` ${k.unit.trim()}` : ''}`
      items.push({
        key,
        kind: 'kpi',
        ref: k.id,
        title: `${k.name} — mesure d’efficacité`,
        preview: cut([k.definition?.trim(), `départ : ${figure(k.baseline)}`, `cible : ${figure(k.target)}`].filter(Boolean).join(' — ')),
        step: 'cadrer',
        group: 'Mesures d’efficacité',
        order: 9.5,
      })
    } else if (kind === 'role') {
      // Lot H3 : rôle d'acteur proposé.
      const row = roleOf(product, missions, key)
      if (!row) continue
      items.push({ key, kind: 'role', ref: key, title: `Rôle de « ${row.name} »`, preview: cut(row.role), step: 'cartographier', group: 'Rôles des acteurs', order: 3.5 })
    } else if (kind === 'hypothesis') {
      const h = (c.hypotheses ?? []).find((x) => x.id === ref)
      if (!h) continue
      items.push({ key, kind: 'hypothesis', ref, title: `${h.code} — hypothèse`, preview: cut(h.text?.trim() ?? ''), step: 'cadrer', group: 'Hypothèses', order: 1.5 })
    }
  }
  // Lot H4 : citation du brief, vérifiée contre les sources gardées ;
  // trous laissés par l'IA dans la proposition, à combler avant de valider.
  const generic = new Set(genericFields(product, missions, doc).map((f) => `field:${f.key}`))
  const misplaced = new Map(misplacedDecisions(product, missions).map((d) => [`scenario:${d.scenario.id}`, d]))
  return items.map((item) => {
    const quote = c.aiEvidence?.[item.key]?.trim()
    const holes = countAiHoles(Object.values(correctionValues(product, missions, item)).join('\n'))
    const wrongWho = misplaced.get(item.key)
    const warning = generic.has(item.key)
      ? 'Texte générique : il ne cite aucun acteur, mission, activité ni chiffre du CONOPS (« Corriger »).'
      : wrongWho
        ? `« ${wrongWho.who} » n’a aucune activité dans « ${wrongWho.mission.name} » (y agissent : ${wrongWho.actors.join(', ')}) : « Corriger » qui décide.`
        : undefined
    return { ...item, ...(quote ? { evidence: { quote, found: quoteFound(c.sources, quote) } } : {}), ...(holes > 0 ? { holes } : {}), ...(warning ? { warning } : {}) }
  })
}

// Lot H2 : la file se relit groupe par groupe, dans l'ordre du document.
// Plus de « Tout valider » : un groupe ne se valide d'un coup qu'une fois
// ouvert, ses propositions sous les yeux.
export function queueGroups(items: QueueItem[]): { id: string; label: string; items: QueueItem[] }[] {
  const groups = new Map<string, { id: string; label: string; order: number; items: QueueItem[] }>()
  for (const item of items) {
    const g = groups.get(item.group) ?? { id: item.group, label: item.group, order: item.order, items: [] }
    g.items.push(item)
    groups.set(item.group, g)
  }
  return [...groups.values()].sort((a, b) => a.order - b.order).map(({ id, label, items }) => ({ id, label, items }))
}

// Ce qui attend une décision humaine sans être une « proposition » : les
// objections de la revue contradictoire et les remarques du relecteur IA.
export function reviewCounts(product: Product): { objections: number; remarks: number } {
  return {
    objections: openChallenges(product.conops).length,
    remarks: openComments(product.conops.comments).filter((x) => x.author === AI_REVIEWER).length,
  }
}

export const acceptProposals = (c: ProductConops, keys: string[]): ProductConops => ({ ...c, aiPending: (c.aiPending ?? []).filter((k) => !keys.includes(k)) })

// Rejeter un champ le vide, un scénario ou une hypothèse le supprime ; une Cible se rejette
// côté mission (suppression de la Cible), voir ProductsScreen.
export function rejectProposal(c: ProductConops, item: QueueItem): ProductConops {
  const left = acceptProposals(c, [item.key])
  if (item.kind === 'field') {
    const value = c[item.ref as keyof ProductConops]
    return { ...left, [item.ref]: Array.isArray(value) ? [] : '' }
  }
  if (item.kind === 'scenario') return { ...left, scenarios: c.scenarios.filter((sc) => sc.id !== item.ref) }
  if (item.kind === 'hypothesis') return { ...left, hypotheses: (c.hypotheses ?? []).filter((h) => h.id !== item.ref) }
  return left
}

// Lot H3 : corriger une proposition sur place, dans la file — la corriger
// la fait sienne (elle n'est plus « à relire »). Les champs éditables par
// genre de proposition ; une Cible se corrige sur sa carte, un rôle sur les
// missions (voir ProductsScreen).
export const CORRECTABLE: Partial<Record<QueueKind, { key: string; label: string; multiline?: boolean }[]>> = {
  field: [{ key: 'text', label: 'Texte (une ligne par élément pour une liste)', multiline: true }],
  hypothesis: [{ key: 'text', label: 'Hypothèse', multiline: true }],
  scenario: [
    { key: 'trigger', label: 'Déclencheur' },
    { key: 'who', label: 'Qui décide' },
    { key: 'outcome', label: 'Résultat' },
    { key: 'successCriterion', label: 'Critère de succès' },
  ],
  kpi: [
    { key: 'baseline', label: 'Valeur de départ' },
    { key: 'target', label: 'Cible' },
  ],
  role: [{ key: 'text', label: 'Rôle', multiline: true }],
}

export function correctionValues(product: Product, missions: Project[], item: QueueItem): Record<string, string> {
  const c = product.conops
  if (item.kind === 'field') {
    const v = c[item.ref as keyof ProductConops]
    return { text: Array.isArray(v) ? (v as string[]).join('\n') : typeof v === 'string' ? v : '' }
  }
  if (item.kind === 'hypothesis') return { text: (c.hypotheses ?? []).find((h) => h.id === item.ref)?.text ?? '' }
  if (item.kind === 'scenario') {
    const sc = c.scenarios.find((x) => x.id === item.ref)
    return { trigger: sc?.trigger ?? '', who: sc?.decisionPoint?.who ?? '', outcome: sc?.outcome ?? '', successCriterion: sc?.successCriterion ?? '' }
  }
  if (item.kind === 'kpi') {
    const k = product.kpis.find((x) => x.id === item.ref)
    return { baseline: k?.baseline ?? '', target: k?.target ?? '' }
  }
  if (item.kind === 'role') return { text: roleOf(product, missions, item.ref)?.role ?? '' }
  return {}
}

export function correctProposal(product: Product, item: QueueItem, values: Record<string, string>): Product {
  const c = acceptProposals(product.conops, [item.key])
  if (item.kind === 'field') {
    const current = product.conops[item.ref as keyof ProductConops]
    const text = values.text ?? ''
    const value = item.list || Array.isArray(current) ? text.split('\n').map((x) => x.trim()).filter(Boolean) : text.trim()
    return { ...product, conops: { ...c, [item.ref]: value } }
  }
  if (item.kind === 'hypothesis') return { ...product, conops: { ...c, hypotheses: (c.hypotheses ?? []).map((h) => (h.id === item.ref ? { ...h, text: values.text?.trim() ?? h.text } : h)) } }
  if (item.kind === 'scenario')
    return {
      ...product,
      conops: {
        ...c,
        scenarios: c.scenarios.map((sc) =>
          sc.id === item.ref
            ? { ...sc, trigger: values.trigger?.trim(), outcome: values.outcome?.trim(), successCriterion: values.successCriterion?.trim(), decisionPoint: { ...(sc.decisionPoint ?? {}), who: values.who?.trim() } }
            : sc,
        ),
      },
    }
  if (item.kind === 'kpi') return { ...product, conops: c, kpis: product.kpis.map((k) => (k.id === item.ref ? { ...k, baseline: values.baseline?.trim(), target: values.target?.trim() } : k)) }
  return { ...product, conops: c }
}

// Rejeter une mesure d'efficacité la retire du produit.
export const rejectKpi = (product: Product, item: QueueItem): Product => ({ ...product, kpis: product.kpis.filter((k) => k.id !== item.ref), conops: acceptProposals(product.conops, [item.key]) })
