import { describe, expect, it } from 'vitest'
import type { ConopsDraftContext, Product, Project, TargetProposalContext } from '../../api/types'
import { normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { runPool } from './pool'
import { runAutopilot, type AutopilotApi, type StageResult } from './conopsAutopilot'
import { mapBriefMissions } from './conopsBrief'

// Lot H5 : la préparation va plus vite — cartes et Cibles en parallèle,
// quelques-unes à la fois ; rôles et mesures d'efficacité en même temps.
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

describe('runPool', () => {
  it('garde l’ordre des éléments et ne dépasse jamais la limite', async () => {
    let running = 0
    let peak = 0
    const out = await runPool([30, 10, 20, 5, 15], 3, async (ms, i) => {
      running++
      peak = Math.max(peak, running)
      await tick(ms)
      running--
      return `${i}:${ms}`
    })
    expect(out).toEqual(['0:30', '1:10', '2:20', '3:5', '4:15'])
    expect(peak).toBe(3)
    expect(await runPool([], 3, async () => 1)).toEqual([])
  })
})

const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const example = normalizeProduct(emergencyProduct(base, 'm1'))
const mission = (id: string, name: string) => ({ id, name, productId: 'p', ...emergencyMission(), target: undefined }) as unknown as Project

describe('préparation en parallèle', () => {
  it('cartes du brief : plusieurs à la fois, résultats dans l’ordre du brief', async () => {
    let running = 0
    let peak = 0
    const progress: string[] = []
    const r = await mapBriefMissions(
      {
        generateMap: async (m) => {
          running++
          peak = Math.max(peak, running)
          await tick(m.name === 'A' ? 20 : 5)
          running--
          return { ...m, activities: [{ id: `x-${m.name}`, name: 'Faire', actorId: 'a', phaseId: 'p', order: 0, painPoints: [] }] } as unknown as Project
        },
        createProject: async (name) => ({ id: name, name, actors: [], phases: [], activities: [], interactions: [] }) as unknown as Project,
        saveProject: async (p) => p,
        errorMessage: String,
        onProgress: (done, total) => progress.push(`${done}/${total}`),
      },
      ['A', 'B', 'C', 'D'].map((name) => ({ name, description: name })),
      [],
      'p',
    )
    expect(r.created.map((p) => p.name)).toEqual(['A', 'B', 'C', 'D'])
    expect(peak).toBe(3)
    expect(progress).toEqual(['1/4', '2/4', '3/4', '4/4'])
  })

  it('Cibles en parallèle : une seule version créée pour deux réponses, une panne n’arrête pas les autres', async () => {
    let running = 0
    let peak = 0
    let current = { ...example, versions: [] } as Product
    const saved: string[] = []
    const progress: StageResult[][] = []
    const api = {
      proposeTarget: async (c: TargetProposalContext) => {
        running++
        peak = Math.max(peak, running)
        await tick(c.mission.name === 'Deux' ? 15 : 5)
        running--
        if (c.mission.name === 'Trois') throw new Error('panne')
        return { activities: [{ name: `Nouvelle (${c.mission.name})`, actor: c.mission.activities[0].actor, phase: c.mission.activities[0].phase, version: 'V1' }], interactions: [] }
      },
    } as unknown as AutopilotApi
    const results = await runAutopilot({
      api,
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [mission('m1', 'Un'), mission('m2', 'Deux'), mission('m3', 'Trois')],
      saveTarget: async (id) => {
        saved.push(id)
      },
      saveRoles: async () => {},
      onProgress: (r) => progress.push(r),
      only: ['target'],
    })
    expect(peak).toBe(3)
    expect(saved.sort()).toEqual(['m1', 'm2'])
    expect(current.versions.map((v) => v.name)).toEqual(['V1'])
    expect(results).toMatchObject([{ stage: 'target', status: 'error', detail: '2 Cibles proposées ; pas de Cible pour « Trois » : panne' }])
    // Lot J5 : chaque étape terminée porte sa durée.
    expect(results[0].durationMs).toBeGreaterThanOrEqual(0)
    expect(progress.map((p) => p[0].detail)).toEqual(['', '1/3', '2/3', '3/3', results[0].detail])
  })

  it('rôles et mesures d’efficacité partent en même temps', async () => {
    let running = 0
    let peak = 0
    const slow = async <T,>(value: T) => {
      running++
      peak = Math.max(peak, running)
      await tick(10)
      running--
      return value
    }
    const bare = { ...mission('m1', 'Un'), actors: emergencyMission().actors.map((a) => ({ ...a, about: '', description: '' })) } as Project
    let current = { ...example, kpis: [] } as Product
    await runAutopilot({
      api: {
        draftConopsFields: (c: ConopsDraftContext) => slow(c.fields.map((f) => ({ key: f.key, text: 'Rôle.' }))),
        generateKpiSuggestions: () => slow([{ name: 'Délai' }]),
      } as unknown as AutopilotApi,
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [bare],
      saveTarget: async () => {},
      saveRoles: async () => {},
      onProgress: () => {},
      only: ['roles', 'kpis'],
    })
    expect(peak).toBe(2)
    expect(current.kpis.map((k) => k.name)).toEqual(['Délai'])
    expect((current.conops.aiPending ?? []).filter((k) => k.startsWith('role:')).length).toBeGreaterThan(0)
  })
})
