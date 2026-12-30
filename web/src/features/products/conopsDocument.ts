import type { Activity, ConopsMode, Product, ProductConops, ProductKpi, Project, ProjectVariant } from '../../api/types'
import type { JourneyStep } from './journey'
import { ALL_VERSIONS, computeCoverage, versionLabel, versionState, versionTagOf } from './productVersions'
import { actorName, bare, deName, isOut, joinFr, mid, nb, sortedActivities, targetOf } from './conopsShared'
import { HYPOTHESIS_STATUS_LABEL, fallenAlert, hypothesisStatus, statedHypotheses } from './conopsHypotheses'
import { type ScenarioView, decisionShares, discardedScenarios, retainedScenarios, scenarioKindLabel, scenarioViews, suggestedModes } from './conopsScenarios'
import { challengeStatus } from './conopsChallenges'
import { roleImpacts, unchangedRoles } from './conopsImpacts'
import { mentionsActor } from './conopsSubstance'
import { RISK_HINT, riskRows } from './conopsRisks'
import { GLOSSARY } from '../help/glossary'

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

export type ConopsTextField = Exclude<
  keyof ProductConops,
  'assumptions' | 'hypotheses' | 'challenges' | 'risks' | 'decisions' | 'scenarios' | 'snapshots' | 'modes' | 'glossary' | 'references' | 'comments' | 'review' | 'aiPending' | 'sources' | 'aiEvidence'
>
// Listes de lignes saisies (une par ligne).
export type ConopsListField = 'assumptions' | 'glossary' | 'references'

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
  | { kind: 'listField'; field: ConopsListField; label: string; placeholder: string }
  // Lot K5 : registre des risques (Product.conops.risks) — un tableau
  // risque / conséquence / parade, saisi à l'étape Cadrer ; rédigeable par
  // l'IA comme un champ (une ligne par risque, voir conopsRisks.ts).
  | { kind: 'risks'; label: string; placeholder: string }
  | { kind: 'decisions' }
  // Scénarios opérationnels (§6) : vue lisible pour l'export, éditeur à l'écran.
  | { kind: 'scenarios'; items: ScenarioView[] }
  // Versions validées (figées) du CONOPS.
  | { kind: 'snapshots' }
  // Circuit de relecture (lot E1) : relecteurs par rôle et leurs avis.
  | { kind: 'review' }

// Champ saisi derrière un bloc : rédigeable par l'IA, marqué « proposé
// par l'IA » tant qu'il n'est pas relu (clé « field:<champ> »).
export const blockField = (b: ConopsBlock): ConopsTextField | ConopsListField | 'risks' | undefined =>
  b.kind === 'field' || b.kind === 'listField' ? b.field : b.kind === 'risks' ? 'risks' : undefined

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

const CONOPS_LEVEL =
  "OpsCon au sens de l'ISO/IEC/IEEE 29148 : comment ce produit sera utilisé, vu par ses utilisateurs, dans les missions qu'il sert — et non le ConOps de l'organisation. Un socle commun, puis la variante de chaque mission."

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
    if (document) blocks.push({ kind: 'paragraph', text: `Ce qui le distingue : ${joinFr(differentiators.map(mid))}.` })
    else {
      blocks.push({ kind: 'heading', text: 'Différenciateurs' })
      blocks.push({ kind: 'list', items: differentiators })
    }
  }
  const pillars = (product.pillars ?? []).filter((d) => d.trim())
  if (pillars.length > 0) {
    if (document) blocks.push({ kind: 'paragraph', text: `Ses piliers stratégiques sont : ${joinFr(pillars.map(mid))}.` })
    else {
      blocks.push({ kind: 'heading', text: 'Piliers stratégiques' })
      blocks.push({ kind: 'list', items: pillars })
    }
  }

  blocks.push({ kind: 'heading', text: 'Effets attendus' })
  const topKpis = product.kpis.filter((k) => !k.parentId)
  blocks.push(
    topKpis.length === 0
      ? {
          kind: 'missing',
          text: document
            ? 'indicateurs des effets attendus (valeur de départ et cible), repris au §9.'
            : 'Aucun KPI : définissez-les dans Produit › Stratégie (ils deviennent les mesures d’efficacité, §9).',
        }
      : document
        ? {
            kind: 'paragraph',
            text: `Les effets attendus se mesurent par ${topKpis.length === 1 ? 'un indicateur' : `${topKpis.length} indicateurs`} : ${topKpis
              .map((k) => `${mid(k.name)}, de ${k.baseline || '?'} à ${k.target || '?'}${k.unit ? ` ${k.unit}` : ''}${kpiDeadline(product, k) ? ` (${kpiDeadline(product, k)})` : ''}`)
              .join(' ; ')}.`,
          }
        : { kind: 'list', items: topKpis.map((k) => `${k.name} : ${k.baseline || '?'} → ${k.target || '?'}${k.unit ? ` (${k.unit})` : ''}${kpiDeadline(product, k) ? ` — ${kpiDeadline(product, k)}` : ''}`) },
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
      // Lot K3 : une seule mission — son nom répété après chaque activité
      // alourdissait la cellule du Word sans rien apprendre.
      const label = document && missions.length === 1 ? `${a.name} — ${actorName(t, a)}` : `${a.name} — ${actorName(t, a)} (${m.name})`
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
        : `${nb(unset, 'activité')} Cible sans version ni « Hors produit » : périmètre à préciser.`,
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

// Tableau d'une carte de mission (repli lisible du diagramme) : partagé
// par le CONOPS et par la vue Tableau de Cartographier, qui le calcule sur
// la mission en cours d'édition.
export interface MapTable {
  caption: string
  headers: string[]
  rows: string[][]
}

export function currentMapTable(m: Pick<Project, 'name' | 'actors' | 'phases' | 'activities'>): MapTable {
  return {
    caption: `Carte de la mission « ${m.name} » — état actuel`,
    headers: ['Phase', 'Activité', 'Acteur', 'Irritants'],
    rows: sortedActivities(m).map((a) => [
      m.phases.find((p) => p.id === a.phaseId)?.name ?? '?',
      a.name,
      actorName(m, a),
      a.painPoints.map((pp) => pp.text).join('\n') || '—',
    ]),
  }
}

export function targetMapTable(
  product: Product,
  missionName: string,
  t: Pick<ProjectVariant, 'actors' | 'phases' | 'activities'>,
  activities: Activity[] = sortedActivities(t),
): MapTable {
  const specCodes = (a: Activity) =>
    product.specifications
      .filter((sp) => a.traceLinks.includes(sp.id))
      .map((sp) => sp.code)
      .join(', ')
  return {
    caption: `Carte de la mission « ${missionName} » — Cible, avec le produit`,
    headers: ['Phase', 'Activité', 'Description', 'Acteur', 'Version', 'Exigences'],
    rows: activities.map((a) => [
      t.phases.find((p) => p.id === a.phaseId)?.name ?? '?',
      a.name,
      a.description?.trim() || '—',
      actorName(t, a),
      versionTagOf(a, product.versions) ?? 'non précisée',
      specCodes(a) || '—',
    ]),
  }
}

function currentSection(missions: Project[], document = false): ConopsSection {
  const blocks: ConopsBlock[] = []
  for (const m of missions) {
    blocks.push({ kind: 'heading', text: `Mission « ${m.name} » — état actuel` })
    if (m.activities.length === 0) {
      blocks.push({ kind: 'missing', text: document ? 'description de la mission telle qu’elle se déroule aujourd’hui.' : 'État actuel non décrit (variante Actuel vide).' })
      continue
    }
    blocks.push({
      kind: 'paragraph',
      text: document
        ? `Aujourd’hui, ${nb(m.actors.length, 'acteur')} y ${m.actors.length > 1 ? 'mènent' : 'mène'} ${nb(m.activities.length, 'activité')}, en ${nb(m.phases.length, 'phase')}.`
        : `${nb(m.actors.length, 'acteur')}, ${nb(m.phases.length, 'phase')}, ${nb(m.activities.length, 'activité')}.`,
    })
    blocks.push({ kind: 'mapOrTable', missionId: m.id, variant: 'current', ...currentMapTable(m) })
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
      a.painPoints.map((pp) => (document ? `lors de « ${a.name} » (${actorName(m, a)}), ${mid(pp.text)}` : `${a.name} (${actorName(m, a)}) : ${pp.text}`)),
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
  // Lot D — justification du changement (IEEE 1362 §4), saisie à l'étape
  // Cadrer : ce qui rend le changement nécessaire, ce qui passe d'abord,
  // ce qu'on a envisagé sans le retenir.
  blocks.push({ kind: 'heading', text: 'Justification du changement' })
  blocks.push({
    kind: 'field',
    field: 'changeReasons',
    label: 'Pourquoi changer',
    placeholder: 'Les manques de la situation actuelle qui rendent le changement nécessaire (les irritants ci-dessus, ce qu’ils coûtent).',
  })
  blocks.push({ kind: 'field', field: 'changePriorities', label: 'Priorités entre les changements', placeholder: 'Ce qui doit changer d’abord, et pourquoi.' })
  blocks.push({
    kind: 'field',
    field: 'changesNotRetained',
    label: 'Changements envisagés mais non retenus',
    placeholder: 'Ce qu’on aurait pu changer et qu’on ne change pas, avec la raison.',
  })
  return {
    id: 'current',
    number: '2',
    title: 'Situation actuelle et justification du changement',
    purpose: 'Pratiques actuelles, limites, irritants chiffrés ; pourquoi changer, et dans quel ordre.',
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

export function actorRows(product: Product, missions: Project[]): ActorRow[] {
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
  // Lot F (audit : l'appelant disparaissait du CONOPS d'un centre d'appels
  // d'urgence) : tous les acteurs sont rendus ; ceux dont toutes les
  // activités sont hors produit sont présentés à part (operationOnly).
  return [...rows.values()]
}

// Acteur de l'opération qui n'utilise pas le produit : toutes ses
// activités sont hors produit (l'appelant, les moyens de secours…).
const operationOnly = (r: ActorRow) => r.total > 0 && r.outOfProduct === r.total

function actorsSection(product: Product, missions: Project[], document = false): ConopsSection {
  const all = actorRows(product, missions)
  const rows = all.filter((r) => !operationOnly(r))
  const others = all.filter(operationOnly)
  const blocks: ConopsBlock[] = []
  if (all.length === 0) {
    blocks.push({ kind: 'missing', text: document ? 'acteurs des missions.' : 'Aucun acteur : décrivez les missions liées.' })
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
    // Lot F : ceux qui prennent part à l'opération sans utiliser le produit
    // — un CONOPS décrit toute l'opération, pas seulement ses utilisateurs.
    if (others.length > 0) {
      blocks.push({ kind: 'heading', text: 'Autres acteurs de l’opération' })
      blocks.push({
        kind: 'paragraph',
        text: 'Ils n’utilisent pas le produit mais prennent part à l’opération ; leurs échanges avec le produit sont au §4.',
      })
      blocks.push({
        kind: 'table',
        headers: ['Acteur', 'Type', 'Rôle', 'Objectifs', 'Missions'],
        rows: others.map((r) => [r.name, r.system ? 'Système' : 'Personne', r.role || '—', r.goals.join('\n') || '—', [...r.missions].join(', ')]),
      })
    }
    blocks.push({ kind: 'heading', text: 'Qui fait quoi avec le produit' })
    blocks.push(...whoDoesWhat(product, missions, rows, document))
    const shares = decisionShares(product, missions, document)
    if (shares.length > 0) {
      blocks.push({ kind: 'heading', text: 'Qui décide quoi (d’après les scénarios)' })
      blocks.push(document ? { kind: 'paragraph', text: `${shares.map(bare).join('. ')}.` } : { kind: 'list', items: shares })
      blocks.push({ kind: 'paragraph', text: 'Le détail, étape par étape, est dans les scénarios opérationnels (§6).' })
    }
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
          : `${actor.name} (${row?.system ? 'système' : 'personne'}) : ${nb(mine.length, 'activité')}, dont ${inProduct} prise${inProduct > 1 ? 's' : ''} en charge par le produit et ${out} hors produit.`,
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
      if (document) blocks.push({ kind: 'paragraph', text: actorParagraph(product, t, actor.id, mine) })
      else blocks.push({ kind: 'list', items: sentences })
    }
  }
  return blocks
}

// Lot F (audit : « pour « Confirmer la position » … et « Confirmer la
// position » … », une phrase par activité qui répète tout) : dans le Word,
// un paragraphe par acteur — ses activités phase par phase (avec la
// version qui les prend en charge), puis ce qu'il reçoit et transmet aux
// AUTRES acteurs, par contenu échangé, sans doublon. L'écran garde le
// format activité par activité (demande utilisateur antérieure).
function actorParagraph(product: Product, t: ProjectVariant, actorId: string, mine: Activity[]): string {
  const phaseName = (a: Activity) => t.phases.find((p) => p.id === a.phaseId)?.name ?? '?'
  const byPhase = new Map<string, string[]>()
  for (const a of mine) {
    const tag = versionTagOf(a, product.versions)
    byPhase.set(phaseName(a), [...(byPhase.get(phaseName(a)) ?? []), `« ${a.name} »${tag ? ` (${tag})` : ''}`])
  }
  const parts = [...byPhase].map(([phase, acts]) => `${phase} : ${joinFr(acts)}`)
  const ids = new Set(mine.map((a) => a.id))
  const exchange = (dir: 'in' | 'out') => {
    const seen = new Set<string>()
    const items: string[] = []
    for (const i of t.interactions) {
      const own = dir === 'in' ? i.toActivityId : i.fromActivityId
      const other = dir === 'in' ? i.fromActivityId : i.toActivityId
      if (!ids.has(own)) continue
      const counterpart = t.activities.find((x) => x.id === other)
      if (!counterpart || counterpart.actorId === actorId) continue
      const what = i.information?.trim() ? mid(i.information) : 'un échange'
      const text = `${what} ${dir === 'in' ? deName(actorName(t, counterpart)) : `à ${actorName(t, counterpart)}`}${i.condition?.trim() ? ` (si ${mid(i.condition)})` : ''}`
      if (!seen.has(text)) {
        seen.add(text)
        items.push(text)
      }
    }
    return items
  }
  const received = exchange('in')
  const sent = exchange('out')
  return [
    `${parts.join('. ')}.`,
    received.length > 0 ? `Reçoit : ${received.join(' ; ')}.` : '',
    sent.length > 0 ? `Transmet : ${sent.join(' ; ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

// Lot K1 (2e audit qualité) : un système voisin est HORS du produit — il
// n'y porte aucune activité. Avant, la règle était inversée : le service de
// localisation du 112, situé en V2, passait pour « voisin », et un vrai
// système externe n'apparaissait que parmi les « autres acteurs ».
// Produit sans versions : rien n'est situé, tous les systèmes sont voisins.
export function systemsByFrontier(product: Product, missions: Project[]): { neighbours: string[]; components: string[] } {
  const systems = actorRows(product, missions).filter((r) => r.system)
  return {
    neighbours: systems.filter((r) => r.inProduct === 0).map((r) => r.name),
    components: systems.filter((r) => r.inProduct > 0).map((r) => r.name),
  }
}

function environmentSection(product: Product, missions: Project[], document = false): ConopsSection {
  const { neighbours: systems, components } = systemsByFrontier(product, missions)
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
        // Lot K3 : « Décrocher (file d'appels unique) (Opérateur…) » —
        // deux parenthèses de suite ; l'acteur après un tiret.
        `${inside.name} — ${actorName(t, inside)}`,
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
        ? { kind: 'missing', text: document ? 'systèmes voisins avec lesquels le produit fonctionne.' : 'Aucun acteur de type « système » (onglet Édition, colonne Personas).' }
        : document
          ? { kind: 'paragraph', text: `Le produit fonctionne avec ${systems.length === 1 ? 'le système' : 'les systèmes'} ${joinFr(systems)}.` }
          : { kind: 'list', items: systems },
      ...(components.length > 0
        ? [
            {
              kind: 'paragraph' as const,
              text: `${components.length === 1 ? 'Le système' : 'Les systèmes'} ${joinFr(components)} ${components.length === 1 ? 'porte' : 'portent'} des activités du produit : ${components.length === 1 ? 'il en fait' : 'ils en font'} partie (§3).`,
            },
          ]
        : []),
      { kind: 'heading', text: 'Interfaces du produit (échanges à sa frontière)' },
      interfaces.length === 0
        ? {
            kind: 'missing',
            text: document ? 'échanges à la frontière du produit (ce qu’il reçoit et transmet, avec qui).' : 'Aucune interface identifiée (versions et « Hors produit » à préciser sur les activités).',
          }
        : document
          ? { kind: 'table', headers: ['Activité du produit', 'Sens', 'Échange', 'Avec', 'Mission'], rows: interfaceRows }
          : { kind: 'list', items: interfaces },
      { kind: 'field', field: 'regulations', label: 'Réglementation et normes', placeholder: 'Ex. RGPD, hygiène alimentaire, accessibilité…' },
      { kind: 'field', field: 'safety', label: 'Contraintes de sécurité et de sûreté', placeholder: 'Ex. aucune personne en zone dangereuse, données de paiement…' },
    ],
  }
}

function conceptSection(product: Product, missions: Project[], document = false): ConopsSection {
  // Lot I3 (audit qualité : le §5 n'était qu'une suite de tableaux) : la
  // vue d'ensemble du concept, en quelques phrases, avant les missions.
  const blocks: ConopsBlock[] = [
    {
      kind: 'field',
      field: 'conceptOverview',
      label: 'Vue d’ensemble',
      placeholder: 'En quelques phrases : comment les missions se déroulent avec le produit, qui fait quoi, ce qui change par rapport à aujourd’hui.',
    },
  ]
  for (const m of missions) {
    blocks.push({ kind: 'heading', text: `Mission « ${m.name} » — avec le produit` })
    const t = targetOf(m)
    if (!t) {
      blocks.push({ kind: 'missing', text: document ? 'déroulement de la mission avec le produit.' : 'Pas de Cible : créez-la depuis le diagramme de la mission.' })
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
        : `${nb(activities.length, 'activité')} ; le produit en prend en charge ${taken}.`,
    })
    blocks.push({ kind: 'mapOrTable', missionId: m.id, variant: 'target', ...targetMapTable(product, m.name, t, activities) })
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
    // Lot K1 : une alternative à la frontière du produit (la localisation
    // externe tombe en panne, l'opérateur prend le relais) est gardée — elle
    // dit le mode dégradé du produit ; seules celles tout à fait hors
    // produit sont retirées du document.
    const branches = t.interactions.filter((i) => i.condition?.trim() && (!document || kept.has(i.fromActivityId) || kept.has(i.toActivityId)))
    if (branches.length > 0) {
      blocks.push({ kind: 'heading', text: 'Alternatives et modes dégradés repérés' })
      const named = (id: string) => {
        const a = t.activities.find((x) => x.id === id)
        if (!a) return '« ? »'
        // Hors produit : nommé par son acteur seulement, comme dans les
        // interfaces (le document ne cite pas d'activité hors produit).
        return document && !kept.has(id) ? `${actorName(t, a)} (hors produit)` : `« ${a.name} »`
      }
      const items = branches.map((i) => {
        const from = t.activities.find((a) => a.id === i.fromActivityId)
        const to = t.activities.find((a) => a.id === i.toActivityId)
        return document
          ? `si ${bare(i.condition!)}, on passe de ${named(i.fromActivityId)} à ${named(i.toActivityId)}`
          : `Si ${i.condition!.trim()} : ${from?.name ?? '?'} → ${to?.name ?? '?'}`
      })
      blocks.push(document ? { kind: 'paragraph', text: `${items.map((x, n) => (n === 0 ? x.charAt(0).toUpperCase() + x.slice(1) : x)).join(' ; ')}.` } : { kind: 'list', items })
    }
  }
  if (missions.length === 0) blocks.push({ kind: 'missing', text: 'Aucune mission liée.' })
  blocks.push(...modesBlocks(product, document))
  return {
    id: 'concept',
    number: '5',
    title: 'Concept proposé',
    purpose: 'Comment les missions se déroulent avec le produit, et ses modes de fonctionnement.',
    blocks,
  }
}

function scenariosSection(product: Product, missions: Project[], document = false): ConopsSection {
  const items = scenarioViews(product, missions, document)
  return {
    id: 'scenarios',
    number: '6',
    title: 'Scénarios opérationnels',
    // Lot I4 : un objectif descriptif, pas une consigne (« 5 à 10
    // scénarios… » se lisait dans le Word comme un modèle à remplir).
    purpose:
      'Ce qui se passe avec le produit dans les situations qui comptent — nominal, charge, exception, panne, maintenance : déclencheur, étapes, point de décision, résultat, critère de succès.',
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
          : { kind: 'list', items: product.versions.map((v, i) => `${i + 1}. ${versionLabel(v)} : ${nb(counts.get(v.id) ?? 0, 'activité prise', 'activités prises')} en charge`) },
      { kind: 'field', field: 'deployment', label: 'Modalités de déploiement', placeholder: 'Ex. pilote sur un site, puis généralisation…' },
      { kind: 'field', field: 'training', label: 'Formation', placeholder: 'Qui est formé, comment, en combien de temps.' },
      { kind: 'field', field: 'maintenance', label: 'Maintenance et support', placeholder: 'Qui maintient, délais d’intervention, mode dégradé pendant une panne.' },
      { kind: 'field', field: 'retirement', label: 'Retrait', placeholder: 'Fin de vie, reprise des données, retour à la pratique précédente.' },
    ],
  }
}

function impactsSection(product: Product, missions: Project[], document = false): ConopsSection {
  // Lot F : rôle par rôle (conopsImpacts.ts), au lieu des comptes
  // « 8 activités ajoutées et 7 retirées » que personne ne savait lire.
  const blocks: ConopsBlock[] = [{ kind: 'heading', text: 'Impacts opérationnels, rôle par rôle (Actuel → Cible)' }]
  const withTarget = missions.filter((m) => m.target)
  if (withTarget.length === 0) blocks.push({ kind: 'missing', text: 'Aucune mission avec une Cible : impacts non évaluables.' })
  for (const m of withTarget) {
    if (withTarget.length > 1) blocks.push({ kind: 'heading', level: 3, text: `Mission « ${m.name} »` })
    const rows = roleImpacts(product, m, document)
    const same = unchangedRoles(product, m, document)
    const sameText = same.length > 0 ? ` ; sans changement pour ${joinFr(same)}` : ''
    if (rows.length === 0) {
      blocks.push({ kind: 'paragraph', text: `Pour la mission « ${m.name} », la Cible ne change le travail de personne.` })
      continue
    }
    blocks.push({ kind: 'paragraph', text: `Pour la mission « ${m.name} », passer à la Cible change le travail de ${nb(rows.length, 'rôle')}${sameText}.` })
    blocks.push({
      kind: 'table',
      headers: ['Rôle', 'Ne fait plus', 'Fait autrement', 'Nouveau'],
      rows: rows.map((r) => [
        `${r.actor}${r.isNew ? ' (nouveau dans la mission)' : ''}${r.isGone ? ' (plus aucune activité dans la mission)' : ''}`,
        r.dropped.join('\n') || '—',
        r.changed.map((c) => `${c.from} → ${c.to}`).join('\n') || '—',
        r.gained.join('\n') || '—',
      ]),
      edit: 'cartographier',
    })
    // Lot K1 : un rôle qui disparaît de la mission est un impact majeur ;
    // tant que les impacts sur l'organisation ne disent pas son devenir,
    // le document le signale.
    const untold = rows.filter((r) => r.isGone && !mentionsActor(product.conops.organizationalImpacts, r.actor)).map((r) => `« ${r.actor} »`)
    if (untold.length > 0)
      blocks.push({
        kind: 'missing',
        text: `devenir de ${joinFr(untold)}, qui n’${untold.length > 1 ? 'ont' : 'a'} plus aucune activité dans la mission (réaffectation, formation, effectifs) — dans les impacts sur l’organisation.`,
      })
  }
  blocks.push({
    kind: 'field',
    field: 'organizationalImpacts',
    label: 'Impacts sur l’organisation',
    placeholder: 'Effectifs, compétences, horaires, procédures, répartition des rôles entre services…',
  })
  blocks.push({
    kind: 'field',
    field: 'transitionImpacts',
    label: 'Impacts pendant la transition',
    placeholder: 'Double fonctionnement, reprise des données, formation, période de rodage, retour arrière possible…',
  })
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
  blocks.push({ kind: 'risks', label: 'Risques', placeholder: RISK_HINT })
  return {
    id: 'impacts',
    number: '8',
    title: 'Impacts et risques',
    purpose: 'Ce qui change pour l’organisation et ce qui peut mal tourner (dont les risques acceptés à la revue contradictoire). Les hypothèses sont au §1.',
    blocks,
  }
}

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

// Lot K5 du 2e audit qualité (« 25 → 10 s », mais pour quand, avec quelle
// version ?) : la version du produit qui doit tenir la cible, puis
// l'échéance — « V1, 6 mois après la mise en service ». Un lien vers une
// version supprimée est ignoré.
export function kpiDeadline(product: Pick<Product, 'versions'>, k: ProductKpi): string {
  const version = (product.versions ?? []).find((v) => v.id === k.versionId)?.name.trim()
  return [version, k.horizon?.trim()].filter(Boolean).join(', ')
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
    purpose: 'À quoi l’exploitant verra que cela marche (KPI : valeur de départ → cible, et pour quand).',
    blocks:
      product.kpis.length > 0
        ? [
            {
              kind: 'table',
              headers: ['Indicateur', 'Définition', 'Départ', 'Cible', 'Échéance', 'Mesuré sur'],
              rows: product.kpis.map((k) => [
                `${k.parentId ? '↳ ' : ''}${k.name}${k.unit ? ` (${k.unit})` : ''}`,
                k.definition || '—',
                k.baseline || '?',
                k.target || '?',
                kpiDeadline(product, k) || '—',
                measuredOn(k.id).join('\n') || '—',
              ]),
            },
          ]
        : [{ kind: 'missing', text: document ? 'indicateurs, avec leur valeur de départ et leur cible.' : 'Aucun KPI : définissez-les dans Produit › Stratégie.' }],
  }
}

// Lot I3 : les modes saisis ; à défaut, ceux que les familles des
// scénarios retenus établissent déjà (normal, dégradé, maintenance) — le
// document n'écrit plus « À compléter » quand la réponse est sous ses yeux.
export function effectiveModes(product: Product): { modes: ConopsMode[]; derived: boolean } {
  const saved = (product.conops.modes ?? []).filter((m) => m.name?.trim())
  if (saved.length > 0) return { modes: saved, derived: false }
  return { modes: suggestedModes(product.conops.scenarios), derived: true }
}

// Lot D — modes de fonctionnement (IEEE 1362 §5.4), chacun illustré par
// des scénarios ; édités à l'étape 3 (Scénariser).
function modesBlocks(product: Product, document: boolean): ConopsBlock[] {
  const { modes, derived } = effectiveModes(product)
  const codeOf = new Map(product.conops.scenarios.map((sc) => [sc.id, sc.code]))
  const codes = (ids: string[]) => ids.map((id) => codeOf.get(id)).filter((c): c is string => Boolean(c))
  const blocks: ConopsBlock[] = [{ kind: 'heading', text: 'Modes de fonctionnement' }]
  if (derived && modes.length > 0)
    blocks.push({
      kind: 'paragraph',
      text: document
        ? 'Les familles des scénarios retenus établissent les modes suivants.'
        : 'Déduits des familles des scénarios retenus — à confirmer ou préciser à l’étape 3 (« Proposer depuis les familles des scénarios »).',
    })
  if (modes.length === 0) {
    blocks.push({
      kind: 'missing',
      text: document
        ? 'modes de fonctionnement (normal, dégradé, maintenance…), chacun illustré par ses scénarios.'
        : 'Modes de fonctionnement à décrire (normal, dégradé, maintenance…), chacun avec ses scénarios — étape 3, Scénariser.',
    })
    return blocks
  }
  if (document) {
    for (const m of modes) {
      const illustrated = codes(m.scenarioIds)
      blocks.push({
        kind: 'paragraph',
        text: `Mode « ${m.name!.trim()} »${m.description?.trim() ? ` : ${mid(m.description)}` : ''}.${illustrated.length > 0 ? ` Scénarios : ${joinFr(illustrated)}.` : ''}`,
      })
    }
    return blocks
  }
  blocks.push({
    kind: 'table',
    headers: ['Mode', 'Description', 'Scénarios'],
    rows: modes.map((m) => [m.name!.trim(), m.description?.trim() || '—', codes(m.scenarioIds).join(', ') || '—']),
    edit: 'scenariser',
  })
  return blocks
}

// Lot D — analyse du système proposé (IEEE 1362 §8) : avantages,
// inconvénients et limites, alternatives et compromis. Saisis ici (étape
// Rédiger), complétés de ce que les étapes précédentes ont déjà établi :
// gains visés (KPI), limitations du cadrage, issue de la revue.
function analysisSection(product: Product, document: boolean): ConopsSection {
  const c = product.conops
  const blocks: ConopsBlock[] = []
  const gains = product.kpis
    .filter((k) => k.baseline?.trim() && k.target?.trim())
    .map((k) => `${k.name} : ${k.baseline} → ${k.target}${k.unit ? ` ${k.unit}` : ''}`)
  const challenges = c.challenges ?? []
  const accepted = challenges.filter((ch) => challengeStatus(ch) === 'risk')
  const retained = challenges.filter((ch) => challengeStatus(ch) === 'retained')
  const line = (ch: (typeof challenges)[number]) => `${ch.code} ${ch.title?.trim() || ''}${ch.reason?.trim() ? ` — ${bare(ch.reason)}` : ''}`.trim()
  const list = (label: string, items: string[]): ConopsBlock =>
    document ? { kind: 'paragraph', text: `${label} : ${items.map(mid).join(' ; ')}.` } : { kind: 'list', items: items.map((x) => `${label} — ${x}`) }

  blocks.push({ kind: 'field', field: 'advantages', label: 'Avantages', placeholder: 'Ce que le produit améliore pour l’exploitant et les usagers, par rapport à la situation actuelle.' })
  // Lot K3 : les chiffres des mesures revenaient quatre fois dans le Word
  // (§1, §9, avantages rédigés, « gain visé ») ; quand les avantages sont
  // rédigés, le document renvoie au §9.
  if (gains.length > 0) blocks.push(document && c.advantages?.trim() ? { kind: 'paragraph', text: 'Les gains chiffrés sont au §9 (mesures d’efficacité).' } : list('Gain visé', gains))

  blocks.push({
    kind: 'field',
    field: 'disadvantages',
    label: 'Inconvénients et limites',
    placeholder: 'Ce que le concept dégrade ou ne résout pas ; ses dépendances ; ce qu’il coûte à l’exploitant.',
  })
  if (c.limitations?.trim()) blocks.push({ kind: 'paragraph', text: document ? 'Les limitations posées au cadrage sont au §1.' : `Limitations posées au cadrage : ${bare(c.limitations)}.` })
  if (accepted.length > 0) blocks.push(list('Risque accepté à la revue', accepted.map(line)))

  blocks.push({
    kind: 'field',
    field: 'alternatives',
    label: 'Alternatives et compromis',
    placeholder: 'Les autres concepts envisagés (pas seulement d’autres scénarios), pourquoi celui-ci l’emporte, et les compromis acceptés.',
  })
  if (retained.length > 0) blocks.push(list('Changé après la revue', retained.map(line)))
  const discarded = discardedScenarios(c).length
  if (discarded > 0)
    blocks.push({
      kind: 'paragraph',
      text: discarded === 1 ? 'Une option écartée est gardée, avec sa raison, en annexe B.' : `${discarded} options écartées sont gardées, avec leurs raisons, en annexe B.`,
    })
  return {
    id: 'analysis',
    number: '10',
    title: 'Analyse du système proposé',
    purpose: 'Avantages, inconvénients et limites, alternatives envisagées au niveau du concept et compromis retenus.',
    blocks,
  }
}

// Texte d'un bloc, pour repérer les notions du glossaire et les sigles
// qu'il emploie — champs saisis compris (lot I5).
function blockText(b: ConopsBlock, conops?: ProductConops): string {
  switch (b.kind) {
    case 'heading':
    case 'lead':
    case 'paragraph':
    case 'alert':
    case 'missing':
      return b.text
    case 'list':
      return b.items.join(' ')
    case 'table':
    case 'mapOrTable':
      return [...b.headers, ...b.rows.flat()].join(' ')
    case 'field':
      return `${b.label} ${conops?.[b.field] ?? ''}`
    case 'listField':
      return `${b.label} ${(conops?.[b.field] ?? []).join(' ')}`
    case 'risks':
      return [b.label, ...(conops ? riskRows(conops).flat() : [])].join(' ')
    case 'scenarios':
      return b.items
        .map((v) => [v.title, v.rationale, v.trigger, ...v.steps.map((st) => `${st.actor} ${st.action}`), v.decisionPoint, v.outcome, v.successCriterion, ...v.needs].join(' '))
        .join(' ')
    default:
      return ''
  }
}

const mentions = (text: string, name: string) => new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu').test(text)

// Lot I5 (audit qualité : AML, RGPD, SAMU employés sans être définis) :
// les sigles — 2 à 6 capitales — que le texte du document emploie et que
// ni le glossaire du produit ni celui de la méthode ne définissent. Le
// glossaire et les documents de référence (ISO, IEEE…) n'en emploient
// pas : ils définissent ou citent. Un code (SCN-001) n'est pas un sigle.
const ACRONYM = /(?<![\p{L}\p{N}])\p{Lu}{2,6}(?![\p{L}\p{N}]|-\d)/gu
const ROMAN = /^[IVXLCDM]+$/
export function acronymsToDefine(sections: ConopsSection[], conops: ProductConops): string[] {
  const defined = new Set<string>()
  const define = (t: string) => {
    for (const m of t.matchAll(ACRONYM)) defined.add(m[0])
  }
  for (const e of GLOSSARY) [e.term, ...(e.aliases ?? [])].forEach(define)
  for (const item of conops.glossary ?? []) define(item.split(':')[0] ?? '')
  const found: string[] = []
  for (const s of sections) {
    if (s.id === 'glossary' || s.id === 'references') continue
    for (const m of s.blocks.map((b) => blockText(b, conops)).join(' ').matchAll(ACRONYM))
      if (!ROMAN.test(m[0]) && !defined.has(m[0]) && !found.includes(m[0])) found.push(m[0])
  }
  return found
}

// Lot D — annexe D : les termes propres au produit (saisis) et ceux de la
// méthode que le document emploie (glossaire de l'application).
function glossaryAnnex(sections: ConopsSection[], conops: ProductConops): ConopsSection {
  const text = sections.flatMap((s) => [s.title, s.purpose, ...s.blocks.map((b) => blockText(b, conops))]).join(' ')
  const used = GLOSSARY.filter((e) => [e.term, ...(e.aliases ?? [])].some((n) => mentions(text, n)))
  // Lot I5 : la consigne du champ nomme les sigles à définir — à l'écran
  // comme pour l'IA, qui rédige le glossaire avec les autres champs vides.
  const missing = acronymsToDefine(sections, conops)
  const blocks: ConopsBlock[] = [
    {
      kind: 'listField',
      field: 'glossary',
      label: 'Termes propres au produit',
      placeholder: `Une ligne par terme : « Terme : définition » (sigles, notions du métier).${missing.length > 0 ? ` Sigles du document à définir : ${missing.join(', ')}.` : ''}`,
    },
  ]
  if (used.length > 0) {
    blocks.push({ kind: 'heading', text: 'Notions de la méthode employées dans ce document' })
    blocks.push({ kind: 'table', headers: ['Terme', 'Définition'], rows: used.map((e) => [e.term, e.doc ?? e.definition]) })
  }
  return { id: 'glossary', number: 'D', title: 'Glossaire', purpose: 'Les sigles et notions du document, pour qu’il se lise sans l’outil.', blocks }
}

// Lot F — annexe F : de chaque scénario retenu aux exigences (SSS) et aux
// tests qui en découlent. Sortie du §6 du Word, où « Exigences : aucune ;
// tests : aucun » répété sous chaque scénario n'apprenait rien au lecteur.
function traceabilityAnnex(product: Product, document: boolean): ConopsSection {
  const specCode = new Map(product.specifications.map((sp) => [sp.id, sp.code]))
  const rows = retainedScenarios(product.conops).map((sc) => {
    const specs = sc.specificationIds.filter((id) => specCode.has(id))
    const tests = product.testScenarios.filter((t) => specs.includes(t.specificationId)).map((t) => t.code)
    return [`${sc.code} — ${sc.title?.trim() || 'sans titre'}`, specs.map((id) => specCode.get(id)!).join(', ') || '—', tests.join(', ') || '—']
  })
  const linked = rows.filter((r) => r[1] !== '—').length
  return {
    id: 'traceability',
    number: 'F',
    title: 'Traçabilité des scénarios',
    purpose: 'De chaque scénario retenu aux exigences (SSS) qu’il justifie et aux tests qui les vérifient.',
    blocks:
      rows.length === 0
        ? [{ kind: 'missing', text: 'Aucun scénario retenu.' }]
        : [
            ...(linked < rows.length
              ? [{ kind: 'missing', text: `${nb(rows.length - linked, 'scénario')} sans exigence liée${document ? '.' : ' — étape 6, Exiger et essayer.'}` } as ConopsBlock]
              : []),
            { kind: 'table', headers: ['Scénario', 'Exigences', 'Tests'], rows, edit: 'exiger' },
          ],
  }
}

// Lot H4 : les briefs et comptes rendus d'entretien dont le CONOPS est
// tiré figurent parmi les documents de référence.
const referencesAnnex = (product: Product): ConopsSection => {
  const sources = product.conops.sources ?? []
  return {
    id: 'references',
    number: 'E',
    title: 'Documents de référence',
    purpose: 'Textes applicables et documents cités (réglementation, études, CONOPS de l’organisation, cahiers des charges).',
    blocks: [
      { kind: 'listField', field: 'references', label: 'Documents de référence', placeholder: 'Une ligne par document : référence, titre, version ou date.' },
      ...(sources.length > 0
        ? [
            { kind: 'lead' as const, text: 'Sources de ce CONOPS (briefs et entretiens dont il est tiré)' },
            { kind: 'list' as const, items: sources.map((src) => `${src.title ?? 'Source'} — ${src.text.length.toLocaleString('fr-FR')} caractères, conservé dans l’outil : « ${src.text.trim().slice(0, 120).replace(/\s+/g, ' ')}${src.text.trim().length > 120 ? '…' : ''} »`) },
          ]
        : []),
    ],
  }
}

// Lot I3 (audit qualité : colonnes « Description », « Exigences »,
// « Définition » remplies de « — » dans le Word) : en mode document, une
// colonne vide sur toutes ses lignes disparaît ; un tableau réduit à sa
// première colonne aussi (le texte qui l'accompagne dit déjà ce qui manque).
const EMPTY_CELL = new Set(['', '—'])
function withoutEmptyColumns(block: ConopsBlock): ConopsBlock | null {
  if ((block.kind !== 'table' && block.kind !== 'mapOrTable') || block.rows.length === 0) return block
  const keep = block.headers.map((_, i) => i === 0 || block.rows.some((r) => !EMPTY_CELL.has((r[i] ?? '').trim())))
  if (keep.every(Boolean)) return block
  if (block.kind === 'table' && keep.filter(Boolean).length === 1) return null
  return { ...block, headers: block.headers.filter((_, i) => keep[i]), rows: block.rows.map((r) => r.filter((_, i) => keep[i])) }
}

export function buildConops(product: Product, missions: Project[], options: ConopsBuildOptions = {}): ConopsDocument {
  const d = Boolean(options.document)
  const sections: ConopsSection[] = [
      missionSection(product, missions, d),
      currentSection(missions, d),
      actorsSection(product, missions, d),
      environmentSection(product, missions, d),
      conceptSection(product, missions, d),
      scenariosSection(product, missions, d),
      supportSection(product, missions, d),
      impactsSection(product, missions, d),
      moeSection(product, missions, d),
      analysisSection(product, d),
      {
        id: 'decisions',
        number: 'A',
        title: 'Journal des décisions',
        purpose: 'Arbitrages, désaccords tranchés et leurs raisons.',
        blocks: [{ kind: 'decisions' }],
      },
      discardedSection(product),
      {
        id: 'validation',
        number: 'C',
        title: 'Relecture et validation par l’exploitant',
        purpose:
          'Relu par l’exploitant, la maîtrise d’ouvrage et la maîtrise d’œuvre, validé par l’exploitant, puis figé pour chaque version du produit : le document vivant continue d’évoluer, la version validée reste telle quelle.',
        blocks: [
          { kind: 'review' },
          { kind: 'field', field: 'validatedBy', label: 'Validé par', placeholder: 'Nom et rôle côté exploitant' },
          { kind: 'field', field: 'validatedAt', label: 'Le', placeholder: '', inputType: 'date' },
          { kind: 'snapshots' },
        ],
      },
  ]
  sections.push(glossaryAnnex(sections, product.conops), referencesAnnex(product), traceabilityAnnex(product, d))
  return {
    title: `Concept d’opérations — ${product.name}`,
    level: CONOPS_LEVEL,
    productName: product.name,
    missionNames: missions.map((m) => m.name),
    sections: d
      ? sections.map((s) => ({ ...s, blocks: s.blocks.map(withoutEmptyColumns).filter((b): b is ConopsBlock => b !== null) }))
      : sections,
  }
}
