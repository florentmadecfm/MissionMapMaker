import type { Activity, Actor, Product, Project, ProjectVariant } from '../../api/types'
import { versionState } from './productVersions'

// Petites aides partagées par les modules du CONOPS (non réexportées).
export const actorOf = (variant: Pick<ProjectVariant, 'actors'>, a: Activity): Actor | undefined => variant.actors.find((x) => x.id === a.actorId)
export const actorName = (variant: Pick<ProjectVariant, 'actors'>, a: Activity) => actorOf(variant, a)?.name ?? '?'

// Variante Cible d'une mission, null si elle n'en a pas.
export function targetOf(mission: Project): ProjectVariant | null {
  return mission.target ?? null
}

export function sortedActivities(variant: Pick<ProjectVariant, 'phases' | 'activities'>): Activity[] {
  const phaseOrder = new Map(variant.phases.map((p) => [p.id, p.order]))
  return [...variant.activities].sort((a, b) => (phaseOrder.get(a.phaseId) ?? 0) - (phaseOrder.get(b.phaseId) ?? 0) || a.order - b.order)
}

// « A, B et C »
export const joinFr = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`)

export const isOut = (product: Product, a: Activity) => versionState(a, product.versions).kind === 'out'
// Sans point final, pour composer une phrase.
export const bare = (s: string) => s.trim().replace(/[.;]+$/, '')

// Lot F (audit : « et Position de l'appelant », « , Attente de 25 s ») :
// un texte saisi repris au milieu d'une phrase perd sa majuscule initiale
// — sauf un sigle ou un mot tout en capitales (SAMU, AML, V1).
function lowerFirst(s: string): string {
  const t = s.trim()
  const first = t.split(/\s/)[0] ?? ''
  if (first.length > 1 && first === first.toLocaleUpperCase('fr')) return t
  if (/^\p{Lu}\p{Ll}/u.test(t)) return t.charAt(0).toLocaleLowerCase('fr') + t.slice(1)
  return t
}

// Texte saisi, sans point final, à insérer au milieu d'une phrase.
export const mid = (s: string) => lowerFirst(bare(s))

// Lot F (audit : « 7 étape(s) », « 5 acteur(s) » sonnent comme un export
// de base de données) : « 1 activité », « 3 activités ».
export const nb = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`

// « de Chef de salle », « d’Appelant » (élision devant une voyelle ; le h
// est laissé de côté, aspiré ou muet selon le mot).
export const deName = (name: string) => (/^[aeiouyàâäéèêëîïôöûüœæ]/iu.test(name.trim()) ? `d’${name.trim()}` : `de ${name.trim()}`)

// Champ saisi non vide.
export const filled = (s: string | undefined) => Boolean(s?.trim())

// Lot H3 : clés « à relire » des mesures d'efficacité et des rôles
// d'acteurs proposés par l'IA (rôle : par nom d'acteur, sans casse).
export const AI_KPI = (id: string) => `kpi:${id}`
export const AI_ROLE = (name: string) => `role:${name.trim().toLowerCase()}`

// Lot I4 (audit qualité : « Priorités entre les changements : Priorités
// entre les changements… ») : un texte de l'IA qui recommence par
// l'intitulé de son champ en est débarrassé — le document l'écrit déjà.
// Le premier intitulé reconnu est retiré ; « Formation-action » n'est pas
// un intitulé suivi d'un tiret (il en faut un entouré d'espaces).
const labelPattern = (label: string) =>
  label
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/['’]/g, '[’\']')
export function withoutLabel(text: string, labels: string[]): string {
  const t = text.trim()
  for (const label of labels) {
    if (!label.trim()) continue
    const m = new RegExp(`^[*_#\\s]*${labelPattern(label)}[*_]*(?:\\s*[:—–]|\\s+-)\\s*`, 'iu').exec(t)
    if (!m || m[0].length >= t.length) continue
    const rest = t.slice(m[0].length)
    return rest.charAt(0).toLocaleUpperCase('fr') + rest.slice(1)
  }
  return t
}
