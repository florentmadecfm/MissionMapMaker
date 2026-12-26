import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { emergencyMission, emergencyProduct, EXAMPLE_MISSION_NAME } from '../help/emergencyExample'
import { buildConops } from './conops'
import { AI_REVIEWER, conopsPlainText, conopsProofreadContext, withAiRemarks } from './conopsText'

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
