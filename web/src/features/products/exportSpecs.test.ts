import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import type { Activity, GherkinUserStory, Specification, TestScenario } from '../../api/types'
import { buildSpecsWorkbook } from './exportSpecs'

const spec: Specification = { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Commander depuis la table.', status: 'approved', priority: 'must' }
const story: GherkinUserStory = {
  id: 'u1',
  code: 'US-001',
  specificationId: 's1',
  title: 'Commander',
  asA: 'client',
  iWant: 'commander depuis ma table',
  soThat: 'être servi en moins de 10 minutes',
  scenarios: [
    { title: 'Nominal', edgeCase: false, given: ['une table identifiée'], when: ['le client valide'], then: ['la commande part'] },
    { title: 'Rupture', edgeCase: true, given: ['un plat épuisé'], when: ['le client le choisit'], then: ['il est refusé'] },
  ],
  acceptanceCriteria: ['Service en moins de 10 minutes'],
  status: 'draft',
}
const test: TestScenario = {
  id: 't1', code: 'TC-001', title: 'Rejouer US-001', specificationId: 's1', userStoryId: 'u1',
  steps: [{ action: 'Valider', expectedResult: 'Ticket en cuisine' }], acceptanceCriteria: ['Ticket < 5 s'], status: 'draft',
}
const activity = { id: 'a1', name: 'Commander', traceLinks: ['s1'] } as unknown as Activity

describe('buildSpecsWorkbook', () => {
  it('exporte SSS, User Stories Gherkin et tests, reliés entre eux et à leurs missions', () => {
    const wb = buildSpecsWorkbook(ExcelJS, {
      title: 'Produit',
      scope: 'Produit « Restaurant » — cumul des missions',
      specifications: [spec],
      userStories: [story],
      testScenarios: [test],
      rowsBySpec: new Map([['s1', [{ missionId: 'm1', missionName: 'Service en salle', actorName: 'Client', activity }]]]),
    })
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Synthèse', 'SSS', 'User Stories Gherkin', 'Tests V&V'])

    const sss = wb.getWorksheet('SSS')!
    expect(sss.getRow(2).getCell(1).value).toBe('SSS-001')
    expect(sss.getRow(2).getCell(8).value).toBe('Service en salle')
    expect(sss.getRow(2).getCell(9).value).toBe('Commander — Client (Service en salle)')
    expect(sss.getRow(2).getCell(10).value).toBe('')
    expect(sss.getRow(2).getCell(11).value).toBe('US-001')

    const us = wb.getWorksheet('User Stories Gherkin')!
    const gherkin = String(us.getRow(2).getCell(8).value)
    expect(gherkin.startsWith('Fonctionnalité: US-001 — Commander')).toBe(true)
    expect(gherkin).not.toContain('# language')
    expect(gherkin).toContain('@cas-limite')
    expect(us.getRow(2).getCell(6).value).toBe('être servi en moins de 10 minutes')
    expect(us.getRow(2).getCell(11).value).toBe('TC-001')

    const tests = wb.getWorksheet('Tests V&V')!
    expect(tests.getRow(2).getCell(4).value).toBe('US-001')
    expect(tests.getRow(2).getCell(6).value).toBe('1. Valider → Ticket en cuisine')
    expect(tests.getRow(2).getCell(7).value).toBe('Ticket < 5 s')
  })

  it('étiquette de version sur chaque activité tracée, et colonne Versions dans l’ordre de livraison', () => {
    const act = (id: string, name: string, productVersionId?: string) =>
      ({ id, name, traceLinks: ['s1'], ...(productVersionId ? { productVersionId } : {}) }) as unknown as Activity
    const row = (a: Activity) => ({ missionId: 'm1', missionName: 'Salle', actorName: 'Client', activity: a })
    const wb = buildSpecsWorkbook(ExcelJS, {
      title: 'Produit',
      scope: 'Produit',
      specifications: [spec],
      userStories: [],
      testScenarios: [],
      rowsBySpec: new Map([
        ['s1', [row(act('a2', 'Payer', 'ver_2')), row(act('a1', 'Commander', 'ver_1')), row(act('a3', 'Accueillir', 'out-of-product')), row(act('a4', 'Noter'))]],
      ]),
      versions: [
        { id: 'ver_1', name: 'V1' },
        { id: 'ver_2', name: 'V2' },
      ],
    })
    const sss = wb.getWorksheet('SSS')!
    expect(sss.getRow(2).getCell(9).value).toBe(
      'Payer — Client (Salle) [V2]\nCommander — Client (Salle) [V1]\nAccueillir — Client (Salle) [Hors produit]\nNoter — Client (Salle)',
    )
    expect(sss.getRow(2).getCell(10).value).toBe('V1\nV2\nHors produit')
  })
})
