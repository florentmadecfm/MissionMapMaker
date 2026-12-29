import { describe, expect, it } from 'vitest'
import type { ConopsDraftContext, ConopsReviewContext, DraftConopsChallenge, Product, ProductVisionContext, Project, TargetProposalContext } from '../../api/types'
import { ApiError, normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { runAutopilot, targetLauncher, type AutopilotApi, type StageResult } from './conopsAutopilot'
import { challengesFromDrafts, conopsReviewContext } from './conopsChallenges'
import { kpiContext, roleContext } from './conopsEssentials'
import { mapBriefMissions } from './conopsBrief'
import { createLimiter } from './pool'
import { formatDuration } from './AiAssistantBar'

// Lot J1 de l'audit « mutualiser les appels à l'IA » : aller plus vite sans
// changer ce que l'IA reçoit. La revue, les rôles et les mesures
// d'efficacité partent ensemble ; chacun reçoit exactement ce qu'il
// recevait quand ils se suivaient. La Cible d'une mission part dès que sa
// carte est prête. Un fournisseur qui limite le débit fait repasser la
// préparation en série.
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const full = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project
// Un CONOPS dont les scénarios sont écrits, sans revue, rôles ni mesures.
const mission = { ...full, actors: full.actors.map((a) => ({ ...a, about: '', description: '' })), target: { ...full.target!, actors: full.target!.actors.map((a) => ({ ...a, about: '', description: '' })) } } as Project
const product = { ...normalizeProduct(emergencyProduct(base, 'm1')), kpis: [] } as Product
const withoutChallenges = { ...product, conops: { ...product.conops, challenges: [] } } as Product
const REVIEW: DraftConopsChallenge[] = [{ title: 'Réseau en panne', challenge: 'Sans réseau ?', category: 'failure' }]

describe('revue, rôles et mesures d’efficacité en même temps', () => {
  const run = async (api: Partial<AutopilotApi>) => {
    let current = withoutChallenges
    const progress: StageResult[][] = []
    const results = await runAutopilot({
      api: api as AutopilotApi,
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [mission],
      saveTarget: async () => {},
      saveRoles: async () => {},
      onProgress: (r) => progress.push(r),
      only: ['review', 'roles', 'kpis'],
    })
    return { results, progress, current: () => current }
  }

  it('partent ensemble, chacun avec ce qu’il recevait quand ils se suivaient', async () => {
    let running = 0
    let peak = 0
    const sent: { review?: ConopsReviewContext; roles?: ConopsDraftContext; kpis?: ProductVisionContext } = {}
    const slow = async <T,>(value: T) => {
      running++
      peak = Math.max(peak, running)
      await tick(10)
      running--
      return value
    }
    const { results } = await run({
      reviewConops: (c) => ((sent.review = c), slow(REVIEW)),
      draftConopsFields: (c) => ((sent.roles = c), slow(c.fields.map((f) => ({ key: f.key, text: 'Rôle décrit.' })))),
      generateKpiSuggestions: (c) => ((sent.kpis = c), slow([{ name: 'Délai de décroché', baseline: '25' }])),
    })
    expect(peak).toBe(3)
    expect(results.map((r) => [r.stage, r.status])).toEqual([
      ['review', 'done'],
      ['roles', 'done'],
      ['kpis', 'done'],
    ])
    // L'ancien ordre : la revue d'abord, puis rôles et mesures sur le
    // produit qui porte ses objections (encore « à trancher »).
    const afterReview = { ...withoutChallenges, conops: { ...withoutChallenges.conops, challenges: challengesFromDrafts(REVIEW, []) } }
    expect(sent.review).toEqual(conopsReviewContext(withoutChallenges, [mission]))
    expect(sent.roles).toEqual(roleContext(afterReview, [mission]))
    expect(sent.kpis).toEqual(kpiContext(afterReview, [mission]))
  })

  it('débit limité (429) : la demande refusée repart seule, après les autres', async () => {
    const calls: string[] = []
    let refused = false
    const { results, current } = await run({
      reviewConops: async () => (calls.push('review'), await tick(10), REVIEW),
      draftConopsFields: async (c) => (calls.push('roles'), await tick(10), c.fields.map((f) => ({ key: f.key, text: 'Rôle décrit.' }))),
      generateKpiSuggestions: async () => {
        calls.push('kpis')
        if (!refused) {
          refused = true
          throw new ApiError(429, 'rate limited')
        }
        return [{ name: 'Délai de décroché', baseline: '25' }]
      },
    })
    expect(calls.slice(0, 3).sort()).toEqual(['kpis', 'review', 'roles'])
    expect(calls[3]).toBe('kpis')
    expect(results.find((r) => r.stage === 'kpis')).toMatchObject({ status: 'done', detail: '1 mesure proposée' })
    expect(current().kpis.map((k) => k.name)).toEqual(['Délai de décroché'])
  })
})

describe('la Cible part dès que sa carte est prête', () => {
  it('sans attendre les autres cartes, jamais redemandée, plafond commun respecté', async () => {
    const events: string[] = []
    let running = 0
    let peak = 0
    const busy = async <T,>(label: string, ms: number, value: () => T) => {
      running++
      peak = Math.max(peak, running)
      events.push(`début ${label}`)
      await tick(ms)
      running--
      events.push(`fin ${label}`)
      return value()
    }
    let current = { ...product, versions: [] } as Product
    const asked: string[] = []
    const api = {
      proposeTarget: (c: TargetProposalContext) => {
        asked.push(c.mission.name)
        return busy(`Cible ${c.mission.name}`, 5, () => ({ activities: [{ name: `Nouvelle (${c.mission.name})`, actor: c.mission.activities[0].actor, phase: c.mission.activities[0].phase }], interactions: [] }))
      },
    } as unknown as AutopilotApi
    const io = { api, getProduct: () => current, setProduct: (p: Product) => (current = p), saveTarget: async () => {} }
    const limit = createLimiter(3)
    const targets = targetLauncher(io, limit)
    const maps = await mapBriefMissions(
      {
        // « Rapide » est cartographiée vite, « Lente » prend son temps.
        generateMap: (m) =>
          limit(() =>
            busy(`carte ${m.name}`, m.name === 'Lente' ? 40 : 5, () => ({ ...m, actors: full.actors, phases: full.phases, activities: full.activities, interactions: [] }) as unknown as Project),
          ),
        createProject: async (name) => ({ id: name, name, actors: [], phases: [], activities: [], interactions: [] }) as unknown as Project,
        saveProject: async (p) => p,
        errorMessage: String,
        onMapped: targets.start,
      },
      [
        { name: 'Rapide', description: 'r' },
        { name: 'Lente', description: 'l' },
      ],
      [],
      'p',
    )
    // La Cible de « Rapide » est finie avant la carte de « Lente ».
    expect(events.indexOf('fin Cible Rapide')).toBeLessThan(events.indexOf('fin carte Lente'))
    const results = await runAutopilot({ ...io, missions: maps.created, saveRoles: async () => {}, onProgress: () => {}, only: ['target'], targetsInFlight: targets.inFlight })
    expect(results).toMatchObject([{ stage: 'target', status: 'done', detail: '2 Cibles proposées' }])
    expect(asked.sort()).toEqual(['Lente', 'Rapide'])
    expect(peak).toBeLessThanOrEqual(3)
  })
})

describe('J5 — durée de chaque étape', () => {
  it('s’affiche lisiblement : dixièmes sous 10 s, secondes, puis minutes', () => {
    expect([600, 9_940, 24_400, 65_000].map(formatDuration)).toEqual(['0,6 s', '9,9 s', '24 s', '1 min 05 s'])
  })
})
