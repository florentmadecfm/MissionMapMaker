import type { ConopsComment, ConopsProofreadContext, DraftConopsRemark, Product, ProductConops, Project, RemarkCategory } from '../../api/types'
import { type ConopsBlock, type ConopsDocument, type ConopsSection, blockField, buildConops } from './conopsDocument'
import { RISK_HEADERS, riskLine, riskRows, statedRisks } from './conopsRisks'
import { DECISION_LABEL, scenarioKindLabel } from './conopsScenarios'
import { newCommentId } from './conopsReview'

// Lot F de l'audit contradictoire : le CONOPS en texte brut, tel que le
// Word le présente (mode document, champs saisis compris) — pour le texte
// de référence relu (conopsDocumentText.test.ts) et pour la relecture du
// document par l'IA. Cartes et tableaux de bord de relecture (circuit,
// versions figées) n'y figurent pas : ce sont des notes de travail.

function blockLines(b: ConopsBlock, c: ProductConops): string[] {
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
    case 'risks': {
      const rows = riskRows(c)
      return rows.length > 0 ? [`${b.label} :`, RISK_HEADERS.join(' | '), ...rows.map((r) => r.join(' | '))] : [`${b.label} : [À compléter]`]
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
        ...v.steps.map((st, i) => `${i + 1}. ${st.actor} : ${st.action || '…'}${st.decision ? ` — ${DECISION_LABEL[st.decision]}` : ''}`),
        ...(v.decisionPoint !== undefined ? [`Point de décision : ${v.decisionPoint || '[À compléter]'}`] : []),
        `Résultat attendu : ${v.outcome || '[À compléter]'}`,
        ...(v.successCriterion !== undefined ? [`Critère de succès : ${v.successCriterion || '[À compléter]'}`] : []),
        ...(v.needs.length > 0 ? [`Besoins révélés : ${v.needs.join(' ; ')}`] : []),
      ])
    default:
      return []
  }
}

export const sectionPlainText = (s: ConopsSection, c: ProductConops) => condensedBlocks(s.blocks, c).flatMap((b) => blockLines(b, c)).join('\n')

// Lot I4 (audit qualité : quatre lignes « À compléter » de suite pour le
// soutien, trois pour la justification) : dans le document remis, les
// champs vides qui se suivent tiennent en une ligne « À compléter —
// Modalités de déploiement, formation, retrait ». Un champ vide isolé
// garde sa ligne, à sa place. L'onglet, outil de saisie, n'est pas touché.
const MISSING_LABEL: Partial<Record<string, string>> = { validatedAt: 'date de validation' }
const isEmptyField = (b: ConopsBlock, c: ProductConops) =>
  (b.kind === 'field' && !c[b.field]?.trim()) ||
  (b.kind === 'listField' && !(c[b.field] ?? []).some((x) => x.trim())) ||
  (b.kind === 'risks' && statedRisks(c).length === 0)

// Valeur d'un champ saisi, en texte : ce que l'IA reçoit pour le réécrire
// et ce que la file « À valider » montre. Un risque tient sur une ligne,
// avec son code (lot K5).
export function fieldText(c: ProductConops, key: string): string {
  if (key === 'risks') return statedRisks(c).map(riskLine).join('\n')
  const v = c[key as keyof ProductConops]
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').join('\n')
  return typeof v === 'string' ? v.trim() : ''
}

export function condensedBlocks(blocks: ConopsBlock[], c: ProductConops): ConopsBlock[] {
  const out: ConopsBlock[] = []
  let run: ConopsBlock[] = []
  const flush = () => {
    if (run.length >= 2) {
      const labels = run.map((b, i) => {
        const field = blockField(b)
        const label = field && 'label' in b ? (MISSING_LABEL[field] ?? b.label) : ''
        return i === 0 ? label : label.charAt(0).toLocaleLowerCase('fr') + label.slice(1)
      })
      out.push({ kind: 'missing', text: labels.join(', ') })
    } else out.push(...run)
    run = []
  }
  for (const b of blocks) {
    if (isEmptyField(b, c)) run.push(b)
    else {
      flush()
      out.push(b)
    }
  }
  flush()
  return out
}

// Lot H2 de l'audit « mission CONOPS » : les trous que l'IA laisse quand
// une information manque (consigne des prompts : « [à chiffrer] »,
// « [à préciser] », référence « (à vérifier) »). Un document qui en
// contient n'est pas prêt à valider, même relu.
// « [À compléter] » n'en est pas un : c'est la marque d'un champ vide dans
// le texte du document, mesurée par les autres contrôles.
const AI_HOLE = /\[\s*à\s+(?:chiffrer|préciser)\s*\]|\(\s*à\s+vérifier\s*\)/gi
export const countAiHoles = (text: string) => (text.match(AI_HOLE) ?? []).length
export function aiHoles(doc: ConopsDocument, c: ProductConops): { number: string; title: string; count: number }[] {
  return doc.sections.flatMap((s) => {
    const count = countAiHoles(sectionPlainText(s, c))
    return count > 0 ? [{ number: s.number, title: s.title, count }] : []
  })
}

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

// Lot H2 : ce que le Word doit signaler — les propositions de l'IA encore
// à relire, présentes dans ce document (une clé obsolète ne compte pas).
// Le lecteur du Word (l'exploitant) voit ainsi ce que personne n'a relu.
export function aiPendingInDocument(doc: ConopsDocument, c: ProductConops): { fields: number; scenarios: number; hypotheses: number; targets: number; total: number } {
  const pending = new Set(c.aiPending ?? [])
  const blocks = doc.sections.flatMap((s) => s.blocks)
  const fieldKeys = new Set(blocks.flatMap((b) => blockField(b) ?? []))
  const targetIds = new Set(blocks.flatMap((b) => ((b.kind === 'mapOrTable' || b.kind === 'missionMap') && b.variant === 'target' ? [b.missionId] : [])))
  const filledField = (key: string) => fieldText(c, key) !== ''
  const fields = [...fieldKeys].filter((k) => pending.has(`field:${k}`) && filledField(k)).length
  const scenarios = c.scenarios.filter((sc) => pending.has(`scenario:${sc.id}`)).length
  const hypotheses = (c.hypotheses ?? []).filter((h) => pending.has(`hypothesis:${h.id}`)).length
  const targets = [...targetIds].filter((id) => pending.has(`target:${id}`)).length
  return { fields, scenarios, hypotheses, targets, total: fields + scenarios + hypotheses + targets }
}

export const AI_PENDING_MARK = '✨ Proposition de l’IA, à relire'

export const AI_REVIEWER = 'Relecteur IA'

const REMARK_CATEGORY_LABEL: Record<RemarkCategory, string> = {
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
