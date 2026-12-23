import { describe, expect, it, vi } from 'vitest'
import type { Activity, DraftUserStory, Product, Project, Specification } from '../../api/types'
import { executeSpecJob, rebaseOnGeneration, type SpecJobDeps } from './specGeneration'
import type { SpecPipelineGenerators } from './specPipeline'

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    name: 'Produit',
    createdAt: '',
    updatedAt: '',
    differentiators: [],
    pillars: [],
    kpis: [],
    specifications: [],
    userStories: [],
    testScenarios: [],
    pendingImpactReviewMissionIds: [],
    pendingScopeReviewMissionIds: [],
    versions: [],
    conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
    ...overrides,
  }
}

const activity = (id: string, name: string, traceLinks: string[] = []) =>
  ({ id, name, actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks, painPoints: [], kpiLinks: [] }) as Activity

function mission(id: string, activities: Activity[]): Project {
  return {
    id,
    name: `Mission ${id}`,
    createdAt: '',
    updatedAt: '',
    productId: 'p1',
    actors: [],
    phases: [],
    activities: [],
    interactions: [],
    target: { label: 'Cible', actors: [{ id: 'a1', name: 'Client' }], phases: [], activities, interactions: [] },
  } as unknown as Project
}

const storyDraft = (code: string): DraftUserStory => ({
  specificationCode: code,
  title: `US ${code}`,
  asA: 'client',
  iWant: 'commander',
  soThat: 'être servi en moins de 10 minutes',
  scenarios: [{ title: 'Nominal', edgeCase: false, given: ['a'], when: ['b'], then: ['c'] }],
  acceptanceCriteria: ['servi en moins de 10 minutes'],
})

const generators: SpecPipelineGenerators = {
  generateSpecifications: async (acts) => acts.map((a) => ({ activityName: a.name, actorName: a.actorName, text: `SSS ${a.name}` })),
  generateUserStories: async (specs) => specs.map((s) => storyDraft(s.code)),
  generateTestScenarios: async (specs) => specs.map((s) => ({ specificationCode: s.code, title: `Test ${s.code}`, steps: [], acceptanceCriteria: ['ok'] })),
}

// Serveur simulé : le produit "enregistré" évolue pendant la génération.
function fakeServer(initial: Product, missions: Project[]) {
  let stored = initial
  const savedProjects: Project[] = []
  let getCount = 0
  const deps: SpecJobDeps = {
    getProduct: vi.fn(async () => {
      getCount++
      // Entre la lecture de départ et la relecture finale, quelqu'un a
      // ajouté une SSS à la main et analysé une autre mission.
      if (getCount === 2) {
        stored = {
          ...stored,
          specifications: [...stored.specifications, { id: 'manual', code: 'SPEC-001', type: 'StakeholderNeed', text: 'à la main', status: 'draft', priority: 'must' }],
        }
      }
      return stored
    }),
    saveProduct: vi.fn(async (p: Product) => (stored = p)),
    getProject: vi.fn(async (id: string) => missions.find((m) => m.id === id)!),
    saveProject: vi.fn(async (p: Project) => {
      savedProjects.push(p)
      return p
    }),
    applyLinksToOpenMission: vi.fn(() => false),
    generators,
    onProgress: vi.fn(),
  }
  return { deps, savedProjects, stored: () => stored }
}

describe('executeSpecJob', () => {
  it('mission : génère, fusionne dans le produit relu, enregistre les liens et retire la mission des analyses en attente', async () => {
    const m = mission('m1', [activity('x1', 'Commander'), activity('x2', 'Payer', ['déjà'])])
    const server = fakeServer(product({ pendingImpactReviewMissionIds: ['m1', 'm2'] }), [m])
    const outcome = await executeSpecJob({ kind: 'mission', productId: 'p1', mission: m }, server.deps)

    expect(outcome.kind).toBe('done')
    const saved = server.stored()
    // La SSS ajoutée à la main pendant la génération est conservée.
    expect(saved.specifications.map((s: Specification) => s.text)).toEqual(['à la main', 'SSS Commander'])
    expect(saved.userStories).toHaveLength(1)
    expect(saved.testScenarios.length).toBeGreaterThan(0)
    expect(saved.pendingImpactReviewMissionIds).toEqual(['m2'])
    // Mission non ouverte : relue puis enregistrée avec son nouveau lien.
    expect(server.savedProjects[0].target!.activities[0].traceLinks).toEqual([saved.specifications[1].id])
    expect(outcome.before && outcome.after).toBeTruthy()
  })

  it('mission ouverte : liens confiés au shell, pas d’enregistrement direct', async () => {
    const m = mission('m1', [activity('x1', 'Commander')])
    const server = fakeServer(product(), [m])
    server.deps.applyLinksToOpenMission = vi.fn(() => true)
    await executeSpecJob({ kind: 'mission', productId: 'p1', mission: m }, server.deps)
    expect(server.deps.applyLinksToOpenMission).toHaveBeenCalled()
    expect(server.savedProjects).toEqual([])
  })

  it('rien à générer : simple information, aucun enregistrement', async () => {
    const m = mission('m1', [activity('x1', 'Commander', ['s1'])])
    const server = fakeServer(product(), [m])
    const outcome = await executeSpecJob({ kind: 'mission', productId: 'p1', mission: m }, server.deps)
    expect(outcome.kind).toBe('info')
    expect(server.deps.saveProduct).not.toHaveBeenCalled()
  })

  it('sans clé API : erreur explicite, rien d’enregistré', async () => {
    const m = mission('m1', [activity('x1', 'Commander')])
    const server = fakeServer(product(), [m])
    server.deps.generators = { ...generators, generateSpecifications: () => Promise.reject(new Error('clé API non configurée')) }
    const outcome = await executeSpecJob({ kind: 'mission', productId: 'p1', mission: m }, server.deps)
    expect(outcome.kind).toBe('error')
    expect(outcome.summary).toContain("aucune clé API n'est configurée")
    expect(server.deps.saveProduct).not.toHaveBeenCalled()
  })

  it('stories : User Stories et tests des SSS demandées, ajoutés au produit', async () => {
    const spec: Specification = { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'x', status: 'draft', priority: 'must' }
    const server = fakeServer(product({ specifications: [spec] }), [])
    const outcome = await executeSpecJob({ kind: 'stories', productId: 'p1', specIds: ['s1'], activitiesBySpec: new Map() }, server.deps)
    expect(outcome.kind).toBe('done')
    expect(server.stored().userStories.map((us) => us.code)).toEqual(['US-001'])
  })
})

describe('rebaseOnGeneration', () => {
  it('ajoute au brouillon ce que la génération a enregistré, sans perdre ses propres modifications', () => {
    const spec: Specification = { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'avant', status: 'draft', priority: 'must' }
    const before = product({ specifications: [spec], pendingImpactReviewMissionIds: ['m1'] })
    const after = product({
      specifications: [spec, { ...spec, id: 's2', code: 'SSS-002', text: 'générée' }],
      pendingImpactReviewMissionIds: [],
    })
    // Brouillon : texte de s1 modifié, vision modifiée, pas encore enregistrés.
    const draft = product({ visionStatement: 'nouvelle vision', specifications: [{ ...spec, text: 'modifiée' }], pendingImpactReviewMissionIds: ['m1'] })
    const rebased = rebaseOnGeneration(draft, before, after)
    expect(rebased.visionStatement).toBe('nouvelle vision')
    expect(rebased.specifications.map((s) => s.text)).toEqual(['modifiée', 'générée'])
    expect(rebased.pendingImpactReviewMissionIds).toEqual([])
  })
})
