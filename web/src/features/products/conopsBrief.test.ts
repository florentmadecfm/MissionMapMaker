import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import {
  AI_HYPOTHESIS,
  applyBrief,
  attachPainPoints,
  BRIEF_READER,
  mapBriefMissions,
  mapsStageResult,
  missionMapText,
  placePainPoints,
  quoteFound,
  unplacedComments,
  withMappedMissions,
  type BriefMapsIo,
} from './conopsBrief'
import { buildConops } from './conopsDocument'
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
    expect(mapsStageResult({ created: [], enriched: [], failed: [], kept: [], unplaced: [] })).toEqual({ stage: 'maps', status: 'skipped', detail: 'le brief ne décrit aucune mission' })
    expect(mapsStageResult({ ...r, failed: [] }).detail).toBe('1 mission déjà cartographiée')
  })
})

// Lot H4 : ancré dans la source — le brief est gardé, chaque proposition
// tirée du brief garde la phrase qui la fonde (vérifiée), la carte se
// dessine d'après le brief, et un irritant non placé est signalé.
describe('ancré dans la source', () => {
  const brief = 'Compte rendu : aux heures de pointe, le client attend 12 minutes. Le gérant veut un QR code par table.'

  it('garde le brief comme source et la citation de chaque proposition', () => {
    const out = applyBrief(product, {
      problem: 'Le client attend 12 minutes aux heures de pointe.',
      hypotheses: [{ text: 'Les clients ont un téléphone.', evidence: 'Le gérant veut un QR code par table.' }],
      missions: [],
      evidence: [{ field: 'problem', quote: 'aux heures de pointe, le client attend 12 minutes' }],
    }, { kind: 'interview', text: brief, at: new Date('2026-12-28T10:00:00Z') })
    const c = out.conops
    expect(c.sources).toEqual([{ id: expect.any(String), kind: 'interview', title: 'Compte rendu d’entretien du 28/12/2026', text: brief, addedAt: '2026-12-28T10:00:00.000Z' }])
    const h = c.hypotheses.at(-1)!
    expect(c.aiEvidence).toEqual({ 'field:problem': 'aux heures de pointe, le client attend 12 minutes', [AI_HYPOTHESIS(h.id)]: 'Le gérant veut un QR code par table.' })
  })

  it('une citation se vérifie contre les sources, à la casse, aux espaces et aux guillemets près', () => {
    const sources = [{ id: 's', kind: 'brief' as const, text: brief }]
    expect(quoteFound(sources, '« AUX HEURES  de pointe, le client attend 12 minutes. »')).toBe(true)
    expect(quoteFound(sources, 'le gérant veut un QR code par table')).toBe(true)
    expect(quoteFound(sources, 'Le client attend longtemps.')).toBe(false)
    expect(quoteFound(undefined, 'x')).toBe(false)
    expect(quoteFound(sources, ' ')).toBe(false)
  })

  it('la file montre la citation, ou la signale quand elle est introuvable', () => {
    const out = applyBrief(product, {
      problem: 'Le client attend.',
      hypotheses: [{ text: 'Les clients ont un téléphone.', evidence: 'Tout le monde adore son téléphone.' }],
      missions: [],
      evidence: [{ field: 'problem', quote: 'le client attend 12 minutes' }],
    }, { kind: 'brief', text: brief })
    const queue = reviewQueue(out, [])
    expect(queue.find((i) => i.key === 'field:problem')!.evidence).toEqual({ quote: 'le client attend 12 minutes', found: true })
    expect(queue.find((i) => i.kind === 'hypothesis')!.evidence).toEqual({ quote: 'Tout le monde adore son téléphone.', found: false })
  })

  it('le brief figure parmi les documents de référence (annexe E)', () => {
    const out = applyBrief(product, { hypotheses: [], missions: [] }, { kind: 'brief', text: brief, at: new Date('2026-12-28T10:00:00Z') })
    const refs = buildConops(out, [], { document: true }).sections.find((s) => s.id === 'references')!
    expect(refs.blocks.map((b) => b.kind)).toEqual(['listField', 'lead', 'list'])
    expect((refs.blocks[2] as { items: string[] }).items[0]).toMatch(/^Brief du 28\/12\/2026 — 102 caractères, conservé dans l’outil : « Compte rendu : aux heures/)
  })

  it('la carte se dessine d’après le brief ; un irritant non placé devient un commentaire', async () => {
    expect(missionMapText('Servir', 'Le serveur note.', brief)).toBe(`Le serveur note.\n\n### Brief d’origine — pour le détail ; ne dessine que la mission « Servir »\n${brief}`)
    expect(missionMapText('Servir', 'Le serveur note.')).toBe('Le serveur note.')
    expect(missionMapText('Servir', 'x', 'y'.repeat(30000)).length).toBe(19000)

    const { project, unplaced } = placePainPoints(
      { id: 'm', name: 'Servir', actors: [], phases: [], interactions: [], activities: [{ id: 'a1', name: 'Noter la commande', painPoints: [] }] } as unknown as Project,
      [
        { activity: 'noter la commande', text: 'Commande mal relue' },
        { activity: 'attendre la carte', text: 'Attente de la carte' },
      ],
    )
    expect(project.activities[0].painPoints.map((p) => p.text)).toEqual(['Commande mal relue'])
    expect(unplaced).toEqual([{ activity: 'attendre la carte', text: 'Attente de la carte' }])

    const r = await mapBriefMissions(
      {
        generateMap: async (m) => ({ ...m, activities: [{ id: 'a1', name: 'Noter la commande', painPoints: [] }] }) as unknown as Project,
        createProject: async (name) => ({ id: name, name, actors: [], phases: [], activities: [], interactions: [] }) as unknown as Project,
        saveProject: async (p) => p,
        errorMessage: String,
      },
      [{ name: 'Servir', description: 'x', painPoints: [{ activity: 'attendre la carte', text: 'Attente de la carte' }] }],
      [],
      'p',
    )
    expect(r.unplaced).toEqual([{ mission: 'Servir', activity: 'attendre la carte', text: 'Attente de la carte' }])
    expect(mapsStageResult(r).detail).toBe('1 carte dessinée, 1 irritant à placer (commentaire, §2)')
    const [comment] = unplacedComments(r.unplaced, new Date('2026-12-28T10:00:00Z'))
    expect(comment).toEqual({
      id: expect.any(String),
      sectionId: 'current',
      author: BRIEF_READER,
      text: 'Irritant du brief non placé sur la carte de « Servir » : « Attente de la carte » (activité citée : « attendre la carte »). À placer sur l’activité concernée, ou à écarter.',
      createdAt: '2026-12-28T10:00:00.000Z',
    })
  })
})
