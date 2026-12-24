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

// Champ saisi non vide.
export const filled = (s: string | undefined) => Boolean(s?.trim())
