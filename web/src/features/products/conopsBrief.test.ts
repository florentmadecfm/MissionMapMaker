import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { AI_HYPOTHESIS, applyBrief, attachPainPoints, mapBriefMissions, mapsStageResult, withMappedMissions, type BriefMapsIo } from './conopsBrief'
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

// Lot H1 : les cartes du brief, sans casse — la mission n'est créée qu'une
// fois sa carte dessinée ; une panne ne concerne qu'elle ; une mission
// existante est complétée, jamais dupliquée.
describe('mapBriefMissions', () => {
  const act = (id: string, name: string) => ({ id, name, actorId: 'a', phaseId: 'p', order: 0, painPoints: [] as { id: string; text: string }[] })
  const mission = (id: string, name: string, activities: ReturnType<typeof act>[] = []) =>
    ({ id, name, actors: [], phases: [], activities, interactions: [] }) as unknown as Project
  function io(failOn: string[] = []) {
    const calls: string[] = []
    let n = 0
    const fake: BriefMapsIo = {
      generateMap: async (m, text) => {
        calls.push(`carte ${m.name}`)
        if (failOn.some((f) => text.includes(f))) throw new Error('panne')
        if (text.includes('VIDE')) return m
        return { ...m, activities: [act(`x${++n}`, 'Noter la commande'), act(`y${n}`, 'Servir le plat')] } as unknown as Project
      },
      createProject: async (name) => {
        calls.push(`création ${name}`)
        return mission(`new-${name}`, name)
      },
      saveProject: async (p) => {
        calls.push(`enregistrement ${p.name}`)
        return p
      },
      errorMessage: (e) => `lisible : ${(e as Error).message}`,
    }
    return { fake, calls }
  }

  it('dessine la carte avant de créer la mission ; une panne n’arrête pas les suivantes et ne laisse rien derrière elle', async () => {
    const { fake, calls } = io(['PANNE'])
    const r = await mapBriefMissions(
      fake,
      [
        { name: 'Encaisser', description: 'PANNE addition' },
        { name: 'Servir', description: 'Le serveur note la commande.', painPoints: [{ activity: 'noter la commande', text: 'Commande mal relue' }] },
      ],
      [],
      'prod',
    )
    expect(calls).toEqual(['carte Encaisser', 'carte Servir', 'création Servir', 'enregistrement Servir'])
    expect(r.failed).toEqual([{ mission: { name: 'Encaisser', description: 'PANNE addition' }, error: 'lisible : panne' }])
    expect(r.created.map((p) => [p.name, p.productId, p.activities[0].painPoints.map((x) => x.text)])).toEqual([['Servir', 'prod', ['Commande mal relue']]])
    expect(mapsStageResult(r)).toEqual({ stage: 'maps', status: 'error', detail: '1 carte dessinée ; pas de carte pour « Encaisser » : lisible : panne' })
  })

  it('une mission déjà là est complétée, jamais dupliquée (nom sans casse) ; un nom répété dans le brief ne compte qu’une fois', async () => {
    const { fake, calls } = io()
    const drawn = mission('m1', 'Servir un client', [act('a1', 'Noter la commande')])
    const empty = mission('m2', 'Encaisser')
    const r = await mapBriefMissions(
      fake,
      [
        { name: 'servir un client', description: 'x', painPoints: [{ activity: 'noter la commande', text: 'Commande mal relue' }] },
        { name: 'ENCAISSER', description: 'Le client paie.' },
        { name: 'Encaisser', description: 'doublon' },
      ],
      [drawn, empty],
      'prod',
    )
    // Carte existante : pas de nouvelle carte, l'irritant y est placé.
    expect(calls).toEqual(['enregistrement Servir un client', 'carte Encaisser', 'enregistrement Encaisser'])
    expect(r.created).toEqual([])
    expect(r.enriched.map((p) => [p.id, p.activities.length, p.productId])).toEqual([
      ['m1', 1, undefined],
      ['m2', 2, 'prod'],
    ])
    expect(mapsStageResult(r).detail).toBe('2 missions existantes complétées')
    expect(withMappedMissions([drawn, empty, mission('m3', 'Autre')], { ...r, created: [mission('m4', 'Nouvelle')] }).map((m) => [m.id, m.activities.length])).toEqual([
      ['m1', 1],
      ['m2', 2],
      ['m3', 0],
      ['m4', 0],
    ])
  })

  it('carte vide : la mission n’est pas créée ; mission déjà cartographiée sans irritant nouveau : laissée telle quelle', async () => {
    const { fake, calls } = io()
    const r = await mapBriefMissions(fake, [{ name: 'Vide', description: 'VIDE' }, { name: 'Servir', description: 'x' }], [mission('m1', 'Servir', [act('a1', 'Noter')])], 'prod')
    expect(calls).toEqual(['carte Vide'])
    expect(r.failed[0].error).toBe('lisible : la carte proposée par l’IA ne contient aucune activité')
    expect(r.kept).toEqual(['Servir'])
    expect(mapsStageResult({ created: [], enriched: [], failed: [], kept: [] })).toEqual({ stage: 'maps', status: 'skipped', detail: 'le brief ne décrit aucune mission' })
    expect(mapsStageResult({ ...r, failed: [] }).detail).toBe('1 mission déjà cartographiée')
  })
})
