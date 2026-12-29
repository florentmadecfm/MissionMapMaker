import type { Activity, Product, Project, ProjectVariant } from '../../api/types'
import { isOut } from './conopsShared'

// Lot F de l'audit contradictoire : le §8 disait « 8 activités ajoutées et
// 7 retirées » — exact, et inutile : personne n'y lit ce qui change pour
// lui. Ici, rôle par rôle, ce que chacun ne fait plus, fait autrement et
// fait de nouveau en passant de l'Actuel à la Cible.
//
// Rapprochement par NOM (d'acteur, puis d'activité), pas par identifiant :
// une Cible saisie à part (ou l'exemple 112) n'a pas les identifiants de
// l'Actuel, et c'est le nom que l'exploitant reconnaît. Est « faite
// autrement » une activité du même acteur dont le nom prolonge l'ancien
// (« Décrocher » → « Décrocher (file d'appels unique) »), ou qui commence
// par le même verbe dans la même phase (« Qualifier l'urgence » →
// « Qualifier avec le questionnaire commun »). Heuristique : un
// rapprochement manqué se lit « ne fait plus » + « nouveau », jamais une
// perte silencieuse.

export interface RoleImpact {
  actor: string
  dropped: string[]
  changed: { from: string; to: string }[]
  gained: string[]
  // Le rôle n'avait aucune activité dans l'Actuel.
  isNew: boolean
  // Lot K1 : le rôle n'a plus aucune activité dans la Cible — un impact
  // majeur (réaffectation, effectifs) que le tableau seul taisait.
  isGone: boolean
}

const norm = (s: string) => s.trim().toLocaleLowerCase('fr').replace(/\s+/g, ' ')
const verb = (s: string) => norm(s).split(/[\s’']/)[0] ?? ''

type Variant = Pick<ProjectVariant, 'actors' | 'activities' | 'phases'>

function activitiesByActor(variant: Variant, keep: (a: Activity) => boolean = () => true) {
  const phaseOrder = new Map(variant.phases.map((p) => [p.id, p.order]))
  const sorted = [...variant.activities].sort((a, b) => (phaseOrder.get(a.phaseId) ?? 0) - (phaseOrder.get(b.phaseId) ?? 0) || a.order - b.order)
  const map = new Map<string, { name: string; activities: Activity[] }>()
  for (const actor of variant.actors) map.set(norm(actor.name), { name: actor.name.trim(), activities: [] })
  for (const a of sorted) {
    if (!keep(a)) continue
    const actor = variant.actors.find((x) => x.id === a.actorId)
    if (actor) map.get(norm(actor.name))?.activities.push(a)
  }
  return map
}

const phaseOf = (v: Variant, a: Activity) => norm(v.phases.find((p) => p.id === a.phaseId)?.name ?? '')

// Document : les activités hors produit de la Cible ne sont pas citées
// (choix du Word), mais elles comptent pour le rapprochement — une
// activité qui reste, hors produit, n'est pas « perdue » ; et un acteur
// qui n'a plus que des activités hors produit est un acteur de
// l'opération (§3), pas un rôle du produit.
export function roleImpacts(product: Product, mission: Project, document = false): RoleImpact[] {
  const target = mission.target
  if (!target) return []
  const before = activitiesByActor(mission)
  const after = activitiesByActor(target)
  const cited = (a: Activity) => !(document && isOut(product, a))
  const rows: RoleImpact[] = []
  const keys = [...after.keys(), ...[...before.keys()].filter((k) => !after.has(k))]
  for (const key of keys) {
    const old = before.get(key)?.activities ?? []
    const next = after.get(key)?.activities ?? []
    if (document && next.length > 0 && next.every((a) => !cited(a))) continue
    const oldNames = new Set(old.map((a) => norm(a.name)))
    const matched = new Set(next.filter((a) => oldNames.has(norm(a.name))).map((a) => norm(a.name)))
    const free = (a: Activity) => cited(a) && !matched.has(norm(a.name))
    const changed: RoleImpact['changed'] = []
    const dropped: string[] = []
    for (const a of old) {
      if (matched.has(norm(a.name))) continue
      const twin =
        next.find((b) => free(b) && norm(b.name).startsWith(norm(a.name))) ??
        next.find((b) => free(b) && verb(b.name) === verb(a.name) && phaseOf(target, b) === phaseOf(mission, a))
      if (twin) {
        matched.add(norm(twin.name))
        changed.push({ from: a.name.trim(), to: twin.name.trim() })
      } else dropped.push(a.name.trim())
    }
    const gained = next.filter(free).map((a) => a.name.trim())
    if (dropped.length + changed.length + gained.length === 0) continue
    rows.push({ actor: after.get(key)?.name ?? before.get(key)?.name ?? key, dropped, changed, gained, isNew: old.length === 0, isGone: old.length > 0 && next.length === 0 })
  }
  return rows
}

// Rôles de la Cible que le passage ne change pas (dits en une phrase).
export function unchangedRoles(product: Product, mission: Project, document = false): string[] {
  const target = mission.target
  if (!target) return []
  const impacted = new Set(roleImpacts(product, mission, document).map((r) => norm(r.actor)))
  const after = activitiesByActor(target, (a) => !(document && isOut(product, a)))
  return [...after.values()].filter((x) => x.activities.length > 0 && !impacted.has(norm(x.name))).map((x) => x.name)
}

// Lot K1 : les rôles qui n'ont plus aucune activité dans la Cible d'une
// mission ; leur devenir appartient aux impacts sur l'organisation.
export function goneRoles(product: Product, missions: Project[]): { mission: Project; actor: string }[] {
  return missions.flatMap((m) => roleImpacts(product, m, true).filter((r) => r.isGone).map((r) => ({ mission: m, actor: r.actor })))
}
