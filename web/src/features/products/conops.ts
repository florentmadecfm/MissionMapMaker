import type {
  Activity,
  Actor,
  ChallengeCategory,
  ChallengeStatus,
  ConopsChallenge,
  ConopsDecisionShare,
  ConopsHypothesis,
  ConopsNeed,
  ConopsReviewContext,
  ConopsScenario,
  ConopsScenarioContext,
  ConopsScenarioKind,
  ConopsScenarioStep,
  DraftConopsChallenge,
  DraftConopsScenario,
  HypothesisStatus,
  Product,
  ProductConops,
  Project,
  ProjectVariant,
  Specification,
} from '../../api/types'
import type { ConopsSnapshot } from '../../api/types'
import { normalizeScenarioKind } from '../../api/client'
import { nextCode } from './codes'
import type { JourneyStep } from './journey'
import { computeMissionDiff, summarizeMissionDiff } from '../project-shell/missionDiff'
import { ALL_VERSIONS, computeCoverage, OUT_OF_PRODUCT, versionLabel, versionState, versionTagOf } from './productVersions'

// CONOPS du produit (demande utilisateur : « améliorer l'outil afin d'en
// générer un par produit en fonction des missions maps », d'après les
// bonnes pratiques CONOPS). Décisions validées :
// - niveau OpsCon (ISO/IEC/IEEE 29148) : comment CE produit sera utilisé,
//   vu par ses utilisateurs — annoncé en tête du document ; un socle
//   commun puis la variante de chaque mission liée ;
// - document « vivant » : tout ce qui se déduit des mission maps
//   (situation actuelle, acteurs, concept, impacts, mesures d'efficacité)
//   est ASSEMBLÉ ici à chaque affichage, jamais recopié — seul le contexte
//   que les missions ne disent pas est saisi (Product.conops) ;
// - un seul modèle (ConopsDocument) pour l'onglet et l'export Word.

export type ConopsTextField = Exclude<keyof ProductConops, 'assumptions' | 'hypotheses' | 'challenges' | 'risks' | 'decisions' | 'scenarios' | 'snapshots'>

export type ConopsBlock =
  | { kind: 'heading'; text: string; level?: 3 }
  // Phrase d'introduction mise en valeur (gras).
  | { kind: 'lead'; text: string }
  // Carte d'une mission (capture du diagramme) : insérée dans l'export Word.
  // Conservé pour les versions figées antérieures (le modèle courant
  // utilise mapOrTable).
  | { kind: 'missionMap'; missionId: string; variant: 'current' | 'target'; caption: string }
  // Le même contenu d'une mission en tableau ou en diagramme : bouton
  // radio dans l'onglet, les deux (carte puis tableau) dans le Word.
  | { kind: 'mapOrTable'; missionId: string; variant: 'current' | 'target'; caption: string; headers: string[]; rows: string[][] }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  // edit : étape du parcours où ce contenu se saisit (lien « Modifier »).
  | { kind: 'table'; headers: string[]; rows: string[][]; edit?: JourneyStep }
  // Alerte (ex. hypothèse tombée : le CONOPS est à réviser).
  | { kind: 'alert'; text: string }
  // Texte à compléter (absent des missions) : signalé, jamais inventé.
  | { kind: 'missing'; text: string }
  // Champs saisis (Product.conops), éditables dans l'onglet.
  | { kind: 'field'; field: ConopsTextField; label: string; placeholder: string; inputType?: 'date' }
  | { kind: 'listField'; field: 'assumptions' | 'risks'; label: string; placeholder: string }
  | { kind: 'decisions' }
  // Scénarios opérationnels (§6) : vue lisible pour l'export, éditeur à l'écran.
  | { kind: 'scenarios'; items: ScenarioView[] }
  // Versions validées (figées) du CONOPS.
  | { kind: 'snapshots' }

export interface ConopsSection {
  id: string
  number: string
  title: string
  // Ce que la section doit établir (bonnes pratiques), affiché en aide.
  purpose: string
  blocks: ConopsBlock[]
}

export interface ConopsDocument {
  title: string
  level: string
  productName: string
  missionNames: string[]
  sections: ConopsSection[]
}

export const CONOPS_LEVEL =
  "OpsCon au sens de l'ISO/IEC/IEEE 29148 : comment ce produit sera utilisé, vu par ses utilisateurs, dans les missions qu'il sert — et non le ConOps de l'organisation. Un socle commun, puis la variante de chaque mission."

const actorOf = (variant: Pick<ProjectVariant, 'actors'>, a: Activity): Actor | undefined => variant.actors.find((x) => x.id === a.actorId)
const actorName = (variant: Pick<ProjectVariant, 'actors'>, a: Activity) => actorOf(variant, a)?.name ?? '?'

// Variante Cible d'une mission, null si elle n'en a pas.
function targetOf(mission: Project): ProjectVariant | null {
  return mission.target ?? null
}

function sortedActivities(variant: Pick<ProjectVariant, 'phases' | 'activities'>): Activity[] {
  const phaseOrder = new Map(variant.phases.map((p) => [p.id, p.order]))
  return [...variant.activities].sort((a, b) => (phaseOrder.get(a.phaseId) ?? 0) - (phaseOrder.get(b.phaseId) ?? 0) || a.order - b.order)
}

const SATISFACTION = ['', 'très insatisfait', 'insatisfait', 'neutre', 'satisfait', 'très satisfait']

// Mode « document » (export Word, version figée) — demande utilisateur :
// « trop de bullet points, il faut faire du texte clair et précis. Ne pas
// intégrer les éléments hors produit. » Les listes deviennent des phrases,
// et toute activité marquée « Hors produit » (avec ses irritants, ses
// alternatives, ses étapes de scénario) est retirée ; les échanges à la
// frontière restent, vus côté produit (avec quel partenaire). L'onglet,
// outil de travail, garde ses listes et montre les exclusions pour
// vérifier le périmètre.
export interface ConopsBuildOptions {
  document?: boolean
}

// « A, B et C »
const joinFr = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`)

const isOut = (product: Product, a: Activity) => versionState(a, product.versions).kind === 'out'
// Sans point final, pour composer une phrase.
const bare = (s: string) => s.trim().replace(/[.;]+$/, '')

function missionSection(product: Product, missions: Project[], document = false): ConopsSection {
  const alert = fallenAlert(product)
  const blocks: ConopsBlock[] = [
    // Une hypothèse tombée remet tout le document en cause : en tête.
    ...(alert ? [{ kind: 'alert', text: alert } as ConopsBlock] : []),
    { kind: 'field', field: 'problem', label: 'Problème à résoudre', placeholder: "Ex. De nuit, à la suite d'une alarme, l'opérateur de garde doit confirmer ou lever le doute sans envoyer personne en zone dangereuse." },
  ]
  if (product.visionStatement?.trim()) blocks.push({ kind: 'paragraph', text: `Vision : ${product.visionStatement.trim()}` })
  const differentiators = (product.differentiators ?? []).filter((d) => d.trim())
  if (differentiators.length > 0) {
    if (document) blocks.push({ kind: 'paragraph', text: `Ce qui le distingue : ${joinFr(differentiators.map(bare))}.` })
    else {
      blocks.push({ kind: 'heading', text: 'Différenciateurs' })
      blocks.push({ kind: 'list', items: differentiators })
    }
  }
  const pillars = (product.pillars ?? []).filter((d) => d.trim())
  if (pillars.length > 0) {
    if (document) blocks.push({ kind: 'paragraph', text: `Ses piliers stratégiques sont : ${joinFr(pillars.map(bare))}.` })
    else {
      blocks.push({ kind: 'heading', text: 'Piliers stratégiques' })
      blocks.push({ kind: 'list', items: pillars })
    }
  }

  blocks.push({ kind: 'heading', text: 'Effets attendus' })
  const topKpis = product.kpis.filter((k) => !k.parentId)
  blocks.push(
    topKpis.length === 0
      ? { kind: 'missing', text: 'Aucun KPI : définissez-les dans Produit › Stratégie (ils deviennent les mesures d’efficacité, §9).' }
      : document
        ? {
            kind: 'paragraph',
            text: `Les effets attendus se mesurent par ${topKpis.length === 1 ? 'un indicateur' : `${topKpis.length} indicateurs`} : ${topKpis
              .map((k) => `${bare(k.name)}, de ${k.baseline || '?'} à ${k.target || '?'}${k.unit ? ` ${k.unit}` : ''}`)
              .join(' ; ')}.`,
          }
        : { kind: 'list', items: topKpis.map((k) => `${k.name} : ${k.baseline || '?'} → ${k.target || '?'}${k.unit ? ` (${k.unit})` : ''}`) },
  )

  blocks.push({ kind: 'heading', text: 'Missions servies' })
  blocks.push(
    missions.length === 0
      ? { kind: 'missing', text: 'Aucune mission liée à ce produit.' }
      : document
        ? {
            kind: 'paragraph',
            text: `Le produit sert ${missions.length === 1 ? 'la mission' : `${missions.length} missions :`} ${joinFr(
              missions.map((m) => `« ${m.name} »${m.target ? '' : ' (pas encore de Cible)'}`),
            )}. ${missions.length === 1 ? 'Son état actuel est décrit au §2 et son' : 'Leur état actuel est décrit au §2 et leur'} déroulement avec le produit au §5, carte à l’appui.`,
          }
        : { kind: 'list', items: missions.map((m) => (m.target ? m.name : `${m.name} (pas encore de Cible)`)) },
  )

  // Périmètre par version : ce que le produit prend en charge, et quand.
  const byVersion = new Map<string, string[]>()
  const excluded: string[] = []
  let unset = 0
  for (const m of missions) {
    const t = targetOf(m)
    if (!t) continue
    for (const a of sortedActivities(t)) {
      const state = versionState(a, product.versions)
      const label = `${a.name} — ${actorName(t, a)} (${m.name})`
      if (state.kind === 'version') byVersion.set(state.version.id, [...(byVersion.get(state.version.id) ?? []), label])
      else if (state.kind === 'out') excluded.push(label)
      else unset++
    }
  }
  blocks.push({ kind: 'heading', text: 'Périmètre du produit, par version' })
  if (product.versions.length === 0) {
    blocks.push({ kind: 'missing', text: 'Aucune version définie : le périmètre du produit dans les missions reste à situer.' })
  } else {
    blocks.push({
      kind: 'table',
      headers: ['Version', 'Activités prises en charge à partir de cette version'],
      rows: product.versions.map((v) => [versionLabel(v), (byVersion.get(v.id) ?? ['—']).join('\n')]),
    })
  }
  if (unset > 0)
    blocks.push({
      kind: 'missing',
      text: document
        ? `${unset === 1 ? 'une activité de la Cible n’est' : `${unset} activités de la Cible ne sont`} pas encore située${unset > 1 ? 's' : ''} dans une version du produit : périmètre à préciser.`
        : `${unset} activité(s) Cible sans version ni « Hors produit » : périmètre à préciser.`,
    })

  blocks.push({ kind: 'heading', text: 'Exclusions' })
  if (!document)
    blocks.push(excluded.length > 0 ? { kind: 'list', items: excluded.map((e) => `Hors produit : ${e}`) } : { kind: 'missing', text: 'Aucune activité marquée « Hors produit ».' })
  blocks.push({ kind: 'field', field: 'exclusions', label: document ? 'Exclusions' : 'Autres exclusions', placeholder: 'Ce que le produit ne fera pas, même plus tard.' })
  if (!document || product.conops.limitations?.trim())
    blocks.push({
      kind: 'field',
      field: 'limitations',
      label: 'Limitations',
      placeholder: 'Ce que le concept subit ou s’interdit : réglementation, budget, délais, compétences disponibles…',
    })
  blocks.push(...hypothesesBlocks(product, document))

  return {
    id: 'mission',
    number: '1',
    title: 'Mission et périmètre',
    purpose: 'Problème à résoudre, effets attendus, ce qui est exclu, ce que le concept subit et ce qu’il tient pour vrai (hypothèses).',
    blocks,
  }
}

function currentSection(missions: Project[], document = false): ConopsSection {
  const blocks: ConopsBlock[] = []
  for (const m of missions) {
    blocks.push({ kind: 'heading', text: `Mission « ${m.name} » — état actuel` })
    if (m.activities.length === 0) {
      blocks.push({ kind: 'missing', text: 'État actuel non décrit (variante Actuel vide).' })
      continue
    }
    blocks.push({ kind: 'paragraph', text: `${m.actors.length} acteur(s), ${m.phases.length} phase(s), ${m.activities.length} activité(s).` })
    blocks.push({
      kind: 'mapOrTable',
      missionId: m.id,
      variant: 'current',
      caption: `Carte de la mission « ${m.name} » — état actuel`,
      headers: ['Phase', 'Activité', 'Acteur', 'Irritants'],
      rows: sortedActivities(m).map((a) => [
        m.phases.find((p) => p.id === a.phaseId)?.name ?? '?',
        a.name,
        actorName(m, a),
        a.painPoints.map((pp) => pp.text).join('\n') || '—',
      ]),
    })
    const measured = [...m.phases].sort((a, b) => a.order - b.order).filter((p) => p.duration || p.satisfactionScore || p.criticality)
    if (measured.length > 0) {
      blocks.push({ kind: 'heading', text: 'Situation chiffrée' })
      blocks.push({
        kind: 'table',
        headers: ['Phase', 'Durée', 'Satisfaction', 'Criticité'],
        rows: measured.map((p) => [p.name, p.duration || '—', SATISFACTION[p.satisfactionScore ?? 0] || '—', p.criticality || '—']),
      })
    }
    const irritants = sortedActivities(m).flatMap((a) =>
      a.painPoints.map((pp) => (document ? `lors de « ${a.name} » (${actorName(m, a)}), ${bare(pp.text)}` : `${a.name} (${actorName(m, a)}) : ${pp.text}`)),
    )
    blocks.push({ kind: 'heading', text: 'Irritants' })
    blocks.push(
      irritants.length === 0
        ? { kind: 'missing', text: 'Aucun point de friction relevé sur l’état actuel.' }
        : document
          ? { kind: 'paragraph', text: `Irritants relevés : ${irritants.join(' ; ')}.` }
          : { kind: 'list', items: irritants },
    )
  }
  if (missions.length === 0) blocks.push({ kind: 'missing', text: 'Aucune mission liée.' })
  return {
    id: 'current',
    number: '2',
    title: 'Situation actuelle',
    purpose: 'Pratiques actuelles, limites, irritants chiffrés (variante Actuel des missions).',
    blocks,
  }
}

interface ActorRow {
  name: string
  system: boolean
  backstage: boolean
  role: string
  goals: string[]
  frustrations: string[]
  missions: Set<string>
  total: number
  inProduct: number
  outOfProduct: number
}

function actorRows(product: Product, missions: Project[], document = false): ActorRow[] {
  const rows = new Map<string, ActorRow>()
  for (const m of missions) {
    const variant: Pick<ProjectVariant, 'actors' | 'activities'> = m.target ?? m
    for (const actor of variant.actors) {
      const key = actor.name.trim().toLowerCase()
      const row = rows.get(key) ?? {
        name: actor.name,
        system: false,
        backstage: false,
        role: '',
        goals: [],
        frustrations: [],
        missions: new Set<string>(),
        total: 0,
        inProduct: 0,
        outOfProduct: 0,
      }
      row.system ||= actor.kind === 'system'
      row.backstage ||= Boolean(actor.backstage)
      for (const pp of actor.painPoints ?? []) if (pp.text.trim() && !row.frustrations.includes(pp.text)) row.frustrations.push(pp.text)
      row.role ||= actor.about?.trim() || actor.description?.trim() || ''
      for (const g of actor.goals ?? []) if (!row.goals.includes(g.text)) row.goals.push(g.text)
      row.missions.add(m.name)
      for (const a of variant.activities.filter((x) => x.actorId === actor.id)) {
        row.total++
        const state = versionState(a, product.versions)
        if (state.kind === 'version') row.inProduct++
        if (state.kind === 'out') row.outOfProduct++
      }
      rows.set(key, row)
    }
  }
  // Document : un acteur dont toutes les activités sont hors produit n'a
  // pas sa place dans le CONOPS du produit.
  return [...rows.values()].filter((r) => !document || r.total === 0 || r.outOfProduct < r.total)
}

function actorsSection(product: Product, missions: Project[], document = false): ConopsSection {
  const rows = actorRows(product, missions, document)
  const blocks: ConopsBlock[] = []
  if (rows.length === 0) {
    blocks.push({ kind: 'missing', text: 'Aucun acteur : décrivez les missions liées.' })
  } else {
    blocks.push({
      kind: 'table',
      headers: ['Acteur', 'Type', 'Rôle', 'Objectifs', 'Frustrations', 'Missions'],
      rows: rows.map((r) => [
        r.name,
        `${r.system ? 'Système' : 'Personne'}${r.backstage ? ' (en coulisses)' : ''}`,
        r.role || '—',
        r.goals.join('\n') || '—',
        r.frustrations.join('\n') || '—',
        [...r.missions].join(', '),
      ]),
    })
    blocks.push({ kind: 'heading', text: 'Qui fait quoi avec le produit' })
    blocks.push(...whoDoesWhat(product, missions, rows, document))
    const shares = decisionShares(product, missions, document)
    if (shares.length > 0) {
      blocks.push({ kind: 'heading', text: 'Qui décide quoi (d’après les scénarios)' })
      blocks.push(document ? { kind: 'paragraph', text: `${shares.map(bare).join('. ')}.` } : { kind: 'list', items: shares })
    }
    blocks.push({
      kind: 'paragraph',
      text: 'Le partage précis des décisions entre l’humain et le produit est décrit étape par étape dans les scénarios opérationnels (§6).',
    })
  }
  return {
    id: 'actors',
    number: '3',
    title: 'Acteurs',
    purpose: 'Rôles, responsabilités, compétences, qui décide quoi.',
    blocks,
  }
}


// Qui fait quoi, explicité activité par activité (demande utilisateur) :
// « [Acteur], pendant la phase « [Phase] », fait « [Activité] » depuis
// « [activité précédente] » ([acteur précédent]) pour « [activité
// suivante] » ([acteur suivant]) » — précédentes/suivantes lues dans les
// échanges de la Cible (une alternative conditionnelle garde sa
// condition), suivi de la prise en charge par le produit.
// Document : seules les activités prises en charge par le produit (ou dont
// la prise en charge reste à préciser) sont racontées, sans citer
// d'activité hors produit, en un paragraphe par acteur plutôt qu'en puces.
function whoDoesWhat(product: Product, missions: Project[], rows: ActorRow[], document = false): ConopsBlock[] {
  const blocks: ConopsBlock[] = []
  for (const m of missions) {
    const t = m.target
    if (!t) continue
    blocks.push({ kind: 'heading', level: 3, text: `Mission « ${m.name} »` })
    const activities = sortedActivities(t).filter((a) => !document || !isOut(product, a))
    const visible = new Set(activities.map((a) => a.id))
    const label = (a: Activity) => `« ${a.name} » (${actorName(t, a)})`
    for (const actor of t.actors) {
      const mine = activities.filter((a) => a.actorId === actor.id)
      if (mine.length === 0) continue
      const row = rows.find((r) => r.name.trim().toLowerCase() === actor.name.trim().toLowerCase())
      const inProduct = mine.filter((a) => versionState(a, product.versions).kind === 'version').length
      const out = mine.filter((a) => versionState(a, product.versions).kind === 'out').length
      blocks.push({
        kind: 'lead',
        text: document
          ? `${actor.name} (${row?.system ? 'système' : 'personne'}) intervient dans ${mine.length === 1 ? 'une activité' : `${mine.length} activités`}${
              inProduct < mine.length ? `, dont ${inProduct} déjà situées dans une version du produit` : ''
            }.`
          : `${actor.name} (${row?.system ? 'système' : 'personne'}) : ${mine.length} activité(s), dont ${inProduct} prise(s) en charge par le produit et ${out} hors produit.`,
      })
      const sentences = mine.map((a) => {
          const phase = t.phases.find((p) => p.id === a.phaseId)?.name ?? '?'
          const from = t.interactions
            .filter((i) => i.toActivityId === a.id && visible.has(i.fromActivityId))
            .map((i) => t.activities.find((x) => x.id === i.fromActivityId))
            .filter((x): x is Activity => Boolean(x))
            .map(label)
          const to = t.interactions
            .filter((i) => i.fromActivityId === a.id && visible.has(i.toActivityId))
            .map((i) => {
              const next = t.activities.find((x) => x.id === i.toActivityId)
              return next ? `${label(next)}${i.condition?.trim() ? ` si ${i.condition.trim()}` : ''}` : ''
            })
            .filter(Boolean)
          const state = versionState(a, product.versions)
          const support =
            state.kind === 'version'
              ? `pris en charge par le produit à partir de ${versionLabel(state.version)}`
              : state.kind === 'out'
                ? 'hors produit'
                : 'prise en charge par le produit non précisée'
          return `${actor.name}, pendant la phase « ${phase} », fait « ${a.name} »${from.length > 0 ? ` depuis ${joinFr(from)}` : ''}${
            to.length > 0 ? ` pour ${joinFr(to)}` : ''
          } — ${support}.`
        })
      blocks.push(document ? { kind: 'paragraph', text: sentences.join(' ') } : { kind: 'list', items: sentences })
    }
  }
  return blocks
}

function environmentSection(product: Product, missions: Project[], document = false): ConopsSection {
  const systems = actorRows(product, missions, document).filter((r) => r.system).map((r) => r.name)
  const interfaces: string[] = []
  // Document : l'échange vu côté produit — l'activité du produit, ce qui
  // passe, et avec qui (le partenaire hors produit n'est cité que par son
  // acteur, jamais par son activité).
  const interfaceRows: string[][] = []
  for (const m of missions) {
    const t = targetOf(m)
    if (!t || product.versions.length === 0) continue
    const coverage = computeCoverage(t, product.versions, ALL_VERSIONS)
    if (!coverage) continue
    for (const i of t.interactions) {
      if (!coverage.interfaces.has(i.id)) continue
      const from = t.activities.find((a) => a.id === i.fromActivityId)
      const to = t.activities.find((a) => a.id === i.toActivityId)
      if (!from || !to) continue
      interfaces.push(`${from.name} (${actorName(t, from)}) → ${to.name} (${actorName(t, to)}) : ${i.information || 'échange à nommer'} — mission ${m.name}`)
      const outgoing = !isOut(product, from)
      const inside = outgoing ? from : to
      const partner = outgoing ? to : from
      interfaceRows.push([
        `${inside.name} (${actorName(t, inside)})`,
        outgoing ? 'envoie' : 'reçoit',
        i.information || 'échange à nommer',
        actorName(t, partner),
        m.name,
      ])
    }
  }
  return {
    id: 'environment',
    number: '4',
    title: 'Environnement',
    purpose: 'Lieux, systèmes voisins, réglementation, contraintes de sécurité.',
    blocks: [
      { kind: 'field', field: 'places', label: 'Lieux et conditions d’exploitation', placeholder: 'Ex. salle de restaurant, terrasse, service de nuit, zones sans réseau…' },
      { kind: 'heading', text: 'Systèmes voisins' },
      systems.length === 0
        ? { kind: 'missing', text: 'Aucun acteur de type « système » (onglet Édition, colonne Personas).' }
        : document
          ? { kind: 'paragraph', text: `Le produit fonctionne avec ${systems.length === 1 ? 'le système' : 'les systèmes'} ${joinFr(systems)}.` }
          : { kind: 'list', items: systems },
      { kind: 'heading', text: 'Interfaces du produit (échanges à sa frontière)' },
      interfaces.length === 0
        ? { kind: 'missing', text: 'Aucune interface identifiée (versions et « Hors produit » à préciser sur les activités).' }
        : document
          ? { kind: 'table', headers: ['Activité du produit', 'Sens', 'Échange', 'Avec', 'Mission'], rows: interfaceRows }
          : { kind: 'list', items: interfaces },
      { kind: 'field', field: 'regulations', label: 'Réglementation et normes', placeholder: 'Ex. RGPD, hygiène alimentaire, accessibilité…' },
      { kind: 'field', field: 'safety', label: 'Contraintes de sécurité et de sûreté', placeholder: 'Ex. aucune personne en zone dangereuse, données de paiement…' },
    ],
  }
}

function conceptSection(product: Product, missions: Project[], document = false): ConopsSection {
  const blocks: ConopsBlock[] = []
  for (const m of missions) {
    blocks.push({ kind: 'heading', text: `Mission « ${m.name} » — avec le produit` })
    const t = targetOf(m)
    if (!t) {
      blocks.push({ kind: 'missing', text: 'Pas de Cible : créez-la depuis le diagramme de la mission.' })
      continue
    }
    const activities = sortedActivities(t).filter((a) => !document || !isOut(product, a))
    const taken = activities.filter((a) => versionState(a, product.versions).kind === 'version').length
    blocks.push({
      kind: 'paragraph',
      text: document
        ? `Avec le produit, la mission compte ${activities.length === 1 ? 'une activité' : `${activities.length} activités`} ; ${
            taken === activities.length ? 'toutes sont situées dans une version du produit' : `${taken} sont situées dans une version du produit, les autres restent à préciser`
          }.`
        : `${activities.length} activité(s) ; le produit en prend en charge ${taken}.`,
    })
    const specCodes = (a: Activity) =>
      product.specifications
        .filter((sp) => a.traceLinks.includes(sp.id))
        .map((sp) => sp.code)
        .join(', ')
    blocks.push({
      kind: 'mapOrTable',
      missionId: m.id,
      variant: 'target',
      caption: `Carte de la mission « ${m.name} » — Cible, avec le produit`,
      headers: ['Phase', 'Activité', 'Description', 'Acteur', 'Version', 'Exigences'],
      rows: activities.map((a) => [
        t.phases.find((p) => p.id === a.phaseId)?.name ?? '?',
        a.name,
        a.description?.trim() || '—',
        actorName(t, a),
        versionTagOf(a, product.versions) ?? 'non précisée',
        specCodes(a) || '—',
      ]),
    })
    const measured = [...t.phases].sort((a, b) => a.order - b.order).filter((p) => p.duration || p.satisfactionScore || p.criticality)
    if (measured.length > 0) {
      blocks.push({ kind: 'heading', text: 'Cible chiffrée' })
      blocks.push({
        kind: 'table',
        headers: ['Phase', 'Durée', 'Satisfaction', 'Criticité'],
        rows: measured.map((p) => [p.name, p.duration || '—', SATISFACTION[p.satisfactionScore ?? 0] || '—', p.criticality || '—']),
      })
    }
    const kept = new Set(activities.map((a) => a.id))
    const branches = t.interactions.filter((i) => i.condition?.trim() && (!document || (kept.has(i.fromActivityId) && kept.has(i.toActivityId))))
    if (branches.length > 0) {
      blocks.push({ kind: 'heading', text: 'Alternatives et modes dégradés repérés' })
      const items = branches.map((i) => {
        const from = t.activities.find((a) => a.id === i.fromActivityId)
        const to = t.activities.find((a) => a.id === i.toActivityId)
        return document
          ? `si ${bare(i.condition!)}, on passe de « ${from?.name ?? '?'} » à « ${to?.name ?? '?'} »`
          : `Si ${i.condition!.trim()} : ${from?.name ?? '?'} → ${to?.name ?? '?'}`
      })
      blocks.push(document ? { kind: 'paragraph', text: `${items.map((x, n) => (n === 0 ? x.charAt(0).toUpperCase() + x.slice(1) : x)).join(' ; ')}.` } : { kind: 'list', items })
    }
  }
  if (missions.length === 0) blocks.push({ kind: 'missing', text: 'Aucune mission liée.' })
  blocks.push({
    kind: 'paragraph',
    text: 'Modes de fonctionnement (nominal, dégradé, urgence, maintenance) : précisés par les scénarios opérationnels (§6).',
  })
  return {
    id: 'concept',
    number: '5',
    title: 'Concept proposé',
    purpose: 'Comment les missions se déroulent avec le produit (variante Cible), modes de fonctionnement.',
    blocks,
  }
}

function scenariosSection(product: Product, missions: Project[], document = false): ConopsSection {
  const items = scenarioViews(product, missions, document)
  return {
    id: 'scenarios',
    number: '6',
    title: 'Scénarios opérationnels',
    purpose:
      '5 à 10 scénarios couvrant les familles (nominal, charge, exception, panne, maintenance), en récit : pourquoi, déclencheur, étapes, point de décision, résultat, critère de succès.',
    blocks: [
      ...(items.length === 0 ? [{ kind: 'missing', text: 'Aucun scénario opérationnel pour l’instant.' } as ConopsBlock] : []),
      { kind: 'scenarios', items },
    ],
  }
}

// Annexe B — options écartées : scénarios écartés et objections écartées
// à la revue contradictoire, avec leur raison (« les options écartées et
// pourquoi » — état de l'art), pour qu'on ne les rouvre pas sans savoir.
function discardedSection(product: Product): ConopsSection {
  const scenarios = discardedScenarios(product.conops)
  const challenges = (product.conops.challenges ?? []).filter((ch) => challengeStatus(ch) === 'discarded')
  const blocks: ConopsBlock[] = []
  if (scenarios.length > 0)
    blocks.push(
      { kind: 'heading', text: 'Scénarios écartés' },
      {
        kind: 'table',
        headers: ['Scénario', 'Famille', 'Raison de l’écart'],
        rows: scenarios.map((sc) => [`${sc.code} — ${sc.title?.trim() || '(sans titre)'}`, scenarioKindLabel(sc.kind), sc.discardReason?.trim() || '?']),
        edit: 'scenariser',
      },
    )
  if (challenges.length > 0)
    blocks.push(
      { kind: 'heading', text: 'Objections écartées à la revue contradictoire' },
      {
        kind: 'table',
        headers: ['Objection', 'Pourquoi elle ne tient pas'],
        rows: challenges.map((ch) => [`${ch.code} — ${ch.title?.trim() || '(sans titre)'}`, ch.reason?.trim() || '?']),
        edit: 'eprouver',
      },
    )
  if (blocks.length === 0) blocks.push({ kind: 'paragraph', text: 'Aucune option ni objection écartée.' })
  return {
    id: 'discarded',
    number: 'B',
    title: 'Options écartées',
    purpose: 'Ce qui a été envisagé puis écarté, et pourquoi.',
    blocks,
  }
}

// Annexe C — matrice de synchronisation de chaque mission (étape 4), en
// tableau acteurs × phases : activités, scénarios retenus qui y passent,
// décisions humaines, irritants.
function syncSection(product: Product, missions: Project[], document: boolean): ConopsSection {
  const blocks: ConopsBlock[] = []
  for (const m of missions) {
    const matrix = syncMatrix(product, m, document)
    if (!matrix) continue
    const rows = matrix.actors
      .map((a) => [
        a.name,
        ...matrix.phases.map((p) => {
          const c = matrix.cell(a.id, p.id)
          return [
            ...c.activities,
            c.scenarios.length > 0 ? `Scénarios : ${c.scenarios.join(', ')}` : '',
            c.decisions > 0 ? `${c.decisions} décision${c.decisions > 1 ? 's' : ''} humaine${c.decisions > 1 ? 's' : ''}` : '',
            c.irritants > 0 ? `${c.irritants} irritant${c.irritants > 1 ? 's' : ''}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        }),
      ])
      // Document : un acteur sans activité dans le produit n'a pas de ligne.
      .filter((row) => !document || row.slice(1).some(Boolean))
    if (rows.length === 0) continue
    blocks.push({ kind: 'heading', text: `Mission « ${m.name} »`, level: 3 })
    blocks.push({ kind: 'table', headers: ['Acteur', ...matrix.phases.map((p) => p.name)], rows: rows.map((r) => r.map((x) => x || '—')), edit: 'eprouver' })
  }
  if (blocks.length === 0) blocks.push({ kind: 'missing', text: 'Aucune mission avec une Cible : pas de matrice de synchronisation.' })
  return {
    id: 'sync',
    number: 'C',
    title: 'Matrice de synchronisation',
    purpose: 'Qui fait et décide quoi, à chaque phase, et par où passent les scénarios.',
    blocks,
  }
}

function supportSection(product: Product, missions: Project[], document = false): ConopsSection {
  const counts = new Map<string, number>()
  for (const m of missions) {
    for (const a of m.target?.activities ?? []) {
      const state = versionState(a, product.versions)
      if (state.kind === 'version') counts.set(state.version.id, (counts.get(state.version.id) ?? 0) + 1)
    }
  }
  return {
    id: 'support',
    number: '7',
    title: 'Soutien',
    purpose: 'Déploiement, formation, maintenance, retrait.',
    blocks: [
      { kind: 'heading', text: 'Déploiement par version' },
      product.versions.length === 0
        ? { kind: 'missing', text: 'Aucune version définie.' }
        : document
          ? {
              kind: 'paragraph',
              text: `Le produit est déployé en ${product.versions.length === 1 ? 'une version' : `${product.versions.length} versions successives`} : ${product.versions
                .map((v) => `${versionLabel(v)} (${counts.get(v.id) ?? 0} activité${(counts.get(v.id) ?? 0) > 1 ? 's' : ''} prise${(counts.get(v.id) ?? 0) > 1 ? 's' : ''} en charge)`)
                .join(', puis ')}.`,
            }
          : { kind: 'list', items: product.versions.map((v, i) => `${i + 1}. ${versionLabel(v)} : ${counts.get(v.id) ?? 0} activité(s) prises en charge`) },
      { kind: 'field', field: 'deployment', label: 'Modalités de déploiement', placeholder: 'Ex. pilote sur un site, puis généralisation…' },
      { kind: 'field', field: 'training', label: 'Formation', placeholder: 'Qui est formé, comment, en combien de temps.' },
      { kind: 'field', field: 'maintenance', label: 'Maintenance et support', placeholder: 'Qui maintient, délais d’intervention, mode dégradé pendant une panne.' },
      { kind: 'field', field: 'retirement', label: 'Retrait', placeholder: 'Fin de vie, reprise des données, retour à la pratique précédente.' },
    ],
  }
}

function impactsSection(product: Product, missions: Project[], document = false): ConopsSection {
  const blocks: ConopsBlock[] = [{ kind: 'heading', text: 'Impacts sur les missions (Actuel → Cible)' }]
  const items: string[] = []
  for (const m of missions) {
    if (!m.target) continue
    const s = summarizeMissionDiff(computeMissionDiff(m, m.target))
    const part = (label: string, c: { added: number; removed: number; modified: number }) =>
      c.added + c.removed + c.modified > 0 ? `${label} : +${c.added} / −${c.removed} / ${c.modified} modifié(s)` : ''
    // Document : « 3 activités ajoutées, 1 retirée et 2 modifiées ».
    const prose = (singular: string, plural: string, feminine: boolean, c: { added: number; removed: number; modified: number }) => {
      const agree = (n: number, verb: string) => `${verb}${feminine ? 'e' : ''}${n > 1 ? 's' : ''}`
      const bits = [
        c.added ? `${c.added} ${c.added > 1 ? plural : singular} ${agree(c.added, 'ajouté')}` : '',
        c.removed ? `${c.removed} ${agree(c.removed, 'retiré')}` : '',
        c.modified ? `${c.modified} ${agree(c.modified, 'modifié')}` : '',
      ].filter(Boolean)
      // Le nom n'apparaît qu'une fois : sur le premier nombre cité.
      if (bits.length > 0 && !c.added) bits[0] = bits[0].replace(/^(\d+) /, (_, n) => `${n} ${Number(n) > 1 ? plural : singular} `)
      return joinFr(bits)
    }
    if (document) {
      const parts = [
        prose('activité', 'activités', true, s.activities),
        prose('acteur', 'acteurs', false, s.actors),
        prose('phase', 'phases', true, s.phases),
        prose('échange', 'échanges', false, s.interactions),
      ].filter(Boolean)
      items.push(`pour la mission « ${m.name} », ${parts.length > 0 ? parts.join(' ; ') : 'la Cible ne change rien à l’état actuel'}`)
    } else {
      const parts = [part('activités', s.activities), part('acteurs', s.actors), part('phases', s.phases), part('échanges', s.interactions)].filter(Boolean)
      items.push(`${m.name} — ${parts.length > 0 ? parts.join(' ; ') : 'aucun changement'}`)
    }
  }
  blocks.push(
    items.length === 0
      ? { kind: 'missing', text: 'Aucune mission avec une Cible : impacts non évaluables.' }
      : document
        ? { kind: 'paragraph', text: `Passer à la Cible change l’organisation ainsi : ${items.join(' ; ')}.` }
        : { kind: 'list', items },
  )
  const remaining: string[] = []
  for (const m of missions) {
    const t = m.target
    if (!t) continue
    for (const a of sortedActivities(t)) {
      if (document && isOut(product, a)) continue
      for (const pp of a.painPoints) {
        const spec = product.specifications.find((sp) => sp.id === pp.resolvedBySpecId)
        remaining.push(
          document
            ? `lors de « ${a.name} » (${actorName(t, a)}), ${bare(pp.text)}${spec ? `, traité par ${spec.code}` : ''}`
            : `${a.name} (${actorName(t, a)}, ${m.name}) : ${pp.text}${spec ? ` — traité par ${spec.code}` : ''}`,
        )
      }
    }
  }
  if (remaining.length > 0) {
    blocks.push({ kind: 'heading', text: 'Irritants encore présents dans la Cible' })
    blocks.push(document ? { kind: 'paragraph', text: `Restent à traiter : ${remaining.join(' ; ')}.` } : { kind: 'list', items: remaining })
  }
  const accepted = (product.conops.challenges ?? []).filter((ch) => challengeStatus(ch) === 'risk')
  if (accepted.length > 0) {
    blocks.push({ kind: 'heading', text: 'Risques acceptés à la revue contradictoire' })
    blocks.push({
      kind: 'table',
      headers: ['Objection', 'Pourquoi le risque est accepté'],
      rows: accepted.map((ch) => [`${ch.code} — ${ch.title?.trim() || '(sans titre)'}${ch.text?.trim() ? ` : ${bare(ch.text)}` : ''}`, ch.reason?.trim() || '?']),
      edit: 'eprouver',
    })
  }
  blocks.push({ kind: 'listField', field: 'risks', label: 'Risques', placeholder: 'Un risque par ligne (ex. refus du personnel de saisir sur tablette).' })
  return {
    id: 'impacts',
    number: '8',
    title: 'Impacts et risques',
    purpose: 'Ce qui change pour l’organisation et ce qui peut mal tourner (dont les risques acceptés à la revue contradictoire). Les hypothèses sont au §1.',
    blocks,
  }
}

export const HYPOTHESIS_STATUS_LABEL: Record<HypothesisStatus, string> = {
  to_check: 'À vérifier',
  verified: 'Vérifiée',
  fallen: 'Tombée',
}

export const hypothesisStatus = (h: ConopsHypothesis): HypothesisStatus => h.status ?? 'to_check'

// Hypothèses qualifiées non vides (une ligne laissée blanche ne compte pas).
export const statedHypotheses = (c: ProductConops) => (c.hypotheses ?? []).filter((h) => filled(h.text))

export const fallenHypotheses = (c: ProductConops) => statedHypotheses(c).filter((h) => hypothesisStatus(h) === 'fallen')

// « HYP-002 (le Wi-Fi couvre la salle) »
const hypothesisRef = (h: ConopsHypothesis) => `${h.code} (${bare(h.text ?? '')})`

// Alerte « hypothèse tombée » : le concept repose sur quelque chose qui
// s'est révélé faux — le CONOPS est à réviser, en commençant par le
// scénario de rechange s'il existe.
export function fallenAlert(product: Product): string | null {
  const fallen = fallenHypotheses(product.conops)
  if (fallen.length === 0) return null
  const fallback = fallen
    .map((h) => product.conops.scenarios.find((sc) => sc.id === h.scenarioId))
    .filter((sc): sc is ConopsScenario => Boolean(sc))
    .map((sc) => sc.code)
  return `${fallen.length > 1 ? 'Hypothèses tombées' : 'Hypothèse tombée'} : ${joinFr(fallen.map(hypothesisRef))}. Le CONOPS est à réviser${
    fallback.length > 0 ? ` — en partant du scénario de rechange ${joinFr(fallback)}` : ''
  }.`
}

// §1 — les hypothèses qualifiées, en tableau (le même dans l'onglet et le
// Word : un tableau se relit en revue mieux qu'une liste) ; l'alerte
// « hypothèse tombée » ouvre le §1.
function hypothesesBlocks(product: Product, document: boolean): ConopsBlock[] {
  const blocks: ConopsBlock[] = [{ kind: 'heading', text: 'Hypothèses' }]
  const list = statedHypotheses(product.conops)
  if (list.length === 0) {
    blocks.push({ kind: 'missing', text: document ? 'hypothèses du concept.' : 'Aucune hypothèse : qualifiez-les à l’étape 1 (Cadrer).' })
    return blocks
  }
  const scenarioCode = (id?: string) => product.conops.scenarios.find((sc) => sc.id === id)?.code
  blocks.push({
    kind: 'table',
    headers: ['Hypothèse', 'Risque si elle est fausse', 'Vérification', 'État', 'Scénario de rechange'],
    rows: list.map((h) => [
      `${h.code} — ${h.text!.trim()}`,
      h.risk?.trim() || '?',
      h.verification?.trim() || '?',
      HYPOTHESIS_STATUS_LABEL[hypothesisStatus(h)],
      scenarioCode(h.scenarioId) ?? '—',
    ]),
    edit: 'cadrer',
  })
  return blocks
}

function moeSection(product: Product, missions: Project[], document = false): ConopsSection {
  const measuredOn = (kpiId: string) => {
    const where: string[] = []
    for (const m of missions) {
      const variant = m.target ?? m
      for (const p of variant.phases) if (p.kpiLinks.includes(kpiId)) where.push(`${p.name} (${m.name})`)
      for (const a of variant.activities) if (a.kpiLinks.includes(kpiId) && !(document && isOut(product, a))) where.push(`${a.name} (${m.name})`)
    }
    return where
  }
  return {
    id: 'moe',
    number: '9',
    title: 'Mesures d’efficacité',
    purpose: 'À quoi l’exploitant verra que cela marche (KPI : valeur de départ → cible).',
    blocks:
      product.kpis.length > 0
        ? [
            {
              kind: 'table',
              headers: ['Indicateur', 'Définition', 'Départ', 'Cible', 'Mesuré sur'],
              rows: product.kpis.map((k) => [
                `${k.parentId ? '↳ ' : ''}${k.name}${k.unit ? ` (${k.unit})` : ''}`,
                k.definition || '—',
                k.baseline || '?',
                k.target || '?',
                measuredOn(k.id).join('\n') || '—',
              ]),
            },
          ]
        : [{ kind: 'missing', text: 'Aucun KPI : définissez-les dans Produit › Stratégie.' }],
  }
}

export function buildConops(product: Product, missions: Project[], options: ConopsBuildOptions = {}): ConopsDocument {
  const d = Boolean(options.document)
  return {
    title: `Concept d’opérations — ${product.name}`,
    level: CONOPS_LEVEL,
    productName: product.name,
    missionNames: missions.map((m) => m.name),
    sections: [
      missionSection(product, missions, d),
      currentSection(missions, d),
      actorsSection(product, missions, d),
      environmentSection(product, missions, d),
      conceptSection(product, missions, d),
      scenariosSection(product, missions, d),
      supportSection(product, missions, d),
      impactsSection(product, missions, d),
      moeSection(product, missions, d),
      {
        id: 'decisions',
        number: 'A',
        title: 'Journal des décisions',
        purpose: 'Arbitrages, désaccords tranchés et leurs raisons.',
        blocks: [{ kind: 'decisions' }],
      },
      discardedSection(product),
      syncSection(product, missions, d),
      {
        id: 'validation',
        number: 'D',
        title: 'Validation par l’exploitant',
        purpose: 'Validé par l’exploitant, puis figé pour chaque version du produit : le document vivant continue d’évoluer, la version validée reste telle quelle.',
        blocks: [
          { kind: 'field', field: 'validatedBy', label: 'Validé par', placeholder: 'Nom et rôle côté exploitant' },
          { kind: 'field', field: 'validatedAt', label: 'Le', placeholder: '', inputType: 'date' },
          { kind: 'snapshots' },
        ],
      },
    ],
  }
}

// --- Liste de vérification (bonnes pratiques) ---

export interface ConopsCheck {
  id: string
  label: string
  ok: boolean
  hint: string
}

const filled = (s: string | undefined) => Boolean(s?.trim())

// Nombre de pages estimé du document exporté (≈ 300 mots par page) :
// « 15 à 30 pages lues valent mieux que 150 ignorées ».
export function estimatePages(doc: ConopsDocument, conops: ProductConops): number {
  let words = 0
  const count = (s: string) => (words += s.split(/\s+/).filter(Boolean).length)
  for (const section of doc.sections) {
    for (const b of section.blocks) {
      if (b.kind === 'paragraph' || b.kind === 'heading' || b.kind === 'missing' || b.kind === 'lead' || b.kind === 'alert') count(b.text)
      else if (b.kind === 'missionMap') words += 150 // une carte ≈ une demi-page
      else if (b.kind === 'mapOrTable') {
        words += 150
        b.rows.forEach((r) => r.forEach(count))
      }
      else if (b.kind === 'list') b.items.forEach(count)
      else if (b.kind === 'table') b.rows.forEach((r) => r.forEach(count))
      else if (b.kind === 'field') count(conops[b.field] ?? '')
      else if (b.kind === 'listField') (conops[b.field] ?? []).forEach(count)
      else if (b.kind === 'decisions') conops.decisions.forEach((d) => [d.subject, d.decision, d.reason].forEach((x) => count(x ?? '')))
      else if (b.kind === 'scenarios')
        b.items.forEach((v) =>
          [v.title, v.rationale, v.trigger, v.decisionPoint, v.outcome, v.successCriterion, ...v.needs, ...v.steps.map((st) => `${st.actor} ${st.action}`)].forEach(count),
        )
    }
  }
  return Math.max(1, Math.ceil(words / 300))
}

export function conopsChecklist(product: Product, missions: Project[], doc: ConopsDocument): ConopsCheck[] {
  const c = product.conops
  const targets = missions.map(targetOf).filter((t): t is ProjectVariant => t !== null)
  const targetActivities = targets.flatMap((t) => t.activities)
  const actors = actorRows(product, missions)
  const pages = estimatePages(doc, c)
  const retained = retainedScenarios(c)
  const coverage = scenarioCoverage(product, missions)
  const needs = revealedNeeds(product)
  return [
    { id: 'problem', label: 'Problème à résoudre décrit', ok: filled(c.problem), hint: '§1 — du point de vue de l’exploitant, sans solution technique.' },
    { id: 'missions', label: 'Au moins une mission liée avec une Cible', ok: targets.length > 0, hint: 'Le concept proposé se lit dans la Cible des missions.' },
    {
      id: 'scope',
      label: 'Chaque activité Cible située (version ou « Hors produit »)',
      ok: targetActivities.length > 0 && targetActivities.every((a) => versionState(a, product.versions).kind !== 'unset'),
      hint: 'Champ « Version » des activités (diagramme ou onglet Édition).',
    },
    {
      id: 'exclusions',
      label: 'Exclusions explicites',
      ok: targetActivities.some((a) => a.productVersionId === OUT_OF_PRODUCT) || filled(c.exclusions),
      hint: '§1 — activités « Hors produit » ou autres exclusions.',
    },
    {
      id: 'irritants',
      label: 'Irritants de la situation actuelle relevés',
      ok: missions.some((m) => m.activities.some((a) => a.painPoints.length > 0)),
      hint: '§2 — points de friction sur la variante Actuel.',
    },
    {
      id: 'figures',
      label: 'Situation actuelle chiffrée',
      ok: missions.some((m) => m.phases.some((p) => filled(p.duration) || (p.satisfactionScore ?? 0) > 0)) || product.kpis.some((k) => filled(k.baseline)),
      hint: '§2 — durées, satisfaction des phases ou valeurs de départ des KPI.',
    },
    {
      id: 'actors',
      label: 'Rôle décrit pour chaque acteur',
      ok: actors.length > 0 && actors.every((a) => filled(a.role)),
      hint: '§3 — fiche persona (à propos) ou description.',
    },
    { id: 'systems', label: 'Systèmes voisins identifiés', ok: actors.some((a) => a.system), hint: '§4 — acteurs de type « système » (onglet Édition).' },
    {
      id: 'environment',
      label: 'Environnement décrit (lieux, réglementation, sécurité)',
      ok: filled(c.places) && filled(c.regulations) && filled(c.safety),
      hint: '§4.',
    },
    {
      id: 'support',
      label: 'Soutien décrit (formation, maintenance, retrait)',
      ok: filled(c.training) && filled(c.maintenance) && filled(c.retirement),
      hint: '§7.',
    },
    {
      id: 'scenarios',
      label: `5 à 10 scénarios opérationnels retenus (${retained.length})`,
      ok: retained.length >= 5 && retained.length <= 10,
      hint: '§6 — fréquents, critiques, hors norme ; au-delà de 10, personne ne les relit.',
    },
    {
      id: 'coverage',
      label: 'Chaque mission : un nominal et au moins une exception ou une panne',
      ok: coverage.length > 0 && coverage.every((row) => row.cells.nominal.length > 0 && row.cells.exception.length + row.cells.failure.length > 0),
      hint: 'Étape 3 — grille de couverture mission × famille.',
    },
    {
      id: 'scenarioDetails',
      label: 'Fiches complètes (déclencheur, point de décision, résultat, critère de succès) ; options écartées motivées',
      ok:
        retained.length > 0 &&
        retained.every((sc) => filled(sc.trigger) && filled(sc.decisionPoint?.who) && filled(sc.outcome) && filled(sc.successCriterion)) &&
        discardedScenarios(c).every((sc) => filled(sc.discardReason)),
      hint: 'Étape 3 — une fiche par scénario retenu ; la raison de chaque option écartée.',
    },
    {
      id: 'hypotheses',
      label: 'Hypothèses qualifiées (risque et vérification)',
      ok: statedHypotheses(c).length > 0 && statedHypotheses(c).every((h) => filled(h.risk) && filled(h.verification)),
      hint: 'Étape 1 — peu d’hypothèses, chacune liée à un risque, à un moyen de la vérifier et si possible à un scénario de rechange.',
    },
    {
      id: 'review',
      label: 'Revue contradictoire menée, chaque objection tranchée',
      ok: (c.challenges ?? []).length > 0 && openChallenges(c).length === 0,
      hint: 'Étape 4 — retenue (le concept change), acceptée comme risque, ou écartée avec sa raison.',
    },
    {
      id: 'fallenHypotheses',
      label: 'Aucune hypothèse tombée',
      ok: fallenHypotheses(c).length === 0,
      hint: 'Une hypothèse tombée remet le concept en cause : révisez-le, puis reformulez ou retirez l’hypothèse.',
    },
    { id: 'risks', label: 'Risques listés', ok: c.risks.length > 0 || statedHypotheses(c).some((h) => filled(h.risk)), hint: '§8.' },
    {
      id: 'needs',
      label: 'Chaque besoin révélé par un scénario a sa SSS',
      ok: needs.length > 0 && needs.every((n) => n.spec),
      hint: 'Étape 3 — besoins révélés de chaque fiche ; étape 6 — « Créer la SSS ».',
    },
    {
      id: 'moe',
      label: 'Mesures d’efficacité avec valeur de départ et cible',
      ok: product.kpis.length > 0 && product.kpis.every((k) => filled(k.baseline) && filled(k.target)),
      hint: '§9 — KPI du produit.',
    },
    { id: 'validation', label: 'Validé par l’exploitant', ok: filled(c.validatedBy) && filled(c.validatedAt), hint: 'Annexe D — puis figé pour chaque version du produit.' },
    { id: 'length', label: `Longueur raisonnable (≈ ${pages} page${pages > 1 ? 's' : ''}, 30 au plus)`, ok: pages <= 30, hint: '15 à 30 pages lues valent mieux que 150 ignorées.' },
  ]
}

// --- Scénarios opérationnels (§6) ---

// Familles d'un CONOPS système (état de l'art fourni) — ordre de la grille
// de couverture.
export const SCENARIO_KIND_LABEL: Record<ConopsScenarioKind, string> = {
  nominal: 'Nominal',
  load: 'Charge',
  exception: 'Exception',
  failure: 'Panne',
  maintenance: 'Maintenance',
}

export const SCENARIO_KIND_HINT: Record<ConopsScenarioKind, string> = {
  nominal: 'Le déroulé le plus fréquent.',
  load: 'Pic de charge, afflux, saturation.',
  exception: 'Cas hors norme : information manquante ou erronée, refus, annulation, acteur absent, urgence.',
  failure: 'Panne d’un système ou d’un moyen, et le mode dégradé qui s’ensuit.',
  maintenance: 'Mise à jour, intervention, reprise après un arrêt.',
}

// Libellé d'une famille, y compris les anciennes valeurs (versions figées).
const LEGACY_KIND_LABEL: Record<string, string> = { degraded: 'Dégradé', exceptional: 'Exceptionnel' }
export const scenarioKindLabel = (kind: string | undefined) =>
  SCENARIO_KIND_LABEL[(kind ?? 'nominal') as ConopsScenarioKind] ?? LEGACY_KIND_LABEL[kind ?? ''] ?? kind ?? 'Nominal'

// Retenu par défaut ; une option écartée reste listée avec sa raison
// (§6, « Options écartées ») mais sort du récit, des cartes et des tests.
export const isRetained = (sc: ConopsScenario) => sc.status !== 'discarded'
export const retainedScenarios = (c: Pick<ProductConops, 'scenarios'>) => c.scenarios.filter(isRetained)
export const discardedScenarios = (c: Pick<ProductConops, 'scenarios'>) => c.scenarios.filter((sc) => !isRetained(sc))

// Grille de couverture : pour chaque mission qui a une Cible, ses
// scénarios retenus par famille.
export interface CoverageRow {
  mission: Project
  cells: Record<ConopsScenarioKind, ConopsScenario[]>
}

export function scenarioCoverage(product: Product, missions: Project[]): CoverageRow[] {
  const retained = retainedScenarios(product.conops)
  return missions
    .filter((m) => m.target)
    .map((m) => ({
      mission: m,
      cells: Object.fromEntries(KINDS.map((k) => [k, retained.filter((sc) => sc.missionId === m.id && (sc.kind ?? 'nominal') === k)])) as Record<
        ConopsScenarioKind,
        ConopsScenario[]
      >,
    }))
}

export const DECISION_LABEL: Record<ConopsDecisionShare, string> = {
  human: 'une personne décide',
  system: 'le système décide',
  shared: 'le système propose, une personne valide',
}

const DECISIONS: ConopsDecisionShare[] = ['human', 'system', 'shared']
export const KINDS: ConopsScenarioKind[] = ['nominal', 'load', 'exception', 'failure', 'maintenance']

export interface ScenarioStepView {
  activityId?: string
  activityName?: string
  actor: string
  action: string
  decision: ConopsDecisionShare
}

export interface ScenarioView {
  id: string
  code: string
  title: string
  kind: ConopsScenarioKind
  missionName?: string
  rationale: string
  trigger: string
  steps: ScenarioStepView[]
  // « Le chef de salle décide, à la réception du refus, sur le motif
  // affiché » — vide si aucun point de décision n'est saisi.
  decisionPoint: string
  outcome: string
  successCriterion: string
  needs: string[]
  // Hypothèses dont ce scénario est le scénario de rechange.
  hypotheses: string[]
  // Codes des SSS liées et des tests qui les vérifient (liens morts ignorés).
  specs: string[]
  tests: string[]
}

const scenarioMission = (sc: ConopsScenario, missions: Project[]) => missions.find((m) => m.id === sc.missionId)

// Qui décide à cette étape : la valeur saisie, sinon le type de l'acteur
// (un système décide seul, une personne décide) — décision validée :
// partage saisi par étape, avec le type d'acteur pour défaut.
export function effectiveDecision(step: ConopsScenarioStep, mission: Project | undefined): ConopsDecisionShare {
  if (step.decision && DECISIONS.includes(step.decision)) return step.decision
  return stepActor(step, mission)?.kind === 'system' ? 'system' : 'human'
}

// Une étape liée à une activité de la Cible en suit l'état courant : son
// acteur et son libellé sont relus dans la mission à chaque affichage
// (renommer l'acteur ou l'activité met le scénario à jour) ; seule une
// saisie explicite dans l'étape les remplace.
function stepActivity(step: ConopsScenarioStep, mission: Project | undefined): Activity | undefined {
  return step.activityId ? mission?.target?.activities.find((a) => a.id === step.activityId) : undefined
}

function stepActor(step: ConopsScenarioStep, mission: Project | undefined): Actor | undefined {
  const variant = mission?.target ?? mission
  const typed = (step.actor ?? '').trim().toLowerCase()
  if (typed) return variant?.actors.find((a) => a.name.trim().toLowerCase() === typed)
  const activity = stepActivity(step, mission)
  return activity && variant ? actorOf(variant, activity) : undefined
}

export function stepActorName(step: ConopsScenarioStep, mission: Project | undefined): string {
  return step.actor?.trim() || stepActor(step, mission)?.name || ''
}

export function stepActionText(step: ConopsScenarioStep, mission: Project | undefined): string {
  return step.action?.trim() || stepActivity(step, mission)?.name || ''
}

// document : les étapes posées sur une activité hors produit sont retirées.
export function decisionPointText(dp: ConopsScenario['decisionPoint']): string {
  const who = dp?.who?.trim()
  if (!who) return ''
  const when = dp?.when?.trim()
  const info = dp?.information?.trim()
  return `${who} décide${when ? `, ${bare(when)}` : ''}${info ? `, sur la base de : ${bare(info)}` : ''}.`
}

export function scenarioViews(product: Product, missions: Project[], document = false): ScenarioView[] {
  return retainedScenarios(product.conops).map((sc) => {
    const mission = scenarioMission(sc, missions)
    const target = mission?.target
    const steps = document
      ? sc.steps.filter((st) => {
          const a = target?.activities.find((x) => x.id === st.activityId)
          return !a || !isOut(product, a)
        })
      : sc.steps
    const specs = product.specifications.filter((sp) => sc.specificationIds.includes(sp.id))
    const specIds = new Set(specs.map((sp) => sp.id))
    return {
      id: sc.id,
      code: sc.code,
      title: sc.title?.trim() || '(sans titre)',
      kind: sc.kind ?? 'nominal',
      missionName: mission?.name,
      rationale: sc.rationale?.trim() ?? '',
      trigger: sc.trigger?.trim() ?? '',
      steps: steps.map((st) => ({
        activityId: st.activityId,
        activityName: target?.activities.find((a) => a.id === st.activityId)?.name,
        actor: stepActorName(st, mission) || '?',
        action: stepActionText(st, mission),
        decision: effectiveDecision(st, mission),
      })),
      decisionPoint: decisionPointText(sc.decisionPoint),
      outcome: sc.outcome?.trim() ?? '',
      successCriterion: sc.successCriterion?.trim() ?? '',
      needs: (sc.needs ?? []).map((n) => n.text?.trim() ?? '').filter(Boolean),
      hypotheses: statedHypotheses(product.conops)
        .filter((h) => h.scenarioId === sc.id)
        .map((h) => h.code),
      specs: specs.map((sp) => sp.code),
      tests: product.testScenarios.filter((t) => specIds.has(t.specificationId)).map((t) => t.code),
    }
  })
}

// Synthèse « qui décide quoi » par acteur, sur toutes les étapes des scénarios.
function decisionShares(product: Product, missions: Project[], document = false): string[] {
  const byActor = new Map<string, Record<ConopsDecisionShare, number>>()
  for (const v of scenarioViews(product, missions, document)) {
    for (const st of v.steps) {
      const row = byActor.get(st.actor) ?? { human: 0, system: 0, shared: 0 }
      row[st.decision]++
      byActor.set(st.actor, row)
    }
  }
  return [...byActor.entries()].map(([actor, r]) => {
    const parts = DECISIONS.filter((d) => r[d] > 0).map((d) => `${r[d]} étape(s) où ${DECISION_LABEL[d]}`)
    return `${actor} : ${parts.join(', ')}`
  })
}

export const nextScenarioCode = (scenarios: ConopsScenario[]) => nextCode('SCN', scenarios.map((s) => s.code))
export const newHypothesis = (hypotheses: ConopsHypothesis[]): ConopsHypothesis => ({
  id: `hyp_${crypto.randomUUID().slice(0, 8)}`,
  code: nextCode('HYP', hypotheses.map((h) => h.code)),
  status: 'to_check',
})
const newScenarioId = () => `scn_${crypto.randomUUID().slice(0, 8)}`
export const newStepId = () => `stp_${crypto.randomUUID().slice(0, 8)}`

// Chemin principal de la Cible : les activités dans l'ordre des phases,
// sans celles qu'on n'atteint QUE par une alternative conditionnelle
// (elles relèvent d'un scénario dégradé, pas du nominal).
export function mainPath(target: ProjectVariant): Activity[] {
  const incoming = new Map<string, { conditional: number; plain: number }>()
  for (const i of target.interactions) {
    const c = incoming.get(i.toActivityId) ?? { conditional: 0, plain: 0 }
    if (i.condition?.trim()) c.conditional++
    else c.plain++
    incoming.set(i.toActivityId, c)
  }
  return sortedActivities(target).filter((a) => {
    const c = incoming.get(a.id)
    return !c || c.plain > 0 || c.conditional === 0
  })
}

// Scénario nominal pré-rempli depuis le chemin de la mission — un point
// de départ à raconter, pas un scénario fini (déclencheur et résultat à
// écrire par l'équipe avec l'exploitant).
export function scenarioFromPath(mission: Project, existing: ConopsScenario[]): ConopsScenario {
  const target = mission.target
  const steps: ConopsScenarioStep[] = target
    ? mainPath(target).map((a) => ({ id: newStepId(), activityId: a.id }))
    : []
  return {
    id: newScenarioId(),
    code: nextScenarioCode(existing),
    title: `${mission.name} — déroulé nominal`,
    kind: 'nominal',
    missionId: mission.id,
    steps,
    needs: [],
    specificationIds: [],
  }
}

export function emptyScenario(existing: ConopsScenario[], missionId?: string, kind: ConopsScenarioKind = 'exception'): ConopsScenario {
  return { id: newScenarioId(), code: nextScenarioCode(existing), kind, missionId, steps: [], needs: [], specificationIds: [] }
}

export const newNeedId = () => `need_${crypto.randomUUID().slice(0, 8)}`

// SSS tracées par les activités des étapes (Activity.traceLinks) : la
// proposition de liens « depuis le chemin » du scénario.
export function suggestedSpecIds(sc: ConopsScenario, mission: Project | undefined, product: Product): string[] {
  const activityIds = new Set(sc.steps.map((st) => st.activityId).filter(Boolean))
  const ids = new Set((mission?.target?.activities ?? []).filter((a) => activityIds.has(a.id)).flatMap((a) => a.traceLinks))
  return product.specifications.filter((sp) => ids.has(sp.id)).map((sp) => sp.id)
}

// Contexte envoyé à l'IA : la Cible de chaque mission (activités dans
// l'ordre avec leur ref = id, acteur, version), ses alternatives, les
// irritants de l'Actuel, et les scénarios déjà rédigés.
export function conopsScenarioContext(
  product: Product,
  missions: Project[],
  focus?: { missionId: string; kind: ConopsScenarioKind },
): ConopsScenarioContext {
  const focusMission = focus ? missions.find((m) => m.id === focus.missionId) : undefined
  const hypotheses = statedHypotheses(product.conops).map((h) => ({
    code: h.code,
    text: h.text!.trim(),
    ...(h.risk?.trim() ? { risk: h.risk.trim() } : {}),
    status: HYPOTHESIS_STATUS_LABEL[hypothesisStatus(h)],
  }))
  return {
    ...(focusMission && focus ? { focus: { mission: focusMission.name, kind: focus.kind } } : {}),
    ...(hypotheses.length > 0 ? { hypotheses } : {}),
    productName: product.name,
    vision: product.visionStatement?.trim() || undefined,
    problem: product.conops.problem?.trim() || undefined,
    missions: contextMissions(product, missions),
    // Options écartées comprises : l'IA ne doit pas les reproposer.
    existingScenarios: product.conops.scenarios.map(
      (sc) =>
        `${sc.code} — ${sc.title ?? ''} (${scenarioKindLabel(sc.kind)}${scenarioMission(sc, missions) ? `, ${scenarioMission(sc, missions)!.name}` : ''}${
          isRetained(sc) ? '' : ', écartée'
        })`,
    ),
  }
}

function contextMissions(product: Product, missions: Project[]): ConopsScenarioContext['missions'] {
  return missions
      .filter((m) => m.target)
      .map((m) => {
        const t = m.target!
        return {
          name: m.name,
          activities: sortedActivities(t).map((a) => {
            const actor = actorOf(t, a)
            const state = versionState(a, product.versions)
            return {
              ref: a.id,
              phase: t.phases.find((p) => p.id === a.phaseId)?.name ?? '',
              name: a.name,
              actor: actor?.name ?? '',
              ...(actor?.kind === 'system' ? { actorIsSystem: true } : {}),
              ...(state.kind === 'version' ? { version: versionLabel(state.version) } : state.kind === 'out' ? { version: 'hors produit' } : {}),
            }
          }),
          alternatives: t.interactions
            .filter((i) => i.condition?.trim())
            .map((i) => {
              const from = t.activities.find((a) => a.id === i.fromActivityId)
              const to = t.activities.find((a) => a.id === i.toActivityId)
              return `Si ${i.condition!.trim()} : ${from?.name ?? '?'} → ${to?.name ?? '?'}`
            }),
          painPoints: sortedActivities(m).flatMap((a) => a.painPoints.map((pp) => `${a.name} : ${pp.text}`)),
        }
      })
}

// --- Besoins révélés → exigences (étape 6 — Exiger et essayer) ---

export interface RevealedNeed {
  scenario: ConopsScenario
  need: ConopsNeed
  // La SSS née de ce besoin (lien mort ignoré).
  spec?: Specification
}

// Besoins non vides des scénarios retenus, dans l'ordre du CONOPS.
export function revealedNeeds(product: Product): RevealedNeed[] {
  return retainedScenarios(product.conops).flatMap((scenario) =>
    (scenario.needs ?? [])
      .filter((need) => filled(need.text))
      .map((need) => ({ scenario, need, spec: product.specifications.find((sp) => sp.id === need.specificationId) })),
  )
}

// « Créer la SSS » : le besoin devient un besoin partie prenante en
// brouillon (texte du besoin, à reformuler au format INCOSE), justifié par
// son scénario ; la SSS est liée au scénario (donc tracée jusqu'aux tests
// et au tag Robot Framework scenario:) et le besoin la retient.
export function specFromNeed(product: Product, scenarioId: string, needId: string): Product {
  const scenario = product.conops.scenarios.find((sc) => sc.id === scenarioId)
  const need = scenario?.needs?.find((n) => n.id === needId)
  if (!scenario || !need || !filled(need.text)) return product
  const text = need.text!.trim()
  const spec: Specification = {
    id: `spec_${crypto.randomUUID().slice(0, 8)}`,
    code: nextCode('SSS', product.specifications.map((sp) => sp.code)),
    type: 'StakeholderNeed',
    text: text.charAt(0).toUpperCase() + text.slice(1),
    rationale: `Besoin révélé par le scénario ${scenario.code}${scenario.title?.trim() ? ` « ${scenario.title.trim()} »` : ''} du CONOPS.`,
    status: 'draft',
    priority: 'must',
  }
  return {
    ...product,
    specifications: [...product.specifications, spec],
    conops: {
      ...product.conops,
      scenarios: product.conops.scenarios.map((sc) =>
        sc.id === scenarioId
          ? {
              ...sc,
              specificationIds: sc.specificationIds.includes(spec.id) ? sc.specificationIds : [...sc.specificationIds, spec.id],
              needs: (sc.needs ?? []).map((n) => (n.id === needId ? { ...n, specificationId: spec.id } : n)),
            }
          : sc,
      ),
    },
  }
}

// --- Revue contradictoire (étape 4 — Éprouver) ---

export const CHALLENGE_CATEGORY_LABEL: Record<ChallengeCategory, string> = {
  failure: 'Panne non couverte',
  gap: 'Situation non couverte',
  assumption: 'Hypothèse fragile',
  decision: 'Point de décision',
  sync: 'Désynchronisation',
}

export const CHALLENGE_STATUS_LABEL: Record<ChallengeStatus, string> = {
  open: 'À trancher',
  retained: 'Retenue (le concept change)',
  risk: 'Acceptée comme risque',
  discarded: 'Écartée',
}

const CHALLENGE_CATEGORIES = Object.keys(CHALLENGE_CATEGORY_LABEL) as ChallengeCategory[]
export const challengeStatus = (ch: ConopsChallenge): ChallengeStatus => ch.status ?? 'open'
export const openChallenges = (c: ProductConops) => (c.challenges ?? []).filter((ch) => challengeStatus(ch) === 'open')

// Ce que l'équipe rouge reçoit : le cadrage, les missions et les scénarios
// retenus (étapes et point de décision en clair), les objections déjà
// relevées.
export function conopsReviewContext(product: Product, missions: Project[]): ConopsReviewContext {
  const c = product.conops
  const hypotheses = statedHypotheses(c).map((h) => ({
    code: h.code,
    text: h.text!.trim(),
    ...(h.risk?.trim() ? { risk: h.risk.trim() } : {}),
    status: HYPOTHESIS_STATUS_LABEL[hypothesisStatus(h)],
  }))
  return {
    productName: product.name,
    ...(c.problem?.trim() ? { problem: c.problem.trim() } : {}),
    ...(c.limitations?.trim() ? { limitations: c.limitations.trim() } : {}),
    ...(hypotheses.length > 0 ? { hypotheses } : {}),
    missions: contextMissions(product, missions),
    scenarios: scenarioViews(product, missions).map((v) => ({
      code: v.code,
      title: v.title,
      kind: scenarioKindLabel(v.kind),
      ...(v.missionName ? { mission: v.missionName } : {}),
      ...(v.trigger ? { trigger: v.trigger } : {}),
      steps: v.steps.map((st) => `${st.actor} : ${st.action || '…'} (${DECISION_LABEL[st.decision]})`),
      ...(v.decisionPoint ? { decisionPoint: v.decisionPoint } : {}),
      ...(v.outcome ? { outcome: v.outcome } : {}),
      ...(v.successCriterion ? { successCriterion: v.successCriterion } : {}),
    })),
    existingChallenges: (c.challenges ?? []).map((ch) => `${ch.code} — ${ch.title ?? ''} (${CHALLENGE_STATUS_LABEL[challengeStatus(ch)]})`),
  }
}

export const newChallenge = (existing: ConopsChallenge[]): ConopsChallenge => ({
  id: `chl_${crypto.randomUUID().slice(0, 8)}`,
  code: nextCode('OBJ', existing.map((ch) => ch.code)),
  status: 'open',
})

// Objections de l'IA → à trancher (OBJ-001…), catégorie inconnue neutralisée.
export function challengesFromDrafts(drafts: DraftConopsChallenge[], existing: ConopsChallenge[]): ConopsChallenge[] {
  const out: ConopsChallenge[] = []
  for (const d of drafts) {
    out.push({
      ...newChallenge([...existing, ...out]),
      title: d.title?.trim(),
      text: d.challenge?.trim(),
      ...(d.target?.trim() ? { target: d.target.trim() } : {}),
      ...(CHALLENGE_CATEGORIES.includes(d.category as ChallengeCategory) ? { category: d.category as ChallengeCategory } : {}),
      ...(d.suggestion?.trim() ? { suggestion: d.suggestion.trim() } : {}),
    })
  }
  return out
}

// « Traiter par un scénario » : la piste d'une objection devient un
// scénario à rédiger (famille déduite de la catégorie, mission du scénario
// visé sinon la première mission avec une Cible), et l'objection est
// retenue avec ce scénario pour raison.
const CATEGORY_KIND: Record<ChallengeCategory, ConopsScenarioKind> = {
  failure: 'failure',
  gap: 'exception',
  assumption: 'exception',
  decision: 'exception',
  sync: 'exception',
}

export function scenarioFromChallenge(ch: ConopsChallenge, product: Product, missions: Project[]): ConopsScenario {
  const targeted = product.conops.scenarios.find((sc) => sc.code === ch.target)
  const missionId = targeted?.missionId ?? missions.find((m) => m.target)?.id
  const sc = emptyScenario(product.conops.scenarios, missionId, ch.category ? CATEGORY_KIND[ch.category] : 'exception')
  return {
    ...sc,
    title: ch.title,
    rationale: `Objection ${ch.code} de la revue contradictoire : ${ch.text ?? ''}${ch.suggestion ? ` Piste : ${ch.suggestion}` : ''}`.trim(),
  }
}

// --- Matrice de synchronisation (étape 4) ---

// Phases en colonnes, acteurs en lignes (Cible) : dans chaque case, les
// activités, les scénarios retenus qui y passent, le nombre d'étapes où
// une personne décide (seule ou en validant une proposition du système)
// et le nombre d'irritants — pour repérer un acteur surchargé de
// décisions, une phase qu'aucun scénario ne traverse, un échange qui
// arrive trop tard.
export interface SyncCell {
  activities: string[]
  scenarios: string[]
  decisions: number
  irritants: number
}

export interface SyncMatrix {
  phases: { id: string; name: string }[]
  actors: { id: string; name: string; system: boolean }[]
  cell: (actorId: string, phaseId: string) => SyncCell
}

// document : sans les activités hors produit (comme le reste du Word).
export function syncMatrix(product: Product, mission: Project, document = false): SyncMatrix | null {
  const t = mission.target
  if (!t) return null
  const kept = (a: Activity) => !document || !isOut(product, a)
  const cells = new Map<string, SyncCell>()
  const key = (actorId: string, phaseId: string) => `${actorId}|${phaseId}`
  const at = (actorId: string, phaseId: string) => {
    const k = key(actorId, phaseId)
    if (!cells.has(k)) cells.set(k, { activities: [], scenarios: [], decisions: 0, irritants: 0 })
    return cells.get(k)!
  }
  for (const a of sortedActivities(t).filter(kept)) {
    const cell = at(a.actorId, a.phaseId)
    cell.activities.push(a.name)
    cell.irritants += a.painPoints.length
  }
  for (const sc of retainedScenarios(product.conops).filter((x) => x.missionId === mission.id)) {
    for (const st of sc.steps) {
      const a = t.activities.find((x) => x.id === st.activityId)
      if (!a || !kept(a)) continue
      const cell = at(a.actorId, a.phaseId)
      if (!cell.scenarios.includes(sc.code)) cell.scenarios.push(sc.code)
      if (effectiveDecision(st, mission) !== 'system') cell.decisions++
    }
  }
  return {
    phases: [...t.phases].sort((a, b) => a.order - b.order).map((p) => ({ id: p.id, name: p.name })),
    actors: t.actors.map((a) => ({ id: a.id, name: a.name, system: a.kind === 'system' })),
    cell: (actorId, phaseId) => cells.get(key(actorId, phaseId)) ?? { activities: [], scenarios: [], decisions: 0, irritants: 0 },
  }
}

// Brouillons de l'IA → scénarios : mission retrouvée par son nom, étapes
// rattachées à l'activité de la Cible par sa ref (ignorée si inconnue),
// codes SCN à la suite des existants.
export function scenariosFromDrafts(drafts: DraftConopsScenario[], missions: Project[], existing: ConopsScenario[]): ConopsScenario[] {
  const out: ConopsScenario[] = []
  const norm = (x: string) => x.trim().toLowerCase()
  for (const d of drafts) {
    const mission = missions.find((m) => m.name === d.mission) ?? missions.find((m) => norm(m.name) === norm(d.mission ?? ''))
    const activities = new Set((mission?.target?.activities ?? []).map((a) => a.id))
    out.push({
      id: newScenarioId(),
      code: nextScenarioCode([...existing, ...out]),
      title: d.title,
      kind: normalizeScenarioKind(d.kind) ?? 'nominal',
      missionId: mission?.id,
      rationale: d.rationale,
      trigger: d.trigger,
      steps: (d.steps ?? []).map((st) => ({
        id: newStepId(),
        activityId: st.activityRef && activities.has(st.activityRef) ? st.activityRef : undefined,
        actor: st.actor,
        action: st.action,
        decision: DECISIONS.includes(st.decision as ConopsDecisionShare) ? (st.decision as ConopsDecisionShare) : undefined,
      })),
      ...(d.decisionPoint?.who?.trim() ? { decisionPoint: d.decisionPoint } : {}),
      outcome: d.outcome,
      successCriterion: d.successCriterion,
      needs: (d.needs ?? []).filter((n) => n.trim()).map((text) => ({ id: newNeedId(), text: text.trim() })),
      specificationIds: [],
    })
  }
  return out
}

// --- Versions validées (Annexe D) ---

// Contexte saisi tel qu'il est figé : sans les versions figées elles-mêmes.
export function snapshotContext(conops: ProductConops): Omit<ProductConops, 'snapshots'> {
  const { snapshots: _snapshots, ...context } = conops
  void _snapshots
  return context
}

export function freezeConops(product: Product, doc: ConopsDocument, versionId: string, now = new Date()): ConopsSnapshot {
  const version = product.versions.find((v) => v.id === versionId)
  return {
    id: `cnp_${crypto.randomUUID().slice(0, 8)}`,
    ...(version ? { versionId: version.id, versionName: versionLabel(version) } : {}),
    validatedBy: product.conops.validatedBy?.trim(),
    validatedAt: product.conops.validatedAt,
    frozenAt: now.toISOString(),
    document: doc,
    context: snapshotContext(product.conops),
  }
}

// Empreinte indépendante de l'ordre des clés et des champs vides (le
// serveur omet les chaînes vides, le navigateur les garde) : sert à dire
// si le CONOPS a changé depuis sa dernière version validée.
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined && v !== '')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, stable(v)]),
    )
  }
  return value
}

export function conopsFingerprint(doc: unknown, context: Omit<ProductConops, 'snapshots'>): string {
  const sections = (doc as Partial<ConopsDocument> | null)?.sections ?? []
  return JSON.stringify(stable({ sections, context: snapshotContext({ ...context, snapshots: [] }) }))
}

export const snapshotLabel = (s: ConopsSnapshot) =>
  `${s.versionName ?? 'Sans version'} — validé par ${s.validatedBy || '?'}${s.validatedAt ? ` le ${new Date(s.validatedAt).toLocaleDateString('fr-FR')}` : ''}, figé le ${new Date(s.frozenAt).toLocaleDateString('fr-FR')}`
