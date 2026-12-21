import { describe, expect, it } from 'vitest'
import type { Activity, Actor, ConopsScenario, Product, Project } from '../../api/types'
import { computeScenarioOverlay, missionScenarios, scenarioCardData } from './scenarioOverlay'

const actor = (id: string, name: string, extra: Partial<Actor> = {}) => ({ id, name, color: '#000', goals: [], painPoints: [], ...extra }) as unknown as Actor
const activity = (id: string, name: string, actorId: string) => ({ id, name, actorId, phaseId: 'p1', order: 0, traceLinks: [], painPoints: [], kpiLinks: [] }) as unknown as Activity
const target = {
  label: 'Cible',
  actors: [actor('a1', 'Client'), actor('a2', 'Caisse', { kind: 'system' })],
  phases: [{ id: 'p1', name: 'Commande', order: 0 }],
  activities: [activity('t1', 'Scanner', 'a1'), activity('t2', 'Encaisser', 'a2'), activity('t3', 'Partir', 'a1')],
  interactions: [{ id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' }],
}
const mission = { id: 'm1', name: 'Service', actors: [], phases: [], activities: [], interactions: [], target } as unknown as Project
// Projet de travail sur la Cible (ce que le diagramme affiche).
const working = { ...mission, ...target } as unknown as Project

const scenario: ConopsScenario = {
  id: 's1',
  code: 'SCN-001',
  title: 'Nominal',
  kind: 'nominal',
  missionId: 'm1',
  steps: [
    { id: '1', activityId: 't1' },
    { id: '2', activityId: 't2' },
    { id: '3', activityId: 't3', decision: 'shared' },
    { id: '4', actor: 'Client', action: 'Appelle le serveur' },
    { id: '5', activityId: 'disparue' },
  ],
  specificationIds: [],
}

describe('scénario affiché sur le diagramme', () => {
  it('numérote les activités, suit les échanges, signale les enchaînements sans échange et les étapes hors carte', () => {
    const o = computeScenarioOverlay(scenario, mission, working)
    expect([...o.stepsByActivity]).toEqual([
      ['t1', [1]],
      ['t2', [2]],
      ['t3', [3]],
    ])
    expect([...o.decisionByActivity]).toEqual([
      ['t1', 'human'],
      ['t2', 'system'],
      ['t3', 'shared'],
    ])
    expect([...o.pathEdgeIds]).toEqual(['i1'])
    expect(o.virtualLinks).toEqual([{ id: 'scenario-link-2', source: 't2', target: 't3', fromStep: 2 }])
    expect(o.offMap.map((st) => [st.number, st.actor, st.action])).toEqual([
      [4, 'Client', 'Appelle le serveur'],
      [5, '?', '…'],
    ])
    expect(o.steps[1]).toMatchObject({ actor: 'Caisse', action: 'Encaisser', decision: 'system' })
  })

  it('état des cartes : étape courante, parcourue, hors scénario', () => {
    const o = computeScenarioOverlay(scenario, mission, working)
    expect(scenarioCardData(o, 't2', 1)).toEqual({ steps: [2], decision: 'system', state: 'current' })
    expect(scenarioCardData(o, 't1', 1).state).toBe('in')
    expect(scenarioCardData(o, 'autre', 1)).toEqual({ steps: [], decision: undefined, state: 'out' })
  })

  it('ne propose que les scénarios de la mission', () => {
    const product = { conops: { scenarios: [scenario, { ...scenario, id: 's2', missionId: 'm2' }] } } as unknown as Product
    expect(missionScenarios(product, 'm1').map((sc) => sc.id)).toEqual(['s1'])
    expect(missionScenarios(undefined, 'm1')).toEqual([])
  })
})
