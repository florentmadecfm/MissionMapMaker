import type { Product, ProductConops, Project } from '../../api/types'
import { buildConops } from './conopsDocument'
import { draftableFields } from './conopsDraft'
import { openChallenges } from './conopsChallenges'
import { openComments } from './conopsReview'
import { AI_REVIEWER } from './conopsText'
import { pendingProposals } from './conopsTarget'
import type { JourneyStep } from './journey'

// Lot G4 : une seule file pour tout ce que l'IA a proposé et que personne
// n'a encore relu — champs du document, Cibles, scénarios — plutôt que de
// les chercher dans six étapes. Valider, aller voir, ou rejeter.

export type QueueKind = 'field' | 'target' | 'scenario' | 'hypothesis'

export interface QueueItem {
  key: string
  kind: QueueKind
  // Clé du champ, identifiant de la mission ou du scénario.
  ref: string
  title: string
  preview: string
  step: JourneyStep
}

const cut = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function reviewQueue(product: Product, missions: Project[]): QueueItem[] {
  const c = product.conops
  const doc = buildConops(product, missions)
  const fields = new Map(draftableFields(doc).map((f) => [f.key as string, f]))
  const sectionOf = new Map(doc.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === 'field' || b.kind === 'listField' ? [[b.field as string, `§${s.number}`] as const] : []))))
  const items: QueueItem[] = []
  for (const key of pendingProposals(c, missions)) {
    const [kind, ...rest] = key.split(':')
    const ref = rest.join(':')
    if (kind === 'field') {
      const f = fields.get(ref)
      const value = c[ref as keyof ProductConops]
      const text = Array.isArray(value) ? value.join(' ; ') : typeof value === 'string' ? value : ''
      const cadrage = ['problem', 'exclusions', 'limitations', 'changeReasons', 'changePriorities', 'changesNotRetained', 'risks'].includes(ref)
      items.push({ key, kind: 'field', ref, title: `${f?.label ?? ref} (${sectionOf.get(ref) ?? 'document'})`, preview: cut(text), step: cadrage ? 'cadrer' : 'rediger' })
    } else if (kind === 'target') {
      const m = missions.find((x) => x.id === ref)
      if (!m?.target) continue
      items.push({ key, kind: 'target', ref, title: `Cible de « ${m.name} »`, preview: `${m.target.activities.length} activités, ${m.target.interactions.length} échanges`, step: 'cartographier' })
    } else if (kind === 'scenario') {
      const sc = c.scenarios.find((x) => x.id === ref)
      if (!sc) continue
      items.push({ key, kind: 'scenario', ref, title: `${sc.code} — ${sc.title?.trim() || 'sans titre'}`, preview: cut(sc.trigger?.trim() || sc.outcome?.trim() || ''), step: 'scenariser' })
    } else if (kind === 'hypothesis') {
      const h = (c.hypotheses ?? []).find((x) => x.id === ref)
      if (!h) continue
      items.push({ key, kind: 'hypothesis', ref, title: `${h.code} — hypothèse`, preview: cut(h.text?.trim() ?? ''), step: 'cadrer' })
    }
  }
  return items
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
