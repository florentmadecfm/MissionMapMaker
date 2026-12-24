import { describe, expect, it, vi } from 'vitest'
import type {
  Activity,
  ActivityRef,
  DraftTestScenario,
  DraftUserStory,
  GherkinUserStory,
  Project,
  Specification,
  TestScenario,
  SpecRef,
  UserStoryRef,
  UserStorySpecRef,
} from '../../api/types'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import {
  applyProductChanges,
  describePipelineResult,
  generateTestsFor,
  newTraceLinks,
  type ProductCollections,
  runSpecPipeline,
  type SpecPipelineGenerators,
  toggledTraceLink,
  untracedTargetRows,
  withoutTraceLink,
  withTraceLinks,
} from './specPipeline'

function activity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 'act1',
    name: 'Commander',
    actorId: 'a1',
    phaseId: 'p1',
    order: 0,
    column: 0,
    subRow: 0,
    offsetX: 0,
    offsetY: 0,
    description: '',
    userStories: [],
    traceLinks: [],
    painPoints: [],
    kpiLinks: [],
    ...overrides,
  }
}

function row(name: string, id: string): ActivityRow {
  return { missionId: 'm1', missionName: 'Mission', actorName: 'Client', activity: activity({ id, name }) }
}

function spec(overrides: Partial<Specification> = {}): Specification {
  return { id: 'spec1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Texte', status: 'draft', priority: 'must', ...overrides }
}

function storyDraft(specificationCode: string): DraftUserStory {
  return {
    specificationCode,
    title: `US de ${specificationCode}`,
    asA: 'client',
    iWant: 'commander',
    soThat: 'gagner du temps',
    scenarios: [{ title: 'Nominal', edgeCase: false, given: ['contexte'], when: ['action'], then: ['résultat'] }],
    acceptanceCriteria: ['critère'],
  }
}

const rateLimited = () => Promise.reject(new Error('limite de débit atteinte'))
const notConfigured = () => Promise.reject(new Error('clé API non configurée'))

// Générateurs factices : une SSS par activité, une User Story par SSS, un
// test de SSS + un test par User Story reçue.
function fakeGenerators(overrides: Partial<SpecPipelineGenerators> = {}): SpecPipelineGenerators {
  return {
    generateSpecifications: vi.fn(async (activities: ActivityRef[]) =>
      activities.map((a) => ({ activityName: a.name, actorName: a.actorName, text: `Le système doit permettre : ${a.name}` })),
    ),
    generateUserStories: vi.fn(async (specs: UserStorySpecRef[]) => specs.map((s) => storyDraft(s.code))),
    generateTestScenarios: vi.fn(async (specs: SpecRef[], stories: UserStoryRef[]) => [
      ...specs.map(
        (s): DraftTestScenario => ({ specificationCode: s.code, title: `Test ${s.code}`, steps: [], acceptanceCriteria: ['ok'] }),
      ),
      ...stories.map(
        (us): DraftTestScenario => ({
          specificationCode: us.specificationCode,
          userStoryCode: us.code,
          title: `Test ${us.code}`,
          steps: [],
          acceptanceCriteria: ['ok'],
        }),
      ),
    ]),
    ...overrides,
  }
}

const emptyProduct: ProductCollections = { specifications: [], userStories: [], testScenarios: [] }

describe('runSpecPipeline', () => {
  it('enchaîne SSS → User Stories → tests, par lots, avec progression', async () => {
    const generators = fakeGenerators()
    const rows = ['A', 'B', 'C', 'D'].map((n, i) => row(n, `act${i}`))
    const progress: string[] = []
    const result = await runSpecPipeline({ product: emptyProduct, rows, generators, onProgress: (m) => progress.push(m) })

    expect(result.addedSpecCount).toBe(4)
    expect(result.addedStoryCount).toBe(4)
    // 4 tests de SSS + 4 tests de User Story.
    expect(result.addedTestCount).toBe(8)
    expect(result.testScenarios.filter((t) => t.userStoryId)).toHaveLength(4)
    expect(result.userStories.map((us) => us.code)).toEqual(['US-001', 'US-002', 'US-003', 'US-004'])
    // Lots de 3 SSS pour les User Stories, de 2 SSS pour les tests.
    expect(generators.generateUserStories).toHaveBeenCalledTimes(2)
    expect(generators.generateTestScenarios).toHaveBeenCalledTimes(2)
    // Le Gherkin de chaque User Story est transmis au LLM pour ses tests.
    const storyRefs = vi.mocked(generators.generateTestScenarios).mock.calls[0][1]
    expect(storyRefs[0].gherkin).toContain('Fonctionnalité: US-001')
    // Les activités traçant la SSS servent au rôle "En tant que…".
    expect(vi.mocked(generators.generateUserStories).mock.calls[0][0][0].activities).toEqual([{ name: 'A', actorName: 'Client' }])
    expect(progress.some((m) => m.includes('lot 2/2'))).toBe(true)
    expect(result.activityRows.every((r) => r.activity.traceLinks.length === 1)).toBe(true)
  })

  it('garde ce qui a été généré quand la limite de débit interrompt la chaîne', async () => {
    const generators = fakeGenerators({ generateTestScenarios: vi.fn(rateLimited) })
    const result = await runSpecPipeline({ product: emptyProduct, rows: [row('A', 'act1')], generators })
    expect(result.addedSpecCount).toBe(1)
    expect(result.addedStoryCount).toBe(1)
    expect(result.addedTestCount).toBe(0)
    expect(result.stoppedBy).toBe('rate-limited')
    expect(describePipelineResult(result)).toContain('limite de débit')
  })

  it('arrête les lots suivants sans clé API, mais continue après un échec isolé', async () => {
    const stories = vi.fn().mockRejectedValueOnce(new Error('réponse invalide')).mockImplementation(async (specs) => specs.map((s: { code: string }) => storyDraft(s.code)))
    const rows = ['A', 'B', 'C', 'D'].map((n, i) => row(n, `act${i}`))
    const result = await runSpecPipeline({ product: emptyProduct, rows, generators: fakeGenerators({ generateUserStories: stories }) })
    // Premier lot (3 SSS) en échec, second (1 SSS) réussi.
    expect(result.addedStoryCount).toBe(1)
    expect(result.warnings[0]).toContain('réponse invalide')
    expect(result.stoppedBy).toBeNull()

    const stopped = await runSpecPipeline({
      product: emptyProduct,
      rows,
      generators: fakeGenerators({ generateUserStories: vi.fn(notConfigured) }),
    })
    expect(stopped.stoppedBy).toBe('not-configured')
    expect(stopped.addedSpecCount).toBe(4)
  })

  it("lève si l'étape SSS elle-même échoue (rien n'a été produit)", async () => {
    await expect(
      runSpecPipeline({ product: emptyProduct, rows: [row('A', 'act1')], generators: fakeGenerators({ generateSpecifications: vi.fn(notConfigured) }) }),
    ).rejects.toThrow('clé API non configurée')
  })

  it('repasse en brouillon les User Stories et tests d’une SSS révisée, sans en régénérer', async () => {
    const existing = spec({ status: 'approved' })
    const us: GherkinUserStory = {
      id: 'us1', code: 'US-001', specificationId: 'spec1', title: 'T', asA: '', iWant: '', soThat: '', scenarios: [], acceptanceCriteria: [], status: 'approved',
    }
    const test: TestScenario = { id: 't1', code: 'TC-001', title: 'T', specificationId: 'spec1', steps: [], acceptanceCriteria: [], status: 'approved' }
    const generators = fakeGenerators({
      generateSpecifications: vi.fn(async () => [{ activityName: 'A', actorName: 'Client', text: 'Texte révisé', revisesCode: 'SSS-001' }]),
    })
    const result = await runSpecPipeline({
      product: { specifications: [existing], userStories: [us], testScenarios: [test] },
      rows: [row('A', 'act1')],
      generators,
    })
    expect(result.revisedSpecCount).toBe(1)
    expect(result.userStories[0].status).toBe('draft')
    expect(result.testScenarios[0].status).toBe('draft')
    expect(generators.generateUserStories).not.toHaveBeenCalled()
    expect(generators.generateTestScenarios).not.toHaveBeenCalled()
  })
})

describe('scénarios du CONOPS en contexte des SSS', () => {
  it('chaque activité reçoit les étapes des scénarios qui la parcourent', async () => {
    const generators = fakeGenerators()
    await runSpecPipeline({
      product: emptyProduct,
      rows: [row('A', 'act1')],
      generators,
      scenarios: [
        {
          id: 's',
          code: 'SCN-002',
          title: 'Paiement refusé',
          kind: 'exception',
          steps: [
            { id: '1', activityId: 'act1', actor: 'Caisse', action: 'Refuse le paiement', decision: 'system' },
            { id: '2', activityId: 'autre', actor: 'Client', action: 'Paie en espèces' },
            // Sans acteur ni action saisis : ceux de l'activité.
            { id: '3', activityId: 'act1' },
          ],
          specificationIds: [],
        },
      ],
    })
    expect(vi.mocked(generators.generateSpecifications).mock.calls[0][0]).toEqual([
      {
        name: 'A',
        actorName: 'Client',
        scenarios: ['SCN-002 (Exception) « Paiement refusé » — Caisse : Refuse le paiement (le système décide)', 'SCN-002 (Exception) « Paiement refusé » — Client : A'],
      },
    ])
  })
})

describe('generateTestsFor', () => {
  it('ne garde pas de nouveau test de SSS pour une SSS qui en a déjà, mais couvre ses User Stories', async () => {
    const us: GherkinUserStory = {
      id: 'us1', code: 'US-001', specificationId: 'spec1', title: 'T', asA: '', iWant: '', soThat: '', scenarios: [], acceptanceCriteria: [], status: 'draft',
    }
    const test: TestScenario = { id: 't1', code: 'TC-001', title: 'Existant', specificationId: 'spec1', steps: [], acceptanceCriteria: [], status: 'draft' }
    const result = await generateTestsFor({
      specifications: [spec()],
      userStories: [us],
      testScenarios: [test],
      specIds: ['spec1'],
      storyIds: new Set(['us1']),
      generators: fakeGenerators(),
    })
    expect(result.addedTestCount).toBe(1)
    expect(result.testScenarios[1]).toMatchObject({ userStoryId: 'us1', code: 'TC-002' })
  })
})

describe('applyProductChanges', () => {
  it('ajoute et remplace sans effacer les modifications faites pendant la génération', () => {
    const baseline = { specifications: [spec()], userStories: [], testScenarios: [] }
    const computed = {
      specifications: [spec({ text: 'révisé' }), spec({ id: 'spec2', code: 'SSS-002' })],
      userStories: [],
      testScenarios: [],
    }
    // Pendant la génération, l'utilisateur a ajouté une SSS "SSS-002" à la main.
    const latest = {
      name: 'Produit',
      specifications: [spec(), spec({ id: 'manual', code: 'SSS-002' })],
      userStories: [],
      testScenarios: [],
    }
    const next = applyProductChanges(latest, baseline, computed)
    expect(next.name).toBe('Produit')
    expect(next.specifications.map((s) => s.id)).toEqual(['spec1', 'manual', 'spec2'])
    expect(next.specifications[0].text).toBe('révisé')
    // Code déjà pris entre-temps : renuméroté plutôt que dupliqué.
    expect(next.specifications[2].code).toBe('SSS-003')
  })

  it('ne ressuscite pas une SSS supprimée entre-temps et retire les références pendantes', () => {
    const us: GherkinUserStory = {
      id: 'us1', code: 'US-001', specificationId: 'spec1', title: 'T', asA: '', iWant: '', soThat: '', scenarios: [], acceptanceCriteria: [], status: 'draft',
    }
    const test: TestScenario = { id: 't1', code: 'TC-001', title: 'T', specificationId: 'spec2', userStoryId: 'us1', steps: [], acceptanceCriteria: [], status: 'draft' }
    const baseline = { specifications: [spec(), spec({ id: 'spec2', code: 'SSS-002' })], userStories: [], testScenarios: [] }
    const computed = { specifications: baseline.specifications, userStories: [us], testScenarios: [test] }
    const latest: ProductCollections = { specifications: [spec({ id: 'spec2', code: 'SSS-002' })], userStories: [], testScenarios: [] }
    const next = applyProductChanges(latest, baseline, computed)
    expect(next.specifications.map((s) => s.id)).toEqual(['spec2'])
    expect(next.userStories).toEqual([])
    expect(next.testScenarios[0].userStoryId).toBeUndefined()
  })
})

describe('traçabilité', () => {
  const project = (activities: Activity[], target = true): Project =>
    ({
      id: 'm1',
      name: 'Mission',
      createdAt: '',
      updatedAt: '',
      actors: [{ id: 'a1', name: 'Client' }],
      phases: [],
      activities: [],
      interactions: [],
      target: target ? { label: 'Cible', actors: [{ id: 'a1', name: 'Client' }], phases: [], activities, interactions: [] } : undefined,
    }) as unknown as Project

  it('untracedTargetRows : activités Cible sans spécification seulement', () => {
    const rows = untracedTargetRows(project([activity({ id: 'x' }), activity({ id: 'y', traceLinks: ['spec1'] })]))
    expect(rows.map((r) => r.activity.id)).toEqual(['x'])
    expect(rows[0].actorName).toBe('Client')
    expect(untracedTargetRows(project([activity()], false))).toEqual([])
  })

  it('untracedTargetRows : une activité « Hors produit » n’attend aucune SSS (vue CONOPS)', () => {
    const rows = untracedTargetRows(
      project([
        activity({ id: 'hors', productVersionId: 'out-of-product' }),
        activity({ id: 'v1', productVersionId: 'ver_1' }),
        activity({ id: 'non-precisee' }),
      ]),
    )
    expect(rows.map((r) => r.activity.id)).toEqual(['v1', 'non-precisee'])
  })

  it('newTraceLinks + withTraceLinks : union avec la version la plus récente, liens valides seulement', () => {
    const before = [row('A', 'act1')]
    const after = [{ ...before[0], activity: { ...before[0].activity, traceLinks: ['spec1', 'gone'] } }]
    const links = newTraceLinks(before, after).get('m1')!
    // Entre-temps, l'utilisateur a coché un autre lien sur cette activité.
    const latest = project([activity({ id: 'act1', traceLinks: ['manual'] })])
    const updated = withTraceLinks(latest, links, new Set(['spec1', 'manual']))
    expect(updated.target!.activities[0].traceLinks).toEqual(['manual', 'spec1'])
    expect(withTraceLinks(updated, links, new Set(['spec1']))).toBe(updated)
  })

  it('toggledTraceLink / withoutTraceLink : appliqués à la version la plus récente, même projet si rien ne change', () => {
    const p = project([activity({ id: 'act1', traceLinks: ['s1'] }), activity({ id: 'act2', traceLinks: ['s1', 's2'] })])
    const toggled = toggledTraceLink(p, 'act1', 's2')
    expect(toggled.target!.activities[0].traceLinks).toEqual(['s1', 's2'])
    expect(toggledTraceLink(toggled, 'act1', 's2').target!.activities[0].traceLinks).toEqual(['s1'])
    expect(toggledTraceLink(p, 'supprimée', 's2')).toBe(p)
    const cleaned = withoutTraceLink(p, 's1')
    expect(cleaned.target!.activities.map((a) => a.traceLinks)).toEqual([[], ['s2']])
    expect(withoutTraceLink(cleaned, 's1')).toBe(cleaned)
  })
})
