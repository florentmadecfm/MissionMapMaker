import type { Activity, Actor, DraftTarget, Interaction, Phase, Product, ProductConops, ProductKpi, ProductVersion, Project, ProjectVariant, TargetProposalContext } from '../../api/types'
import { AI_KPI, AI_ROLE } from './conopsShared'
import { OUT_OF_PRODUCT, versionLabel } from './productVersions'

// Lot G2 de l'audit « simplifier, automatiser, favoriser l'IA » : la Cible
// d'une mission se faisait en copiant l'Actuel puis en le modifiant
// activité par activité — la partie la plus manuelle du parcours. L'IA la
// propose ; elle reste marquée (« target:<mission> ») jusqu'à ce qu'on la
// valide, après l'avoir relue sur la carte (comparaison Actuel → Cible).

const AI_TARGET = (missionId: string) => `target:${missionId}`

const norm = (s: string) => s.trim().toLocaleLowerCase('fr').replace(/\s+/g, ' ')
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`
const ACTOR_COLORS = ['#2563eb', '#f97316', '#a855f7', '#dc2626', '#0ea5e9', '#16a34a', '#64748b']

export function targetProposalContext(product: Product, mission: Project): TargetProposalContext {
  const actorName = (id: string) => mission.actors.find((a) => a.id === id)?.name ?? '?'
  const phaseName = (id: string) => mission.phases.find((p) => p.id === id)?.name ?? '?'
  const c = product.conops
  return {
    productName: product.name,
    problem: c.problem?.trim() || undefined,
    vision: product.visionStatement?.trim() || undefined,
    differentiators: product.differentiators.filter((d) => d.trim()),
    exclusions: c.exclusions?.trim() || undefined,
    limitations: c.limitations?.trim() || undefined,
    versions: product.versions.map(versionLabel),
    mission: {
      name: mission.name,
      actors: mission.actors.map((a) => ({ name: a.name, kind: a.kind === 'system' ? 'system' : 'person', about: (a.about || a.description || '').trim() || undefined })),
      phases: [...mission.phases].sort((a, b) => a.order - b.order).map((p) => p.name),
      activities: mission.activities.map((a) => ({
        ref: a.id,
        name: a.name,
        actor: actorName(a.actorId),
        phase: phaseName(a.phaseId),
        painPoints: a.painPoints.map((p) => p.text).filter((t) => t.trim()),
      })),
      interactions: mission.interactions.map((i) => ({ from: i.fromActivityId, to: i.toActivityId, information: i.information || undefined, condition: i.condition || undefined })),
    },
  }
}

// Version proposée → identifiant : « hors produit », une version du produit
// (nom exact ou libellé complet, ou nom qui commence par le libellé proposé,
// « V1 » → « V1 — Prise d'appel unifiée »), sinon une version nouvelle.
function resolveVersion(name: string | undefined, versions: ProductVersion[], created: ProductVersion[]): string | undefined {
  const v = name?.trim()
  if (!v) return undefined
  if (/^hors[\s-]produit$/i.test(v)) return OUT_OF_PRODUCT
  const all = [...versions, ...created]
  const found =
    all.find((x) => norm(x.name) === norm(v) || norm(versionLabel(x)) === norm(v)) ??
    all.find((x) => norm(x.name).startsWith(`${norm(v)} `) || norm(versionLabel(x)).startsWith(`${norm(v)} `))
  if (found) return found.id
  const fresh = { id: newId('ver'), name: v }
  created.push(fresh)
  return fresh.id
}

export interface ProposedTarget {
  target: ProjectVariant
  // Versions du produit que la proposition introduit (aucune existante ne
  // correspondait) : à ajouter au produit.
  newVersions: ProductVersion[]
}

export function targetFromProposal(product: Product, mission: Project, draft: DraftTarget): ProposedTarget {
  const actors: Actor[] = [...mission.actors]
  for (const a of draft.newActors ?? []) {
    if (!a.name.trim() || actors.some((x) => norm(x.name) === norm(a.name))) continue
    actors.push({
      id: newId('act'),
      name: a.name.trim(),
      color: ACTOR_COLORS[actors.length % ACTOR_COLORS.length],
      description: '',
      subLanes: 0,
      about: a.about?.trim() ?? '',
      bio: '',
      goals: [],
      painPoints: [],
      ...(a.kind === 'system' ? { kind: 'system' as const } : {}),
    })
  }
  const phases: Phase[] = [...mission.phases]
  const phaseId = (name: string) => {
    const found = phases.find((p) => norm(p.name) === norm(name))
    if (found) return found.id
    const fresh: Phase = { id: newId('ph'), name: name.trim(), order: phases.length, subColumns: 0, icon: '', kpiLinks: [] }
    phases.push(fresh)
    return fresh.id
  }
  const created: ProductVersion[] = []
  const activities: Activity[] = []
  const usedIds = new Set<string>()
  const orderIn = new Map<string, number>()
  for (const d of draft.activities) {
    const actor = actors.find((x) => norm(x.name) === norm(d.actor))
    if (!actor || !d.name.trim() || !d.phase.trim()) continue
    const ph = phaseId(d.phase)
    const slot = `${ph}|${actor.id}`
    const order = orderIn.get(slot) ?? 0
    orderIn.set(slot, order + 1)
    const source = d.from ? mission.activities.find((a) => a.id === d.from) : undefined
    const reuse = source && !usedIds.has(source.id) ? source : undefined
    const unchanged = reuse && norm(reuse.name) === norm(d.name)
    const version = resolveVersion(d.version, product.versions, created)
    const activity: Activity = reuse
      ? {
          ...reuse,
          name: d.name.trim(),
          actorId: actor.id,
          phaseId: ph,
          order,
          description: d.description?.trim() || reuse.description,
          // Les irritants restent sur une activité inchangée ; une activité
          // transformée par le produit est censée les traiter.
          painPoints: unchanged ? reuse.painPoints : [],
          ...(version ? { productVersionId: version } : {}),
        }
      : {
          id: newId('a'),
          name: d.name.trim(),
          actorId: actor.id,
          phaseId: ph,
          order,
          column: 0,
          subRow: 0,
          offsetX: 0,
          offsetY: 0,
          description: d.description?.trim() ?? '',
          userStories: [],
          traceLinks: [],
          painPoints: [],
          kpiLinks: [],
          ...(version ? { productVersionId: version } : {}),
        }
    usedIds.add(activity.id)
    activities.push(activity)
  }
  const find = (name: string, actorName?: string) =>
    activities.find((a) => norm(a.name) === norm(name) && (!actorName?.trim() || norm(actors.find((x) => x.id === a.actorId)?.name ?? '') === norm(actorName))) ??
    activities.find((a) => norm(a.name) === norm(name))
  const interactions: Interaction[] = []
  for (const i of draft.interactions) {
    const from = find(i.from, i.fromActor)
    const to = find(i.to, i.toActor)
    if (!from || !to || from.id === to.id) continue
    if (interactions.some((x) => x.fromActivityId === from.id && x.toActivityId === to.id && norm(x.information) === norm(i.information ?? ''))) continue
    interactions.push({
      id: newId('i'),
      fromActivityId: from.id,
      toActivityId: to.id,
      information: i.information?.trim() ?? '',
      ...(i.condition?.trim() ? { condition: i.condition.trim() } : {}),
    })
  }
  return { target: { label: 'Cible', actors, phases, activities, interactions }, newVersions: created }
}

// Propositions de l'IA encore à relire, sans celles devenues sans objet (la
// Cible proposée a été supprimée, la mission déliée, le scénario supprimé).
export function pendingProposals(c: ProductConops, missions?: Project[], kpis?: ProductKpi[]): string[] {
  return (c.aiPending ?? []).filter((k) => {
    // Lot H3 : mesure d'efficacité supprimée, rôle effacé ou acteur disparu.
    if (k.startsWith('kpi:')) return !kpis || kpis.some((x) => AI_KPI(x.id) === k)
    if (k.startsWith('role:'))
      return !missions || missions.some((m) => [...m.actors, ...(m.target?.actors ?? [])].some((a) => AI_ROLE(a.name) === k && Boolean(a.description?.trim())))
    // Lot G4 : un scénario proposé puis supprimé ne compte plus.
    if (k.startsWith('scenario:')) return c.scenarios.some((sc) => `scenario:${sc.id}` === k)
    // Lot G3 : une hypothèse proposée puis supprimée non plus.
    if (k.startsWith('hypothesis:')) return (c.hypotheses ?? []).some((h) => `hypothesis:${h.id}` === k)
    if (!k.startsWith('target:')) return true
    if (!missions) return true
    const m = missions.find((x) => AI_TARGET(x.id) === k)
    return Boolean(m?.target)
  })
}

export const isTargetPending = (c: ProductConops, missionId: string) => (c.aiPending ?? []).includes(AI_TARGET(missionId))

export function markTargetPending(c: ProductConops, missionId: string): ProductConops {
  return isTargetPending(c, missionId) ? c : { ...c, aiPending: [...(c.aiPending ?? []), AI_TARGET(missionId)] }
}

export function acceptTarget(c: ProductConops, missionId: string): ProductConops {
  return { ...c, aiPending: (c.aiPending ?? []).filter((k) => k !== AI_TARGET(missionId)) }
}
