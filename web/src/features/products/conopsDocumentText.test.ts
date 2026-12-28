import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { emergencyMission, emergencyProduct, EXAMPLE_MISSION_NAME } from '../help/emergencyExample'
import { buildConops, conopsChecklist } from './conops'
import { acceptAi, applyDrafts, conopsDraftContext, fieldsToRepair, isAiPending, missingFields, sectionPending, withEdit } from './conopsDraft'
import { AI_REVIEWER, conopsChanges, conopsPlainText, conopsProofreadContext, withAiRemarks } from './conopsText'

// Lot F de l'audit (« le livrable se lit comme un export de base de
// données », et aucun test ne lisait le texte produit) : le CONOPS de
// l'exemple 112, en mode document (celui du Word), est comparé à un texte
// de référence RELU (__snapshots__/conops-112.txt). Toute modification du
// texte produit apparaît en différence, à relire avant de l'accepter
// (vitest -u).

const base = {
  id: 'p112',
  name: 'x',
  createdAt: '',
  updatedAt: '',
  differentiators: [],
  pillars: [],
  kpis: [],
  specifications: [],
  testScenarios: [],
  userStories: [],
  pendingImpactReviewMissionIds: [],
  pendingScopeReviewMissionIds: [],
  versions: [],
  conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
} as unknown as Product
const mission = { id: 'm112', name: EXAMPLE_MISSION_NAME, createdAt: '', updatedAt: '', productId: 'p112', ...emergencyMission() } as Project
const product = emergencyProduct(base, mission.id)
const doc = buildConops(product, [mission], { document: true })

const plain = conopsPlainText

describe('le CONOPS de l’exemple 112, tel que l’exploitant le lit', () => {
  it('correspond au texte de référence relu', async () => {
    await expect(plain(doc, product.conops)).toMatchFileSnapshot('./__snapshots__/conops-112.txt')
  })

  it('présente l’appelant et les moyens de secours, acteurs de l’opération', () => {
    const actors = doc.sections.find((s) => s.id === 'actors')!
    const others = actors.blocks.filter((b) => b.kind === 'table')[1]
    expect(others && others.kind === 'table' && others.rows.map((r) => r[0])).toEqual(['Appelant', 'Moyens de secours'])
  })

  it('ne répète pas une activité dans le paragraphe d’un acteur', () => {
    const paragraphs = doc.sections.find((s) => s.id === 'actors')!.blocks.filter((b) => b.kind === 'paragraph')
    for (const p of paragraphs) {
      if (p.kind !== 'paragraph') continue
      const quoted = p.text.match(/« [^»]+ »/g) ?? []
      expect(new Set(quoted).size).toBe(quoted.length)
    }
  })

  it('ne répète pas « Exigences : aucune ; tests : aucun » sous les scénarios', () => {
    expect(plain(doc, product.conops)).not.toContain('Exigences : aucune')
  })
})

describe('relecture du document par l’IA (lot F)', () => {
  it('envoie le texte du Word, section par section, sans les notes de travail', () => {
    const ctx = conopsProofreadContext(product, [mission])
    expect(ctx.sections.map((s) => s.id)).toEqual(doc.sections.map((s) => s.id))
    const actors = ctx.sections.find((s) => s.id === 'actors')!
    expect(actors.text).toContain('Autres acteurs de l’opération')
    expect(ctx.sections.map((s) => s.text).join('\n')).not.toMatch(/\[(review|snapshots|decisions)\]/)
  })

  it('dépose les remarques en commentaires « Relecteur IA » et remplace celles encore en suspens', () => {
    const human = { id: 'h', sectionId: 'mission', author: 'Alex', text: 'Et la nuit ?' }
    const doneByAi = { id: 'a1', sectionId: 'concept', author: AI_REVIEWER, text: 'Traitée', resolved: true }
    const openByAi = { id: 'a2', sectionId: 'concept', author: AI_REVIEWER, text: 'Ancienne' }
    const next = withAiRemarks([human, doneByAi, openByAi], [{ section: 'mission', category: 'vague', remark: 'Invérifiable.', excerpt: 'plus vite', suggestion: 'Un seuil.' }])
    expect(next.map((c) => c.id).slice(0, 2)).toEqual(['h', 'a1'])
    expect(next).toHaveLength(3)
    expect(next[2]).toMatchObject({ sectionId: 'mission', author: AI_REVIEWER, text: 'Invérifiable — Invérifiable. Passage : « plus vite ». Suggestion : Un seuil.' })
  })
})

describe('ce qui a changé depuis la version figée (lot F)', () => {
  it('dit, section par section, les lignes ajoutées et retirées — rien si rien n’a changé', () => {
    const frozen = JSON.parse(JSON.stringify(doc))
    const context = { ...product.conops }
    expect(conopsChanges(frozen, context, doc, product.conops)).toEqual([])
    const conops = { ...product.conops, safety: 'Tout appel est décroché, même sans localisation.' }
    const changes = conopsChanges(frozen, context, buildConops({ ...product, conops }, [mission], { document: true }), conops)
    expect(changes).toEqual([
      expect.objectContaining({
        id: 'environment',
        added: ['Contraintes de sécurité et de sûreté : Tout appel est décroché, même sans localisation.'],
        removed: [`Contraintes de sécurité et de sûreté : ${product.conops.safety}`],
        isNew: false,
      }),
    ])
  })

  it('lit une version figée d’une forme antérieure sans planter', () => {
    const old = { sections: [{ id: 'environment', number: '4', title: 'Environnement', blocks: [{ kind: 'table' }, { kind: 'inconnu' }] }] }
    const changes = conopsChanges(old, { ...product.conops, decisions: undefined } as never, doc, product.conops)
    expect(changes.find((c) => c.id === 'environment')?.removed).toEqual([])
    expect(changes.find((c) => c.id === 'traceability')?.isNew).toBe(true)
  })
})

describe('annexe D, glossaire (lot F)', () => {
  it('définit les notions pour le lecteur du document, sans parler de l’outil', () => {
    const glossary = doc.sections.find((s) => s.id === 'glossary')!
    const table = glossary.blocks.find((b) => b.kind === 'table')
    const definitions = table && table.kind === 'table' ? table.rows.map((r) => r[1]).join('\n') : ''
    expect(definitions).not.toBe('')
    expect(definitions).not.toMatch(/étape \d|l’outil|cet outil|parcours en|partagée? par nom|alimente le|entité pivot|Robot Framework|couloirs/)
  })
})

describe('premier jet des champs par l’IA (lot G1)', () => {
  const screenDoc = buildConops(product, [mission])

  it('repère les champs vides à rédiger, jamais la validation ni les anciennes hypothèses', () => {
    const keys = missingFields(screenDoc, product.conops).map((f) => f.key)
    expect(keys).toEqual(expect.arrayContaining(['changeReasons', 'training', 'organizationalImpacts', 'advantages', 'references']))
    expect(keys).not.toEqual(expect.arrayContaining(['validatedBy']))
    expect(keys).not.toContain('validatedAt')
    expect(keys).not.toContain('assumptions')
    expect(keys).not.toContain('problem')
  })

  it('« Réparer » vise les champs de la bonne pratique, vides ou trop sommaires', () => {
    const conops = { ...product.conops, changeReasons: 'Trop lent', changePriorities: 'V1 d’abord' }
    expect(fieldsToRepair('justification', screenDoc, conops).map((f) => f.key)).toEqual(['changeReasons'])
    expect(fieldsToRepair('support', screenDoc, conops).map((f) => f.key)).toEqual(['training', 'maintenance', 'retirement'])
    expect(fieldsToRepair('scenarios', screenDoc, conops)).toEqual([])
  })

  it('envoie le document et les champs demandés ; applique et marque les propositions', () => {
    const fields = fieldsToRepair('support', screenDoc, product.conops)
    const ctx = conopsDraftContext(product, [mission], fields)
    expect(ctx.fields.map((f) => f.key)).toEqual(['training', 'maintenance', 'retirement'])
    expect(ctx.document.find((s) => s.id === 'actors')?.text).toContain('Opérateur de prise d’appel')
    const refs = missingFields(screenDoc, product.conops).filter((f) => f.key === 'references')
    const { conops, applied } = applyDrafts(product.conops, [...fields, ...refs], [
      { key: 'training', text: ' Deux demi-journées par opérateur. ' },
      { key: 'maintenance', text: '  ' },
      { key: 'references', items: ['- RGPD (à vérifier)', ' '] },
      { key: 'problem', text: 'Non demandé' },
    ])
    expect(applied).toEqual(['training', 'references'])
    expect(conops.training).toBe('Deux demi-journées par opérateur.')
    expect(conops.references).toEqual(['RGPD (à vérifier)'])
    expect(conops.problem).toBe(product.conops.problem)
    expect(isAiPending(conops, 'training') && isAiPending(conops, 'references')).toBe(true)
    // Modifier un champ le fait sien ; « Valider » aussi.
    expect(isAiPending(withEdit(conops, { training: 'Une journée.' }), 'training')).toBe(false)
    expect(acceptAi(conops, ['references']).aiPending).toEqual(['field:training'])
    expect(sectionPending(conops, screenDoc.sections.find((s) => s.id === 'support')!.blocks)).toBe(1)
  })

  it('« prêt à valider » attend la relecture des propositions de l’IA', () => {
    const pending = { ...product, conops: { ...product.conops, aiPending: ['field:training'] } }
    const check = (p: typeof product) => conopsChecklist(p, [mission], buildConops(p, [mission])).find((c) => c.id === 'aiReviewed')?.ok
    expect(check(product)).toBe(true)
    expect(check(pending)).toBe(false)
  })
})
