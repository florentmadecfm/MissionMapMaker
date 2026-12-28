import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { AI_HYPOTHESIS, applyBrief, attachPainPoints } from './conopsBrief'
import { rejectProposal, reviewQueue } from './aiQueue'

// Lot G3 : du brief au CONOPS — le cadrage tiré du brief ne remplace rien
// de ce qui est saisi, tout arrive « à relire » ; les irritants du brief
// se rattachent aux activités de la carte générée.

const product = {
  id: 'p',
  name: 'Centre 112',
  differentiators: [],
  pillars: [],
  kpis: [],
  specifications: [],
  testScenarios: [],
  userStories: [],
  versions: [],
  conops: {
    assumptions: [],
    hypotheses: [{ id: 'h0', code: 'HYP-001', text: 'Les opérateurs acceptent un questionnaire commun.' }],
    challenges: [],
    risks: [],
    decisions: [],
    scenarios: [],
    snapshots: [],
    exclusions: 'Déjà saisi.',
  },
} as unknown as Product

describe('applyBrief', () => {
  const brief = {
    problem: 'L’appelant se répète à chaque transfert.',
    exclusions: 'La régulation médicale.',
    changeReasons: '  ',
    hypotheses: [
      { text: 'Les opérateurs acceptent un questionnaire commun.' },
      { text: 'La localisation est disponible pour 9 appels sur 10.', risk: 'La V2 n’apporte rien.', verification: 'Mesure sur un mois.' },
    ],
    missions: [],
  }

  it('remplit le cadrage vide, garde ce qui est saisi, ajoute les hypothèses nouvelles — tout « à relire »', () => {
    const next = applyBrief(product, brief)
    expect(next.conops.problem).toBe('L’appelant se répète à chaque transfert.')
    expect(next.conops.exclusions).toBe('Déjà saisi.')
    expect(next.conops.changeReasons).toBeUndefined()
    expect(next.conops.hypotheses.map((h) => [h.code, h.text])).toEqual([
      ['HYP-001', 'Les opérateurs acceptent un questionnaire commun.'],
      ['HYP-002', 'La localisation est disponible pour 9 appels sur 10.'],
    ])
    const added = next.conops.hypotheses[1]
    expect(added).toMatchObject({ risk: 'La V2 n’apporte rien.', verification: 'Mesure sur un mois.', status: 'to_check' })
    expect(next.conops.aiPending).toEqual(['field:problem', AI_HYPOTHESIS(added.id)])
  })

  it('l’hypothèse proposée passe par la file « À valider » ; la rejeter la supprime', () => {
    const next = applyBrief(product, brief)
    const item = reviewQueue(next, []).find((q) => q.kind === 'hypothesis')!
    expect(item).toMatchObject({ title: 'HYP-002 — hypothèse', step: 'cadrer' })
    expect(rejectProposal(next.conops, item).hypotheses.map((h) => h.code)).toEqual(['HYP-001'])
  })
})

describe('attachPainPoints', () => {
  const activity = (id: string, name: string) => ({ id, name, painPoints: [] as { id: string; text: string }[] })
  const mission = { activities: [activity('a1', 'Décrocher'), activity('a2', 'Transférer au service compétent'), activity('a3', 'Demander l’adresse oralement')] } as unknown as Project

  it('rattache par nom, puis par mot en commun ; ignore un irritant sans activité reconnue', () => {
    const next = attachPainPoints(mission, [
      { activity: 'décrocher', text: 'Attente de 25 s aux heures de pointe' },
      { activity: 'transfert de l’appel', text: '3 appels sur 10 transférés plus d’une fois' },
      { activity: 'adresse', text: 'Adresse imprécise' },
      { activity: 'facturation', text: 'Sans rapport' },
      { activity: 'Décrocher', text: 'Attente de 25 s aux heures de pointe' },
    ])
    expect(next.activities.map((a) => a.painPoints.map((p) => p.text))).toEqual([
      ['Attente de 25 s aux heures de pointe'],
      ['3 appels sur 10 transférés plus d’une fois'],
      ['Adresse imprécise'],
    ])
    expect(mission.activities[0].painPoints).toEqual([])
  })
})
