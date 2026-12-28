import { describe, expect, it } from 'vitest'
import type { Product, Project, ProjectVariant } from '../../api/types'
import { emergencyMission, emergencyProduct, EXAMPLE_MISSION_NAME } from '../help/emergencyExample'
import { AI_SCENARIO, runAutopilot, type AutopilotApi, type StageResult } from './conopsAutopilot'
import { acceptProposals, rejectProposal, reviewCounts, reviewQueue } from './aiQueue'
import { AI_REVIEWER } from './conopsText'

// Lot G4 : « Tout préparer par l'IA » enchaîne Cible → scénarios → revue →
// champs → relecture (IA simulée), chaque étape seulement si elle a un sens.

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
const full = { id: 'm112', name: EXAMPLE_MISSION_NAME, createdAt: '', updatedAt: '', productId: 'p112', ...emergencyMission() } as Project
// Un produit « neuf » : la mission n'a que son Actuel, le CONOPS est vide.
const mission = { ...full, target: undefined } as Project
const product = { ...emergencyProduct(base, mission.id), conops: base.conops, versions: [] } as Product

const fakeApi = (calls: string[]): AutopilotApi => ({
  proposeTarget: async () => {
    calls.push('target')
    return {
      activities: [
        { name: 'Décrocher (file unique)', actor: 'Opérateur de prise d’appel', phase: 'Décroché', from: 'c-decrocher', version: 'V1' },
        { name: 'Qualifier avec le questionnaire commun', actor: 'Opérateur de prise d’appel', phase: 'Qualification', from: 'c-qualifier', version: 'V1' },
      ],
      interactions: [{ from: 'Décrocher (file unique)', to: 'Qualifier avec le questionnaire commun', information: 'Appel décroché' }],
    }
  },
  generateConopsScenarios: async () => {
    calls.push('scenarios')
    return [{ title: 'Un témoin signale un accident', kind: 'nominal', mission: EXAMPLE_MISSION_NAME, steps: [], needs: [] } as never]
  },
  reviewConops: async () => {
    calls.push('review')
    return [{ title: 'Aucun repli', challenge: 'La file unique peut saturer.', category: 'failure' }]
  },
  draftConopsFields: async (c) => {
    calls.push(c.fields[0]?.key.startsWith('scn:') ? 'details' : c.fields[0]?.key.startsWith('role:') ? 'roles' : 'fields')
    return c.fields.map((f) => (f.list ? { key: f.key, items: [`${f.key} proposé`] } : { key: f.key, text: `${f.key} proposé par l’IA.` }))
  },
  proofreadConops: async () => {
    calls.push('proofread')
    return [{ section: 'mission', category: 'vague', remark: 'Seuil manquant.' }]
  },
  generateKpiSuggestions: async () => {
    calls.push('kpis')
    return [{ name: 'Délai de décroché', unit: 's', baseline: '25' }]
  },
})

describe('runAutopilot', () => {
  it('enchaîne les cinq étapes, enregistre la Cible, marque tout « à relire »', async () => {
    const calls: string[] = []
    let current = product
    const saved: Record<string, ProjectVariant> = {}
    const progress: StageResult[][] = []
    const results = await runAutopilot({
      api: fakeApi(calls),
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [mission],
      saveTarget: async (id, t) => {
        saved[id] = t
      },
      saveRoles: async () => {},
      onProgress: (r) => progress.push(r),
    })
    // Lot H3 : la fiche du scénario proposé est complétée ; l'exemple 112 a
    // déjà ses rôles et ses mesures d'efficacité.
    expect(calls).toEqual(['target', 'scenarios', 'details', 'review', 'fields', 'proofread'])
    expect(results.map((r) => [r.stage, r.status])).toEqual([
      ['target', 'done'],
      ['scenarios', 'done'],
      ['details', 'done'],
      ['review', 'done'],
      ['roles', 'skipped'],
      ['kpis', 'skipped'],
      ['fields', 'done'],
      ['proofread', 'done'],
    ])
    expect(saved[mission.id].activities.map((a) => a.id)).toEqual(['c-decrocher', 'c-qualifier'])
    expect(current.versions.map((v) => v.name)).toEqual(['V1'])
    expect(current.conops.scenarios).toHaveLength(1)
    expect(current.conops.challenges).toHaveLength(1)
    expect(current.conops.problem).toBe('problem proposé par l’IA.')
    expect(current.conops.comments?.[0]).toMatchObject({ author: AI_REVIEWER, sectionId: 'mission' })
    expect(current.conops.aiPending).toEqual(expect.arrayContaining([`target:${mission.id}`, AI_SCENARIO(current.conops.scenarios[0].id), 'field:problem', 'field:training']))
    // L'avancement est rapporté étape par étape (« en cours » puis résultat).
    expect(progress[0]).toEqual([{ stage: 'target', status: 'running', detail: '' }])
  })

  it('saute ce qui n’a pas de sens et continue après une erreur', async () => {
    const calls: string[] = []
    let current = { ...product, conops: { ...product.conops, problem: 'Déjà posé.' } } as Product
    const api = { ...fakeApi(calls), generateConopsScenarios: async () => Promise.reject(new Error('IA indisponible')) }
    const results = await runAutopilot({
      api,
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [full],
      saveTarget: async () => {},
      saveRoles: async () => {},
      onProgress: () => {},
    })
    expect(results.map((r) => [r.stage, r.status])).toEqual([
      ['target', 'skipped'],
      ['scenarios', 'error'],
      ['details', 'skipped'],
      ['review', 'skipped'],
      ['roles', 'skipped'],
      ['kpis', 'skipped'],
      ['fields', 'done'],
      ['proofread', 'done'],
    ])
    expect(results[1].detail).toContain('IA indisponible')
    expect(current.conops.problem).toBe('Déjà posé.')
  })
})

describe('file « À valider »', () => {
  const withTarget = { ...mission, target: full.target } as Project
  const pending = {
    ...product,
    conops: {
      ...product.conops,
      training: 'Deux demi-journées.',
      references: ['RGPD (à vérifier)'],
      scenarios: [{ id: 's1', code: 'SCN-001', title: 'Nominal', steps: [], specificationIds: [] }],
      challenges: [{ id: 'c1', code: 'OBJ-001', title: 'Aucun repli' }],
      comments: [{ id: 'x', sectionId: 'mission', author: AI_REVIEWER, text: 'Seuil manquant.' }],
      aiPending: ['field:training', 'field:references', `target:${mission.id}`, 'scenario:s1', 'scenario:supprimé'],
    },
  } as unknown as Product

  it('liste chaque proposition encore à relire, avec où la voir', () => {
    const queue = reviewQueue(pending, [withTarget])
    expect(queue.map((q) => [q.kind, q.step])).toEqual([
      ['field', 'rediger'],
      ['field', 'rediger'],
      ['target', 'cartographier'],
      ['scenario', 'scenariser'],
    ])
    expect(queue[0]).toMatchObject({ title: 'Formation (§7)', preview: 'Deux demi-journées.' })
    expect(queue[2].title).toBe(`Cible de « ${EXAMPLE_MISSION_NAME} »`)
    expect(reviewCounts(pending)).toEqual({ objections: 1, remarks: 1 })
  })

  it('valider retire la marque ; rejeter vide le champ ou supprime le scénario', () => {
    const queue = reviewQueue(pending, [withTarget])
    expect(acceptProposals(pending.conops, queue.map((q) => q.key)).aiPending).toEqual(['scenario:supprimé'])
    const noTraining = rejectProposal(pending.conops, queue[0])
    expect([noTraining.training, noTraining.aiPending?.includes('field:training')]).toEqual(['', false])
    expect(rejectProposal(pending.conops, queue[1]).references).toEqual([])
    expect(rejectProposal(pending.conops, queue[3]).scenarios).toEqual([])
  })
})
