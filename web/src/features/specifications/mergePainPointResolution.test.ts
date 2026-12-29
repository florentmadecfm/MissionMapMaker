import { describe, expect, it } from 'vitest'
import type { Activity, PainPointChangeType, PainPointResolution, Project, Specification, TestScenario } from '../../api/types'
import { applyPainPointResolution } from './mergePainPointResolution'

// Passe « code mort et tests » : la résolution d'un point de friction
// (SSS + test créés, changement de la Cible) n'avait aucun test unitaire.
const activity = (id: string, name: string, phaseId = 'ph1', order = 0, extra: Partial<Activity> = {}): Activity => ({
  id,
  name,
  actorId: 'a1',
  phaseId,
  order,
  column: order,
  subRow: 0,
  offsetX: 0,
  offsetY: 0,
  description: '',
  userStories: [],
  traceLinks: [],
  painPoints: [],
  kpiLinks: [],
  ...extra,
})

const project = (): Project =>
  ({
    id: 'm',
    name: 'Servir',
    actors: [
      { id: 'a1', name: 'Client' },
      { id: 'a2', name: 'Serveur' },
    ],
    phases: [
      { id: 'ph1', name: 'Commande', order: 0 },
      { id: 'ph2', name: 'Service', order: 1 },
    ],
    activities: [
      activity('x1', 'Appeler le serveur', 'ph1', 0, { painPoints: [{ id: 'pp1', text: 'Attente' }], description: 'À voix haute' }),
      activity('x2', 'Noter la commande', 'ph1', 1, { actorId: 'a2', description: 'Sur un carnet', traceLinks: ['spec_old'] }),
      activity('x3', 'Servir le plat', 'ph2', 0, { actorId: 'a2' }),
    ],
    interactions: [
      { id: 'i1', fromActivityId: 'x1', toActivityId: 'x2', information: 'Commande orale' },
      { id: 'i2', fromActivityId: 'x2', toActivityId: 'x3', information: 'Ticket' },
    ],
  }) as unknown as Project

const resolution = (diagramChange: PainPointResolution['diagramChange']): PainPointResolution => ({
  specificationText: 'Le produit doit permettre de commander depuis la table.',
  specificationRationale: 'Supprime l’attente.',
  testTitle: 'Commande depuis la table',
  testPreconditions: 'Un QR code par table',
  testSteps: [{ action: 'Scanner le QR code', expectedResult: 'Le menu s’affiche' }],
  diagramChange,
})

const existingSpecs = [{ code: 'SSS-001' }, { code: 'SSS-004' }] as Specification[]
const existingTests = [{ code: 'TC-002' }] as TestScenario[]

function apply(changeType: PainPointChangeType, change: PainPointResolution['diagramChange'], p = project(), source?: Activity, isTarget = false) {
  return applyPainPointResolution(p, source ?? p.activities[0], 'pp1', existingSpecs, existingTests, resolution(change), changeType, isTarget)
}

const names = (acts: Activity[]) => acts.map((a) => a.name)

describe('applyPainPointResolution', () => {
  it('crée la SSS et son test (codes à la suite), et note la résolution sur la Cible créée depuis l’Actuel', () => {
    const p = project()
    const { project: out, spec, test, diagramChangeApplied } = apply('add_interaction', { interactionFromActivityName: 'Inconnue' }, p)
    expect([spec.code, spec.text, spec.rationale, spec.status, spec.priority]).toEqual([
      'SSS-005',
      'Le produit doit permettre de commander depuis la table.',
      'Supprime l’attente.',
      'draft',
      'must',
    ])
    expect([test.code, test.specificationId, test.preconditions, test.steps]).toEqual([
      'TC-003',
      spec.id,
      'Un QR code par table',
      [{ action: 'Scanner le QR code', expectedResult: 'Le menu s’affiche' }],
    ])
    // Noms introuvables : changement non appliqué, SSS et test acquis.
    expect(diagramChangeApplied).toBe(false)
    expect(out.target?.label).toBe('Cible')
    const carrier = out.target!.activities.find((a) => a.id === 'x1')!
    expect(carrier.traceLinks).toEqual([spec.id])
    expect(carrier.painPoints).toEqual([{ id: 'pp1', text: 'Attente', resolvedBySpecId: spec.id }])
    // L'Actuel n'est jamais touché.
    expect(out.activities).toBe(p.activities)
  })

  it('ajoute une activité : acteur et phase par nom (sans casse ni accents), sinon ceux de l’activité porteuse', () => {
    const named = apply('add_activity', { newActivityName: 'Scanner le QR code', newActivityActorName: 'CLIENT', newActivityPhaseName: ' commande ', newActivityDescription: 'À table' })
    expect(named.diagramChangeApplied).toBe(true)
    const added = named.project.target!.activities.at(-1)!
    expect([added.name, added.actorId, added.phaseId, added.order, added.description]).toEqual(['Scanner le QR code', 'a1', 'ph1', 2, 'À table'])

    const fallback = apply('add_activity', { newActivityName: 'Valider', newActivityActorName: 'Inconnu', newActivityPhaseName: 'Inconnue' })
    const created = fallback.project.target!.activities.at(-1)!
    expect([created.actorId, created.phaseId, created.description]).toEqual(['a1', 'ph1', ''])

    expect(apply('add_activity', {}).diagramChangeApplied).toBe(false)
  })

  it('retire une activité (par nom, sinon l’activité porteuse) et ses échanges', () => {
    const byName = apply('remove_activity', { removeActivityName: 'noter la commande' })
    expect(byName.diagramChangeApplied).toBe(true)
    expect(names(byName.project.target!.activities)).toEqual(['Appeler le serveur', 'Servir le plat'])
    expect(byName.project.target!.interactions).toEqual([])

    const carrier = apply('remove_activity', {})
    expect(names(carrier.project.target!.activities)).toEqual(['Noter la commande', 'Servir le plat'])

    // Activité porteuse absente de la Cible (et introuvable par nom).
    const outsider = activity('zz', 'Ailleurs')
    expect(apply('remove_activity', {}, project(), outsider).diagramChangeApplied).toBe(false)
  })

  it('fusionne deux activités : contenus réunis, échanges redirigés, boucle supprimée', () => {
    const { project: out, diagramChangeApplied, spec } = apply('merge_activities', {
      mergeActivityNames: ['Appeler le serveur', 'Noter la commande', 'Inconnue'],
      mergedActivityName: 'Commander à table',
    })
    expect(diagramChangeApplied).toBe(true)
    const [merged, ...rest] = out.target!.activities
    expect([merged.name, merged.order, merged.description]).toEqual(['Commander à table', 0, 'À voix haute / Sur un carnet'])
    expect(merged.traceLinks.sort()).toEqual([spec.id, 'spec_old'].sort())
    expect(merged.painPoints.map((p) => p.id)).toEqual(['pp1'])
    expect(names(rest)).toEqual(['Servir le plat'])
    // x1→x2 devient une boucle (retirée) ; x2→x3 part de l'activité fusionnée.
    expect(out.target!.interactions.map((i) => [i.fromActivityId, i.toActivityId])).toEqual([[merged.id, 'x3']])

    const unnamed = apply('merge_activities', { mergeActivityNames: ['appeler le serveur', 'Servir le plat'] })
    expect(unnamed.project.target!.activities[0].name).toBe('Appeler le serveur')
    // Un seul nom reconnu (ou deux fois le même) : rien à fusionner.
    expect(apply('merge_activities', { mergeActivityNames: ['Appeler le serveur', 'APPELER LE SERVEUR'] }).diagramChangeApplied).toBe(false)
    expect(apply('merge_activities', {}).diagramChangeApplied).toBe(false)
  })

  it('ajoute puis retire un échange entre activités nommées', () => {
    const added = apply('add_interaction', {
      interactionFromActivityName: 'Appeler le serveur',
      interactionToActivityName: 'Servir le plat',
      interactionInformation: 'Numéro de table',
    })
    expect(added.diagramChangeApplied).toBe(true)
    expect(added.project.target!.interactions.at(-1)).toMatchObject({ fromActivityId: 'x1', toActivityId: 'x3', information: 'Numéro de table' })

    const removed = apply('remove_interaction', { removeInteractionFromActivityName: 'Noter la commande', removeInteractionToActivityName: 'Servir le plat' })
    expect(removed.diagramChangeApplied).toBe(true)
    expect(removed.project.target!.interactions.map((i) => i.id)).toEqual(['i1'])

    // Échange inexistant, ou activité inconnue : non appliqué.
    expect(apply('remove_interaction', { removeInteractionFromActivityName: 'Servir le plat', removeInteractionToActivityName: 'Noter la commande' }).diagramChangeApplied).toBe(false)
    expect(apply('remove_interaction', { removeInteractionFromActivityName: 'Inconnue', removeInteractionToActivityName: 'Servir le plat' }).diagramChangeApplied).toBe(false)
    expect(apply('add_interaction', { interactionFromActivityName: 'Appeler le serveur' }).diagramChangeApplied).toBe(false)
  })

  it('type de changement inconnu : non appliqué', () => {
    expect(apply('autre' as PainPointChangeType, {}).diagramChangeApplied).toBe(false)
  })

  it('Cible existante qui a divergé : l’activité porteuse y est retrouvée par son nom', () => {
    const p = project()
    p.target = {
      label: 'Cible V1',
      actors: p.actors,
      phases: p.phases,
      activities: [activity('t1', 'appeler le serveur'), activity('t2', 'Servir le plat', 'ph2')],
      interactions: [],
    }
    const { project: out, spec } = apply('remove_interaction', {}, p)
    expect(out.target!.label).toBe('Cible V1')
    expect(out.target!.activities.find((a) => a.id === 't1')!.traceLinks).toEqual([spec.id])

    // Vue Cible affichée : l'activité porteuse est déjà la bonne (par id).
    const shown = p.target.activities[1]
    const direct = applyPainPointResolution(p, shown, 'pp1', [], [], resolution({}), 'remove_interaction', true)
    expect([direct.spec.code, direct.test.code]).toEqual(['SSS-001', 'TC-001'])
    expect(direct.project.target!.activities.find((a) => a.id === 't2')!.traceLinks).toEqual([direct.spec.id])
  })
})
