import { describe, expect, it } from 'vitest'
import type { DraftTestScenario, DraftUserStory, GherkinUserStory, Specification, TestScenario } from '../../api/types'
import { mergeTestScenarioDrafts } from './mergeTestScenarioDrafts'
import { mergeUserStoryDrafts } from './mergeUserStoryDrafts'

function spec(overrides: Partial<Specification> = {}): Specification {
  return {
    id: 'spec1',
    code: 'SSS-001',
    type: 'StakeholderNeed',
    text: 'Le système doit permettre au client de commander depuis la table.',
    status: 'draft',
    priority: 'must',
    ...overrides,
  }
}

function draftStory(overrides: Partial<DraftUserStory> = {}): DraftUserStory {
  return {
    specificationCode: 'SSS-001',
    title: 'Commander depuis la table',
    asA: 'En tant que client',
    iWant: 'commander depuis ma table',
    soThat: 'ne pas attendre',
    scenarios: [
      { title: 'Nominal', edgeCase: false, given: ['Étant donné une table identifiée'], when: ['le client valide'], then: ['la commande part'] },
      { title: 'Rupture', edgeCase: true, given: ['un plat en rupture'], when: ['il l’ajoute'], then: ['il est refusé'] },
      { title: 'Vide', edgeCase: true, given: [' '], when: [], then: [] },
    ],
    acceptanceCriteria: ['La commande apparaît en cuisine', ' '],
    ...overrides,
  }
}

function story(overrides: Partial<GherkinUserStory> = {}): GherkinUserStory {
  return {
    id: 'us1',
    code: 'US-001',
    specificationId: 'spec1',
    title: 'Commander depuis la table',
    asA: 'client',
    iWant: 'commander',
    soThat: 'gagner du temps',
    scenarios: [],
    acceptanceCriteria: [],
    status: 'draft',
    ...overrides,
  }
}

describe('mergeUserStoryDrafts', () => {
  it('crée une User Story reliée à sa SSS, nettoyée des mots-clés Gherkin et des scénarios vides', () => {
    const result = mergeUserStoryDrafts([spec()], [], [draftStory()])
    expect(result.addedCount).toBe(1)
    const us = result.userStories[0]
    expect(us).toMatchObject({ code: 'US-001', specificationId: 'spec1', asA: 'client', status: 'draft' })
    expect(us.scenarios.map((s) => s.title)).toEqual(['Nominal', 'Rupture'])
    expect(us.scenarios[0].given).toEqual(['une table identifiée'])
    expect(us.acceptanceCriteria).toEqual(['La commande apparaît en cuisine'])
    expect(result.addedIds).toEqual([us.id])
  })

  it('ignore une SSS inconnue et un doublon (même SSS, même titre)', () => {
    const result = mergeUserStoryDrafts(
      [spec()],
      [story({ code: 'US-007' })],
      [draftStory(), draftStory({ specificationCode: 'SSS-999', title: 'Autre' }), draftStory({ title: 'Payer' })],
    )
    expect(result.unmatchedSpecifications).toEqual(['SSS-999'])
    expect(result.addedCount).toBe(1)
    // Numérotation à la suite du plus grand code existant.
    expect(result.userStories[1].code).toBe('US-008')
  })
})

describe('mergeTestScenarioDrafts — User Stories et critères d’acceptation', () => {
  const specs = [spec(), spec({ id: 'spec2', code: 'SSS-002' })]
  const stories = [story(), story({ id: 'us2', code: 'US-002', specificationId: 'spec2' })]
  const draft = (overrides: Partial<DraftTestScenario> = {}): DraftTestScenario => ({
    specificationCode: 'SSS-001',
    title: 'Commande depuis la table',
    steps: [{ action: 'Valider', expectedResult: 'Commande envoyée' }],
    acceptanceCriteria: ['Le ticket cuisine est imprimé', ''],
    ...overrides,
  })

  it('relie un test à sa User Story ; la SSS de la User Story fait foi', () => {
    const result = mergeTestScenarioDrafts(specs, [], [draft({ specificationCode: 'SSS-001', userStoryCode: 'US-002' })], stories)
    expect(result.testScenarios[0]).toMatchObject({ specificationId: 'spec2', userStoryId: 'us2' })
    expect(result.testScenarios[0].acceptanceCriteria).toEqual(['Le ticket cuisine est imprimé'])
  })

  it('garde au niveau SSS un test dont la User Story est inconnue, en le signalant', () => {
    const result = mergeTestScenarioDrafts(specs, [], [draft({ userStoryCode: 'US-404' })], stories)
    expect(result.addedCount).toBe(1)
    expect(result.testScenarios[0].userStoryId).toBeUndefined()
    expect(result.unmatchedUserStories).toEqual(['US-404'])
  })

  it('distingue un test de SSS d’un test de User Story de même titre, et numérote après le plus grand code', () => {
    const existing: TestScenario[] = [
      { id: 't9', code: 'TC-009', title: 'Commande depuis la table', specificationId: 'spec1', steps: [], acceptanceCriteria: [], status: 'draft' },
    ]
    const result = mergeTestScenarioDrafts(specs, existing, [draft(), draft({ userStoryCode: 'US-001' })], stories)
    // Le premier est un doublon du test de SSS existant, le second cible la
    // User Story : ce n'est pas le même test.
    expect(result.addedCount).toBe(1)
    expect(result.testScenarios[1]).toMatchObject({ code: 'TC-010', userStoryId: 'us1' })
  })
})
