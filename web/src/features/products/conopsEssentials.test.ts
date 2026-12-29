import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import {
  applyScenarioDetails,
  fillHole,
  holeSpots,
  kpiContext,
  roleContext,
  rolesFromDrafts,
  scenarioDetailContext,
  setRole,
  withKpiSuggestions,
  withoutRole,
  withRoles,
} from './conopsEssentials'
import { AI_KPI, AI_ROLE } from './conopsShared'
import { pendingProposals } from './conopsTarget'
import { correctProposal, correctionValues, rejectKpi, reviewQueue } from './aiQueue'
import { runAutopilot, type AutopilotApi } from './conopsAutopilot'

// Lot H3 de l'audit « mission CONOPS » : l'IA prépare aussi les trois
// essentiels qui restaient vides — fiches de scénario, rôles, mesures
// d'efficacité — et tout se corrige sur place, dans la file.
const base = { id: 'p', name: 'Commande à table', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const example = normalizeProduct(emergencyProduct(base, 'm1'))
const mission = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project

const bare = (m: Project): Project => ({
  ...m,
  actors: m.actors.map((a) => ({ ...a, about: '', description: '' })),
  ...(m.target ? { target: { ...m.target, actors: m.target.actors.map((a) => ({ ...a, about: '', description: '' })) } } : {}),
})

describe('fiches de scénario', () => {
  const sc = example.conops.scenarios[0]
  const thin = { ...example, conops: { ...example.conops, scenarios: [{ ...sc, trigger: '', outcome: 'Déjà écrit.', successCriterion: '', decisionPoint: undefined }] } }

  it('ne demande que ce qui manque aux scénarios retenus', () => {
    const ctx = scenarioDetailContext(thin, [mission])!
    expect(ctx.fields.map((f) => f.key)).toEqual([`scn:${sc.id}:trigger`, `scn:${sc.id}:decisionWho`, `scn:${sc.id}:decisionWhat`, `scn:${sc.id}:decisionWhen`, `scn:${sc.id}:decisionInfo`, `scn:${sc.id}:success`])
    expect(ctx.fields[0].label).toBe(`${sc.code} « ${sc.title} » — déclencheur`)
    expect(ctx.document.length).toBeGreaterThan(5)
    expect(scenarioDetailContext(example, [mission])).toBeNull()
  })

  it('remplit seulement les vides, et le scénario passe « à relire »', () => {
    const { conops, completed } = applyScenarioDetails(thin.conops, [
      { key: `scn:${sc.id}:trigger`, text: 'Un appel arrive.' },
      { key: `scn:${sc.id}:outcome`, text: 'Ne remplace pas.' },
      { key: `scn:${sc.id}:decisionWho`, text: 'Opérateur' },
      { key: `scn:${sc.id}:success`, text: 'Décroché en moins de [à chiffrer] s.' },
      { key: 'scn:inconnu:trigger', text: 'ignoré' },
      { key: `scn:${sc.id}:trigger`, text: ' ' },
    ])
    const done = conops.scenarios[0]
    expect([done.trigger, done.outcome, done.decisionPoint?.who, done.successCriterion]).toEqual(['Un appel arrive.', 'Déjà écrit.', 'Opérateur', 'Décroché en moins de [à chiffrer] s.'])
    expect(completed).toEqual([sc.id])
    expect(conops.aiPending).toContain(`scenario:${sc.id}`)
  })
})

describe('rôles des acteurs', () => {
  const bareMission = bare(mission)

  it('demande le rôle des acteurs qui n’en ont pas, l’écrit sur leurs missions, sans écraser une fiche', () => {
    const ctx = roleContext(example, [bareMission])!
    const names = ctx.fields.map((f) => f.key)
    expect(names.length).toBeGreaterThan(1)
    expect(names[0]).toBe(AI_ROLE(bareMission.actors[0].name))
    expect(roleContext(example, [mission])).toBeNull()

    const roles = rolesFromDrafts([{ key: names[0], text: ' Décroche et qualifie. ' }, { key: 'field:problem', text: 'ignoré' }, { key: names[1], text: '' }])
    expect(roles).toEqual([{ key: names[0], text: 'Décroche et qualifie.' }])
    const written = withRoles(bareMission, roles)
    expect(written.actors[0].description).toBe('Décroche et qualifie.')
    expect(withRoles(written, roles)).toBe(written)
    expect(withRoles(mission, roles)).toBe(mission)

    // Corriger puis rejeter.
    const corrected = setRole(written, names[0], 'Décroche, localise, qualifie.')
    expect(corrected.actors[0].description).toBe('Décroche, localise, qualifie.')
    expect(withoutRole(corrected, names[0], 'Décroche, localise, qualifie.').actors[0].description).toBe('')
    expect(withoutRole(corrected, names[0], 'autre texte')).toBe(corrected)
  })

  it('le rôle proposé passe par la file, se corrige, et cesse de compter une fois effacé', () => {
    const key = AI_ROLE(bareMission.actors[0].name)
    const written = withRoles(bareMission, [{ key, text: 'Décroche.' }])
    const product = { ...example, conops: { ...example.conops, aiPending: [key] } }
    const [item] = reviewQueue(product, [written])
    expect([item.kind, item.title, item.preview, item.group]).toEqual(['role', `Rôle de « ${bareMission.actors[0].name} »`, 'Décroche.', 'Rôles des acteurs'])
    expect(correctionValues(product, [written], item)).toEqual({ text: 'Décroche.' })
    expect(pendingProposals(product.conops, [written])).toEqual([key])
    expect(pendingProposals(product.conops, [withoutRole(written, key, 'Décroche.')])).toEqual([])
  })
})

describe('mesures d’efficacité', () => {
  it('le contexte porte le cadrage du CONOPS', () => {
    const ctx = kpiContext({ ...example, conops: { ...example.conops, problem: 'Le décroché prend 25 s.' } }, [mission])
    expect(ctx.conops?.problem).toBe('Le décroché prend 25 s.')
    expect(ctx.conops?.missions).toEqual(['Traiter un appel'])
    expect(ctx.conops?.successCriteria?.length).toBeGreaterThan(0)
  })

  it('ajoute les mesures proposées, « [à chiffrer] » quand une valeur manque, sans doublon ; à relire', () => {
    const empty = { ...example, kpis: [] }
    const { product, added } = withKpiSuggestions(empty, [
      { name: 'Délai de décroché', unit: 's', baseline: '25' },
      { name: 'délai de décroché', unit: 's' },
      { name: ' ' },
    ])
    expect(added.map((k) => [k.name, k.baseline, k.target])).toEqual([['Délai de décroché', '25', '[à chiffrer]']])
    expect(product.conops.aiPending).toEqual([AI_KPI(added[0].id)])
    expect(withKpiSuggestions(product, [{ name: 'Délai de décroché' }]).added).toEqual([])

    const [item] = reviewQueue(product, [mission])
    expect([item.kind, item.title, item.preview, item.group]).toEqual(['kpi', 'Délai de décroché — mesure d’efficacité', 'départ : 25 s — cible : [à chiffrer]', 'Mesures d’efficacité'])
    // Chiffrer sur place la fait sienne ; rejeter la retire.
    const fixed = correctProposal(product, item, { baseline: '25', target: '10' })
    expect([fixed.kpis[0].target, fixed.conops.aiPending]).toEqual(['10', []])
    expect(rejectKpi(product, item).kpis).toEqual([])
    expect(pendingProposals(product.conops, [mission], [])).toEqual([])
  })
})

describe('corriger sur place', () => {
  it('un champ, une liste, un scénario : corrigé, il n’est plus « à relire »', () => {
    const sc = example.conops.scenarios[0]
    const product = { ...example, conops: { ...example.conops, aiPending: ['field:problem', 'field:references', `scenario:${sc.id}`] } }
    const queue = reviewQueue(product, [mission])
    const field = queue.find((i) => i.key === 'field:problem')!
    const list = queue.find((i) => i.key === 'field:references')!
    const scenario = queue.find((i) => i.key === `scenario:${sc.id}`)!
    expect(correctProposal(product, field, { text: ' Nouveau problème. ' }).conops.problem).toBe('Nouveau problème.')
    expect(correctProposal(product, list, { text: 'Réf. A\n\n Réf. B ' }).conops.references).toEqual(['Réf. A', 'Réf. B'])
    const edited = correctProposal(product, scenario, { trigger: 'Appel', who: 'Opérateur', outcome: 'Moyens engagés', successCriterion: '< 2 min' }).conops
    expect([edited.scenarios[0].trigger, edited.scenarios[0].decisionPoint?.who, edited.aiPending]).toEqual(['Appel', 'Opérateur', ['field:problem', 'field:references']])
  })
})

describe('préparation : les nouvelles étapes', () => {
  it('rôles et mesures d’efficacité préparés quand ils manquent', async () => {
    const calls: string[] = []
    const savedRoles: string[] = []
    let current = { ...example, kpis: [] } as Product
    const api = {
      proposeTarget: async () => ({ activities: [], interactions: [] }),
      generateConopsScenarios: async () => [],
      reviewConops: async () => [],
      draftConopsFields: async (c) => {
        calls.push(c.fields[0].key.split(':')[0])
        return c.fields.map((f) => ({ key: f.key, text: `${f.label} proposé.` }))
      },
      proofreadConops: async () => [],
      generateKpiSuggestions: async (c) => {
        calls.push(`kpi ${c.conops?.missions?.join(',')}`)
        return [{ name: 'Délai de décroché', baseline: '25' }]
      },
    } as AutopilotApi
    const results = await runAutopilot({
      api,
      getProduct: () => current,
      setProduct: (p) => (current = p),
      missions: [bare(mission)],
      saveTarget: async () => {},
      saveRoles: async (roles) => {
        savedRoles.push(...roles.map((r) => r.key))
      },
      onProgress: () => {},
      only: ['roles', 'kpis'],
    })
    expect(results.map((r) => [r.stage, r.status, r.detail])).toEqual([
      ['roles', 'done', `${savedRoles.length} rôles proposés`],
      ['kpis', 'done', '1 mesure proposée'],
    ])
    expect(calls).toEqual(['role', 'kpi Traiter un appel'])
    expect(current.kpis.map((k) => [k.name, k.target])).toEqual([['Délai de décroché', '[à chiffrer]']])
    expect(current.conops.aiPending).toEqual(expect.arrayContaining([...savedRoles, AI_KPI(current.kpis[0].id)]))
  })
})

describe('trous à combler', () => {
  it('liste chaque trou là où il est, et le comble sur place', () => {
    const sc = example.conops.scenarios[0]
    const h = example.conops.hypotheses[0]
    const product = {
      ...example,
      conops: {
        ...example.conops,
        problem: 'Le décroché prend [à chiffrer] secondes.',
        references: ['Arrêté 2025 (à vérifier)', 'Guide interne'],
        scenarios: [{ ...sc, successCriterion: 'Engagé en moins de [à chiffrer] min.', decisionPoint: { who: '[à préciser]' } }, ...example.conops.scenarios.slice(1)],
        hypotheses: [{ ...h, risk: 'Perte de [à chiffrer] appels.' }, ...example.conops.hypotheses.slice(1)],
      },
    }
    // Le rôle se lit sur la Cible de la mission (comme le §3).
    const holed = bare(mission)
    holed.target!.actors[0] = { ...holed.target!.actors[0], description: 'Décroche en [à chiffrer] s.' }
    const spots = holeSpots(product, [holed])
    expect(spots.map((s) => s.where.kind)).toEqual(['field', 'listItem', 'scenario', 'scenario', 'hypothesis', 'role'])
    expect(spots[2].label).toBe(`${sc.code} « ${sc.title} » — qui décide`)
    let fixed = product as Product
    for (const spot of spots.filter((s) => s.where.kind !== 'role')) fixed = fillHole(fixed, spot, spot.text.replace(/\[à (chiffrer|préciser)\]|\(à vérifier\)/, '3'))
    expect([fixed.conops.problem, fixed.conops.references, fixed.conops.scenarios[0].decisionPoint?.who, fixed.conops.scenarios[0].successCriterion, fixed.conops.hypotheses[0].risk]).toEqual([
      'Le décroché prend 3 secondes.',
      ['Arrêté 2025 3', 'Guide interne'],
      '3',
      'Engagé en moins de 3 min.',
      'Perte de 3 appels.',
    ])
    expect(holeSpots(fixed, [mission])).toEqual([])
  })

  it('la file signale le trou d’une proposition, y compris dans la fiche d’un scénario', () => {
    const sc = example.conops.scenarios[0]
    const product = { ...example, conops: { ...example.conops, scenarios: [{ ...sc, successCriterion: 'Moins de [à chiffrer] min.' }], aiPending: [`scenario:${sc.id}`] } }
    const [item] = reviewQueue(product, [mission])
    expect(item.holes).toBe(1)
    expect(item.preview).toContain('Critère de succès : Moins de [à chiffrer] min.')
  })
})
