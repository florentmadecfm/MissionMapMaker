import { describe, expect, it } from 'vitest'
import type { Project } from '../../api/types'
import { buildDiffEntries, combinedDiffCounts, computeMissionDiff, summarizeMissionDiff } from './missionDiff'

// Passe « code mort et couverture » : la comparaison Actuel → Cible
// (écran Comparer, carte) n'avait aucun test unitaire.
const actor = (id: string, name: string) => ({ id, name, color: '#000', description: '', subLanes: 0, about: '', bio: '', goals: [], painPoints: [] })
const phase = (id: string, name: string, order = 0) => ({ id, name, order, subColumns: 0, icon: '', kpiLinks: [] })
const activity = (id: string, name: string, actorId = 'a', phaseId = 'p', extra = {}) => ({
  id, name, actorId, phaseId, order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [], ...extra,
})
const current = {
  actors: [actor('a', 'Client'), actor('b', 'Serveur')],
  phases: [phase('p', 'Commande')],
  activities: [activity('x', 'Commander'), activity('y', 'Noter', 'b'), activity('z', 'Payer')],
  interactions: [{ id: 'i1', fromActivityId: 'x', toActivityId: 'y', information: 'Commande' }],
} as unknown as Project
const target = {
  actors: [actor('a', 'Client'), actor('c', 'Cuisine')],
  phases: [phase('p', 'Commande', 1)],
  activities: [activity('x', 'Commander par QR code'), activity('z', 'Payer'), activity('w', 'Préparer', 'c')],
  interactions: [{ id: 'i1', fromActivityId: 'x', toActivityId: 'w', information: 'Commande' }],
} as unknown as Project

describe('missionDiff', () => {
  const diff = computeMissionDiff(current, target)

  it('classe chaque élément : ajouté, retiré, modifié — l’inchangé n’y figure pas', () => {
    expect(Object.fromEntries(diff.activities)).toEqual({ x: 'modified', y: 'removed', w: 'added' })
    expect(Object.fromEntries(diff.actors)).toEqual({ b: 'removed', c: 'added' })
    expect(Object.fromEntries(diff.phases)).toEqual({ p: 'modified' })
    expect(Object.fromEntries(diff.interactions)).toEqual({ i1: 'modified' })
  })

  it('résume par catégorie, puis en un total', () => {
    const summary = summarizeMissionDiff(diff)
    expect(summary.activities).toEqual({ added: 1, removed: 1, modified: 1 })
    expect(combinedDiffCounts(summary)).toEqual({ added: 2, removed: 2, modified: 3 })
  })

  it('liste les différences lisibles : ajouts d’abord, renommage « avant → après », champs changés', () => {
    const entries = buildDiffEntries(current, target, diff)
    expect(entries.map((e) => e.status)).toEqual([...entries.map((e) => e.status)].sort((a, b) => ['added', 'modified', 'removed'].indexOf(a) - ['added', 'modified', 'removed'].indexOf(b)))
    const renamed = entries.find((e) => e.kind === 'activity' && e.id === 'x')!
    expect(renamed).toMatchObject({ label: 'Commander → Commander par QR code', subtitle: 'Client · Commande', changedFields: ['nom'] })
    expect(entries.find((e) => e.kind === 'phase')?.changedFields).toEqual(['ordre'])
    expect(entries.find((e) => e.kind === 'interaction')).toMatchObject({ label: 'Commande', subtitle: 'Commander par QR code → Préparer', changedFields: ['destination'] })
  })
})
