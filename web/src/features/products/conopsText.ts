import type { ConopsComment, ConopsProofreadContext, DraftConopsRemark, Product, ProductConops, Project, RemarkCategory } from '../../api/types'
import { type ConopsBlock, type ConopsDocument, type ConopsSection, buildConops } from './conopsDocument'
import { DECISION_LABEL, scenarioKindLabel } from './conopsScenarios'
import { newCommentId } from './conopsReview'

// Lot F de l'audit contradictoire : le CONOPS en texte brut, tel que le
// Word le présente (mode document, champs saisis compris) — pour le texte
// de référence relu (conopsDocumentText.test.ts) et pour la relecture du
// document par l'IA. Cartes et tableaux de bord de relecture (circuit,
// versions figées) n'y figurent pas : ce sont des notes de travail.

export function blockLines(b: ConopsBlock, c: ProductConops): string[] {
  switch (b.kind) {
    case 'heading':
      return [`## ${b.text}`]
    case 'lead':
    case 'paragraph':
    case 'alert':
      return [b.text]
    case 'missing':
      return [`[À compléter] ${b.text}`]
    case 'list':
      return b.items.map((x) => `- ${x}`)
    case 'table':
      return [b.headers.join(' | '), ...b.rows.map((r) => r.join(' | ').replace(/\n/g, ' / '))]
    case 'mapOrTable':
      return [`[Carte] ${b.caption}`, b.headers.join(' | '), ...b.rows.map((r) => r.join(' | '))]
    case 'field':
      return [`${b.label} : ${c[b.field]?.trim() || '[À compléter]'}`]
    case 'listField': {
      const items = (c[b.field] ?? []).filter((x) => x.trim())
      return [`${b.label} :`, ...(items.length > 0 ? items.map((x) => `- ${x}`) : ['[À compléter]'])]
    }
    case 'decisions':
      return (c.decisions ?? []).length > 0
        ? c.decisions.map((d) => `- ${d.subject || '?'} : ${d.decision || '?'}${d.reason ? ` (raison : ${d.reason})` : ''}`)
        : ['[À compléter] Aucune décision consignée.']
    case 'scenarios':
      return b.items.flatMap((v) => [
        `### ${v.code} — ${v.title} (${scenarioKindLabel(v.kind)}${v.missionName ? `, mission ${v.missionName}` : ''})`,
        ...(v.rationale ? [`Pourquoi ce scénario : ${v.rationale}`] : []),
        `Déclencheur : ${v.trigger || '[À compléter]'}`,
        ...v.steps.map((st, i) => `${i + 1}. ${st.actor} : ${st.action || '…'} — ${DECISION_LABEL[st.decision]}`),
        ...(v.decisionPoint !== undefined ? [`Point de décision : ${v.decisionPoint || '[À compléter]'}`] : []),
        `Résultat attendu : ${v.outcome || '[À compléter]'}`,
        ...(v.successCriterion !== undefined ? [`Critère de succès : ${v.successCriterion || '[À compléter]'}`] : []),
        ...(v.needs.length > 0 ? [`Besoins révélés : ${v.needs.join(' ; ')}`] : []),
      ])
    default:
      return []
  }
}

export const sectionPlainText = (s: ConopsSection, c: ProductConops) => s.blocks.flatMap((b) => blockLines(b, c)).join('\n')

export const conopsPlainText = (d: ConopsDocument, c: ProductConops) =>
  d.sections.map((s) => [`# ${s.number}. ${s.title}`, sectionPlainText(s, c), ''].join('\n')).join('\n')

// --- Ce qui a changé depuis une version figée (lot F) ---
// L'audit : « Modifié depuis la dernière version validée » sans dire quoi —
// l'exploitant devait tout relire. Comparaison ligne à ligne du texte du
// document, section par section ; une version figée ancienne (blocs d'une
// forme antérieure) est lue au mieux, un bloc illisible est ignoré.

export interface SectionChange {
  id: string
  number: string
  title: string
  added: string[]
  removed: string[]
  isNew: boolean
}

function safeLines(section: Partial<ConopsSection>, c: ProductConops): string[] {
  return (section.blocks ?? []).flatMap((b) => {
    try {
      return blockLines(b, c)
    } catch {
      return []
    }
  })
}

// Multiensembles : une ligne répétée deux fois puis une seule a « perdu » une occurrence.
function minus(a: string[], b: string[]): string[] {
  const left = new Map<string, number>()
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1)
  return a.filter((x) => {
    const n = left.get(x) ?? 0
    if (n === 0) return true
    left.set(x, n - 1)
    return false
  })
}

export function conopsChanges(frozenDoc: unknown, frozenContext: Omit<ProductConops, 'snapshots'>, doc: ConopsDocument, conops: ProductConops): SectionChange[] {
  const before = ((frozenDoc as Partial<ConopsDocument> | null)?.sections ?? []) as Partial<ConopsSection>[]
  const oldConops = { ...frozenContext, snapshots: [] } as ProductConops
  const changes: SectionChange[] = []
  const ids = [...doc.sections.map((s) => s.id), ...before.map((s) => s.id ?? '').filter((id) => id && !doc.sections.some((s) => s.id === id))]
  for (const id of ids) {
    const now = doc.sections.find((s) => s.id === id)
    const then = before.find((s) => s.id === id)
    const newLines = now ? safeLines(now, conops) : []
    const oldLines = then ? safeLines(then, oldConops) : []
    const added = minus(newLines, oldLines)
    const removed = minus(oldLines, newLines)
    if (added.length + removed.length === 0) continue
    changes.push({ id, number: now?.number ?? then?.number ?? '', title: now?.title ?? then?.title ?? id, added, removed, isNew: !then })
  }
  return changes
}

// --- Relecture du document par l'IA ---

export function conopsProofreadContext(product: Product, missions: Project[]): ConopsProofreadContext {
  const doc = buildConops(product, missions, { document: true })
  return {
    productName: product.name,
    sections: doc.sections.map((s) => ({ id: s.id, number: s.number, title: s.title, text: sectionPlainText(s, product.conops) })),
  }
}

export const AI_REVIEWER = 'Relecteur IA'

export const REMARK_CATEGORY_LABEL: Record<RemarkCategory, string> = {
  clarity: 'Clarté',
  jargon: 'Jargon',
  consistency: 'Cohérence',
  vague: 'Invérifiable',
  missing: 'Manque',
}

// Les remarques deviennent des commentaires de section signés « Relecteur
// IA », à traiter comme ceux d'un relecteur humain. Une nouvelle relecture
// remplace les remarques de l'IA encore en suspens (pas d'accumulation de
// doublons) ; celles déjà traitées restent, pour l'historique.
export function withAiRemarks(comments: ConopsComment[] | undefined, remarks: DraftConopsRemark[], now = new Date()): ConopsComment[] {
  const kept = (comments ?? []).filter((c) => c.author !== AI_REVIEWER || c.resolved)
  const fresh = remarks.map((r) => ({
    id: newCommentId(),
    sectionId: r.section,
    author: AI_REVIEWER,
    text: [
      `${REMARK_CATEGORY_LABEL[r.category] ?? 'Remarque'} — ${r.remark.trim()}`,
      r.excerpt?.trim() ? `Passage : « ${r.excerpt.trim()} ».` : '',
      r.suggestion?.trim() ? `Suggestion : ${r.suggestion.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' '),
    createdAt: now.toISOString(),
  }))
  return [...kept, ...fresh]
}
