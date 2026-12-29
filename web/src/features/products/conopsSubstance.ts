import type { ConopsScenario, Product, ProductConops, Project, ProjectVariant } from '../../api/types'
import { retainedScenarios, stepActorName } from './conopsScenarios'
import type { ConopsDocument } from './conopsDocument'

// Lot I1 de l'audit qualité du CONOPS produit : « la substance plutôt que
// le remplissage ». Le CONOPS de restaurant validé passait tous les
// contrôles avec « proposé d'après le document. » dans ses champs et un
// décideur, « Serveur », absent de la Cible. Deux contrôles, volontairement
// simples et expliqués :
// - un texte rédigé est ancré s'il cite quelque chose du CONOPS : un
//   acteur, une mission, une activité, une phase, une version, une mesure
//   d'efficacité, ou un chiffre ;
// - celui qui décide, dans un scénario, agit dans sa mission.

// Champs où un texte générique ne dit rien à l'exploitant. Les lieux, la
// réglementation, le retrait… peuvent légitimement ne citer aucun acteur.
const SUBSTANCE_FIELDS = [
  'problem',
  'conceptOverview',
  'changeReasons',
  'changePriorities',
  'advantages',
  'disadvantages',
  'alternatives',
  'organizationalImpacts',
  'transitionImpacts',
  'deployment',
  'training',
  'maintenance',
] as const satisfies readonly (keyof ProductConops)[]

const norm = (s: string) =>
  s
    .toLocaleLowerCase('fr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// Les noms que le CONOPS connaît : ce qu'un texte ancré cite. Le nom du
// produit n'en est pas — « le produit X améliore la qualité » ne dit rien.
export function conopsVocabulary(product: Product, missions: Project[]): string[] {
  const names = new Set<string>()
  const add = (s: string | undefined) => {
    const n = norm(s ?? '')
    if (n.length >= 3) names.add(n)
  }
  for (const m of missions) {
    add(m.name)
    for (const v of [m, ...(m.target ? [m.target] : [])]) {
      v.actors.forEach((a) => add(a.name))
      v.phases.forEach((p) => add(p.name))
      v.activities.forEach((a) => add(a.name))
    }
  }
  product.versions.forEach((v) => add(v.name))
  product.kpis.forEach((k) => add(k.name))
  return [...names]
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Un nom (normalisé) au pluriel près, mot par mot : « opérateurs de prise
// d'appel » désigne « Opérateur de prise d'appel ».
const nameRe = (name: string) =>
  new RegExp(`(^|[^\\p{L}])${name.split(' ').map((w) => `${escapeRe(w.replace(/[sx]$/, ''))}[sx]?`).join(' ')}($|[^\\p{L}])`, 'u')

// ignore : ce qui ne compte pas comme une citation (le nom du produit,
// même s'il porte un chiffre : « Centre d'appels 112 »).
export function citesConops(text: string | undefined, vocabulary: string[], ignore: string[] = []): boolean {
  const t = ignore.map(norm).filter(Boolean).reduce((acc, x) => acc.split(x).join(' '), norm(text ?? ''))
  if (!t) return false
  if (/\d/.test(t)) return true
  return vocabulary.some((name) => nameRe(name).test(t))
}

// Champs remplis qui ne citent rien du CONOPS, avec leur intitulé dans le document.
export function genericFields(product: Product, missions: Project[], doc: ConopsDocument): { key: string; label: string }[] {
  const vocabulary = conopsVocabulary(product, missions)
  const c = product.conops
  const labels = new Map(doc.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === 'field' ? [[b.field as string, b.label] as const] : []))))
  return SUBSTANCE_FIELDS.filter((k) => labels.has(k) && (c[k] ?? '').trim() && !citesConops(c[k], vocabulary, [product.name])).map((key) => ({ key, label: labels.get(key)! }))
}

// --- Qui décide : un acteur de la mission ---

// « Le chef de salle » désigne « Chef de salle » ; « les serveurs »,
// « Serveur ». Un décideur qui nomme un acteur parmi d'autres (« le chef de
// salle, avec l'opérateur ») le désigne aussi.
const stripArticle = (s: string) => norm(s).replace(/^(le|la|les|l|un|une|des)\s+/, '')
export function namesActor(who: string, actorName: string): boolean {
  const a = stripArticle(actorName)
  return a !== '' && nameRe(a).test(stripArticle(who))
}

// Un texte nomme l'acteur (article et pluriel tolérés) : « les serveurs
// sont réaffectés » nomme « Serveur ».
export function mentionsActor(text: string | undefined, actorName: string): boolean {
  const a = stripArticle(actorName)
  return a !== '' && nameRe(a).test(norm(text ?? ''))
}

export interface MisplacedDecision {
  scenario: ConopsScenario
  mission: Project
  who: string
  // Acteurs qui agissent dans la Cible (sinon l'Actuel) de la mission,
  // parmi lesquels choisir.
  actors: string[]
}

// Acteurs qui agissent dans une variante : au moins une activité. La
// re-mesure du parcours Express l'a montré : une Cible proposée par l'IA
// garde « Serveur » dans ses acteurs, sans plus aucune activité — le
// décideur des scénarios ne faisait plus rien dans la mission.
export function actingActors(variant: Pick<ProjectVariant, 'actors' | 'activities'>): string[] {
  const busy = new Set(variant.activities.map((a) => a.actorId))
  return variant.actors.filter((a) => busy.has(a.id) && a.name.trim()).map((a) => a.name)
}

// Scénarios retenus dont le décideur n'agit pas dans sa mission (la Cible,
// sinon l'Actuel). Un scénario sans mission, ou sans décideur, relève
// d'autres contrôles.
export function misplacedDecisions(product: Product, missions: Project[]): MisplacedDecision[] {
  return retainedScenarios(product.conops).flatMap((sc) => {
    const who = sc.decisionPoint?.who?.trim()
    const mission = missions.find((m) => m.id === sc.missionId)
    if (!who || !mission) return []
    const actors = actingActors(mission.target ?? mission)
    if (actors.length === 0 || actors.some((a) => namesActor(who, a))) return []
    return [{ scenario: sc, mission, who, actors }]
  })
}

// Lot K1 (2e audit qualité) : le décideur agit dans la mission, mais à
// aucune étape de SON scénario — dans l'exemple 112 lui-même, SCN-002 et
// SCN-006 : « le chef de salle décide », sans que le récit dise où. On
// répare en lui donnant son étape (une de ses activités de la Cible) ou en
// confiant la décision à un acteur des étapes.
export interface AbsentDecider {
  scenario: ConopsScenario
  mission: Project
  who: string
  // Acteurs des étapes du scénario, à qui confier la décision.
  stepActors: string[]
  // Activités du décideur sur la Cible, pour lui ajouter son étape.
  activities: { id: string; name: string }[]
}

export function absentDeciders(product: Product, missions: Project[]): AbsentDecider[] {
  const misplaced = new Set(misplacedDecisions(product, missions).map((d) => d.scenario.id))
  return retainedScenarios(product.conops).flatMap((sc) => {
    const who = sc.decisionPoint?.who?.trim()
    const mission = missions.find((m) => m.id === sc.missionId)
    if (!who || !mission || sc.steps.length === 0 || misplaced.has(sc.id)) return []
    const stepActors = [...new Set(sc.steps.map((st) => stepActorName(st, mission)).filter(Boolean))]
    if (stepActors.some((a) => namesActor(who, a))) return []
    const variant = mission.target ?? mission
    const decider = variant.actors.find((a) => namesActor(who, a.name))
    const activities = decider ? variant.activities.filter((a) => a.actorId === decider.id).map((a) => ({ id: a.id, name: a.name })) : []
    return [{ scenario: sc, mission, who, stepActors, activities }]
  })
}

// Revue UX : un même décideur mal placé dans plusieurs scénarios d'une
// mission (cas courant : l'IA reprend le même acteur) se corrige en un
// choix, pas un choix par scénario.
export function deciderGroups(misplaced: MisplacedDecision[]) {
  const groups = new Map<string, { key: string; who: string; mission: Project; actors: string[]; scenarios: MisplacedDecision['scenario'][] }>()
  for (const d of misplaced) {
    const key = `${d.mission.id}|${d.who.toLocaleLowerCase('fr')}`
    const g = groups.get(key)
    if (g) g.scenarios.push(d.scenario)
    else groups.set(key, { key, who: d.who, mission: d.mission, actors: d.actors, scenarios: [d.scenario] })
  }
  return [...groups.values()]
}
