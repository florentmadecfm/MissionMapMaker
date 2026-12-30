import type { ConopsDraftContext, DraftConopsField, Product, ProductConops, Project } from '../../api/types'
import { type ConopsDocument, type ConopsListField, type ConopsTextField, blockField, buildConops } from './conopsDocument'
import { fieldText, sectionPlainText } from './conopsText'
import { isSentence } from './conopsChecklist'
import { withoutLabel } from './conopsShared'
import { mergeRiskDrafts, unqualifiedRisks } from './conopsRisks'

// Lot G1 de l'audit « simplifier, automatiser, favoriser l'IA » : 21 champs
// rédigés du document se tapaient à la main, sans aucune aide. L'IA en
// propose un premier jet à partir du document existant ; chaque proposition
// reste marquée (`aiPending`, « field:<clé> ») jusqu'à ce que l'utilisateur
// la modifie ou la valide — « prêt à valider » l'exige.

export const AI_FIELD = (key: string) => `field:${key}`

// Champs que l'IA peut rédiger : tous les champs du document, sauf ceux
// qu'une personne seule peut renseigner (la validation).
const NOT_DRAFTABLE = new Set(['validatedBy', 'validatedAt'])

export interface DraftableField {
  key: ConopsTextField | ConopsListField | 'risks'
  label: string
  hint: string
  list: boolean
}

export function draftableFields(doc: ConopsDocument): DraftableField[] {
  const seen = new Set<string>()
  const fields: DraftableField[] = []
  for (const s of doc.sections)
    for (const b of s.blocks) {
      const key = blockField(b)
      if (!key || (b.kind !== 'field' && b.kind !== 'listField' && b.kind !== 'risks') || NOT_DRAFTABLE.has(key) || seen.has(key)) continue
      // Anciennes hypothèses en texte libre : remplacées par les hypothèses qualifiées.
      if (key === 'assumptions') continue
      seen.add(key)
      fields.push({ key, label: b.label, hint: b.placeholder, list: b.kind !== 'field' })
    }
  return fields
}

const valueOf = (c: ProductConops, f: DraftableField) => fieldText(c, f.key)

const isEmptyField = (c: ProductConops, f: DraftableField) => valueOf(c, f) === ''

// Champs vides : ce que « Combler les manques » fait rédiger.
export const missingFields = (doc: ConopsDocument, c: ProductConops) => draftableFields(doc).filter((f) => isEmptyField(c, f))

// Champs derrière chaque bonne pratique qu'un premier jet peut régler
// (« Réparer (IA) »). Les autres se règlent dans leur étape (scénarios,
// revue, SSS…) ou par une personne (validation).
const CHECK_FIELDS: Record<string, string[]> = {
  problem: ['problem'],
  concept: ['conceptOverview'],
  justification: ['changeReasons', 'changePriorities'],
  exclusions: ['exclusions'],
  environment: ['places', 'regulations', 'safety'],
  support: ['training', 'maintenance', 'retirement'],
  impacts: ['organizationalImpacts', 'transitionImpacts'],
  analysis: ['advantages', 'disadvantages', 'alternatives'],
  references: ['references'],
  acronyms: ['glossary'],
  risks: ['risks'],
  riskMitigation: ['risks'],
}

// Champs qu'un contrôle en échec fait rédiger : vides, ou trop sommaires
// pour un contrôle qui exige une phrase.
const SENTENCE_FIELDS = new Set(['problem', 'conceptOverview', 'changeReasons', 'advantages', 'disadvantages', 'organizationalImpacts'])
// generic : champs jugés génériques (lot I1, contrôle « substance ») — à
// réécrire en citant le document, ce que leur consigne dit à l'IA.
export function fieldsToRepair(checkId: string, doc: ConopsDocument, c: ProductConops, generic: string[] = []): DraftableField[] {
  if (checkId === 'substance')
    return draftableFields(doc)
      .filter((f) => generic.includes(f.key))
      .map((f) => ({ ...f, hint: `${f.hint} Le texte actuel ne cite rien du document : réécris-le en nommant ses acteurs, missions, activités ou chiffres.` }))
  // Lot K5 : des risques sans conséquence ou sans parade — l'IA complète
  // ceux qui existent (par leur code), sans en retirer.
  if (checkId === 'riskMitigation')
    return unqualifiedRisks(c).length === 0
      ? []
      : draftableFields(doc)
          .filter((f) => f.key === 'risks')
          .map((f) => ({ ...f, hint: `${f.hint} Complète la conséquence et la parade de chaque risque existant, en reprenant son code ; n’en retire aucun.` }))
  const keys = new Set(CHECK_FIELDS[checkId] ?? [])
  return draftableFields(doc).filter(
    (f) => keys.has(f.key) && (isEmptyField(c, f) || (SENTENCE_FIELDS.has(f.key) && !isSentence(valueOf(c, f)))),
  )
}

export function conopsDraftContext(product: Product, missions: Project[], fields: DraftableField[]): ConopsDraftContext {
  const doc = buildConops(product, missions, { document: true })
  return {
    productName: product.name,
    document: doc.sections.map((s) => ({ id: s.id, number: s.number, title: s.title, text: sectionPlainText(s, product.conops) })),
    fields: fields.map((f) => ({ key: f.key, label: f.label, hint: f.hint, current: valueOf(product.conops, f) || undefined, list: f.list || undefined })),
  }
}

// Applique les premiers jets reçus et les marque « proposé par l'IA ».
// Une réponse pour un champ non demandé est ignorée.
export function applyDrafts(c: ProductConops, fields: DraftableField[], drafts: DraftConopsField[]): { conops: ProductConops; applied: string[] } {
  const byKey = new Map(fields.map((f) => [f.key as string, f]))
  const patch: Record<string, unknown> = {}
  const applied: string[] = []
  for (const d of drafts) {
    const f = byKey.get(d.key)
    if (!f || applied.includes(d.key)) continue
    if (f.key === 'risks') {
      // Lot K5 : une ligne par risque, relue en risque / conséquence /
      // parade ; ce que l'utilisateur a écrit n'est jamais remplacé.
      const lines = (d.items ?? (d.text ? d.text.split('\n') : [])).map((x) => withoutLabel(x.trim().replace(/^[-•*]\s*/, ''), [f.label, 'Risque']))
      const risks = mergeRiskDrafts(c.risks ?? [], lines)
      if (JSON.stringify(risks) === JSON.stringify(c.risks ?? [])) continue
      patch.risks = risks
    } else if (f.list) {
      const items = (d.items ?? []).map((x) => withoutLabel(x.trim().replace(/^[-•*]\s*/, ''), [f.label])).filter(Boolean)
      if (items.length === 0) continue
      patch[f.key] = items
    } else {
      const text = d.text?.trim() && withoutLabel(d.text, [f.label])
      if (!text) continue
      patch[f.key] = text
    }
    applied.push(d.key)
  }
  const pending = new Set([...(c.aiPending ?? []), ...applied.map(AI_FIELD)])
  return { conops: { ...c, ...patch, aiPending: [...pending] }, applied }
}

export const isAiPending = (c: ProductConops, key: string) => (c.aiPending ?? []).includes(AI_FIELD(key))

// Accepter une proposition, ou la modifier (l'utilisateur la fait sienne).
export function acceptAi(c: ProductConops, keys: string[]): ProductConops {
  const drop = new Set(keys.map(AI_FIELD))
  const left = (c.aiPending ?? []).filter((k) => !drop.has(k))
  return left.length === (c.aiPending ?? []).length ? c : { ...c, aiPending: left }
}

// Saisie de l'utilisateur : les champs modifiés ne sont plus « proposés par l'IA ».
export const withEdit = (c: ProductConops, patch: Partial<ProductConops>): ProductConops => acceptAi({ ...c, ...patch }, Object.keys(patch))

// Nombre de propositions en attente dans une section du document.
export function sectionPending(c: ProductConops, blocks: ConopsDocument['sections'][number]['blocks']): number {
  return blocks.filter((b) => {
    const key = blockField(b)
    return key !== undefined && isAiPending(c, key)
  }).length
}
