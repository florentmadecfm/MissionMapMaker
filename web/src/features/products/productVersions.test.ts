import { describe, expect, it } from 'vitest'
import type { Activity, Interaction, Product, Project } from '../../api/types'
import {
  ALL_VERSIONS,
  OUT_OF_PRODUCT,
  addVersion,
  clearVersionFromProject,
  computeCoverage,
  coverageSummary,
  interactionRole,
  moveVersion,
  nextVersionName,
  removeVersion,
  renameVersion,
  versionColor,
  versionColorOf,
  versionState,
  versionTint,
  versionUsage,
  VERSION_PALETTE,
} from './productVersions'

const versions = [
  { id: 'v1', name: 'V1' },
  { id: 'v2', name: 'V2' },
]
const act = (id: string, productVersionId?: string) => ({ id, productVersionId }) as Activity
const link = (id: string, from: string, to: string) => ({ id, fromActivityId: from, toActivityId: to }) as Interaction

describe('versionState', () => {
  it('distingue non précisée, hors produit, version (et version supprimée = non précisée)', () => {
    expect(versionState(act('a'), versions)).toEqual({ kind: 'unset' })
    expect(versionState(act('a', OUT_OF_PRODUCT), versions)).toEqual({ kind: 'out' })
    expect(versionState(act('a', 'v2'), versions)).toEqual({ kind: 'version', version: versions[1], index: 1 })
    expect(versionState(act('a', 'supprimée'), versions)).toEqual({ kind: 'unset' })
  })
})

describe('computeCoverage', () => {
  const variant = {
    activities: [act('scan', 'v1'), act('payer', 'v2'), act('accueil', OUT_OF_PRODUCT), act('avis')],
    interactions: [link('i1', 'accueil', 'scan'), link('i2', 'scan', 'payer'), link('i3', 'payer', 'avis')],
  }

  it('à l’instant t (V1) : pris en charge jusqu’à V1, interfaces à la frontière', () => {
    const c = computeCoverage(variant, versions, 'v1')!
    expect(Object.fromEntries(c.status)).toEqual({ scan: 'covered', payer: 'later', accueil: 'out', avis: 'unset' })
    expect([...c.interfaces].sort()).toEqual(['i1', 'i2'])
    expect(variant.interactions.map((i) => interactionRole(c, i))).toEqual(['interface', 'interface', 'outside'])
    expect(interactionRole(computeCoverage(variant, versions, ALL_VERSIONS)!, variant.interactions[1])).toBe('internal')
    expect(coverageSummary(c)).toBe(
      'En V1 : 1/4 activités prises en charge par le produit · 2 interfaces · 1 prévue plus tard · 1 hors produit · 1 non précisée',
    )
  })

  it('toutes versions : la frontière se déplace', () => {
    const c = computeCoverage(variant, versions, ALL_VERSIONS)!
    expect(c.counts).toEqual({ covered: 2, later: 0, out: 1, unset: 1 })
    expect([...c.interfaces].sort()).toEqual(['i1', 'i3'])
    expect(c.versionName.get('payer')).toBe('V2')
    expect(coverageSummary(c)).toMatch(/^Toutes versions : 2\/4 activités/)
  })

  it('réordonner ou renommer les versions change le résultat sans toucher aux activités', () => {
    const swapped = [versions[1], { id: 'v1', name: 'Pilote' }]
    const c = computeCoverage(variant, swapped, 'v2')!
    expect(c.status.get('payer')).toBe('covered')
    expect(c.status.get('scan')).toBe('later')
    expect(computeCoverage(variant, swapped, ALL_VERSIONS)!.versionName.get('scan')).toBe('Pilote')
  })

  it('désactivé, ou version disparue : pas de filtre', () => {
    expect(computeCoverage(variant, versions, '')).toBeNull()
    expect(computeCoverage(variant, versions, 'supprimée')).toBeNull()
  })
})

describe('gestion des versions', () => {
  const product = { versions } as Product

  it('crée, renomme, réordonne, supprime', () => {
    expect(nextVersionName(versions)).toBe('V3')
    expect(nextVersionName([{ id: 'x', name: 'v3' }])).toBe('V2')
    const { product: added, version } = addVersion(product, '  ')
    expect(version.name).toBe('V3')
    expect(version.id).toMatch(/^ver_/)
    expect(added.versions.map((v) => v.name)).toEqual(['V1', 'V2', 'V3'])
    expect(renameVersion(added, 'v1', 'MVP').versions[0]).toEqual({ id: 'v1', name: 'MVP' })
    expect(moveVersion(added, version.id, -1).versions.map((v) => v.name)).toEqual(['V1', 'V3', 'V2'])
    expect(moveVersion(added, 'v1', -1)).toBe(added)
    expect(removeVersion(added, 'v2').versions.map((v) => v.id)).toEqual(['v1', version.id])
  })

  it('suppression : activités remises à « non précisée », usage compté par mission', () => {
    const mission = {
      name: 'Salle',
      activities: [act('a', 'v1')],
      target: { activities: [act('b', 'v1'), act('c', 'v2')] },
    } as unknown as Project
    const other = { name: 'Caisse', activities: [], target: { activities: [act('d', 'v2')] } } as unknown as Project
    expect(versionUsage([mission, other], 'v1')).toEqual({ activities: 2, missionNames: ['Salle'] })
    const cleared = clearVersionFromProject(mission, 'v1')
    expect(cleared.activities[0]).not.toHaveProperty('productVersionId')
    expect(cleared.target!.activities.map((a) => a.productVersionId)).toEqual([undefined, 'v2'])
    expect(clearVersionFromProject(other, 'v1')).toBe(other)
  })
})

describe('code couleur par numéro de version', () => {
  it('suit le rang de la version, en boucle au-delà de la palette', () => {
    expect(versionColor(0)).toBe(VERSION_PALETTE[0])
    expect(versionColor(1)).toBe(VERSION_PALETTE[1])
    expect(versionColor(VERSION_PALETTE.length)).toBe(VERSION_PALETTE[0])
    expect(new Set(VERSION_PALETTE).size).toBe(VERSION_PALETTE.length)
  })

  it('couleur d’une activité : celle de sa version, rien hors produit ou non précisée ; réordonner change la couleur', () => {
    expect(versionColorOf(act('a', 'v2'), versions)).toBe(VERSION_PALETTE[1])
    expect(versionColorOf(act('a', OUT_OF_PRODUCT), versions)).toBeNull()
    expect(versionColorOf(act('a'), versions)).toBeNull()
    expect(versionColorOf(act('a', 'v2'), [versions[1], versions[0]])).toBe(VERSION_PALETTE[0])
  })

  it('teinte claire pour un fond de cellule', () => {
    expect(versionTint('#2563eb', 0)).toBe('#2563eb')
    expect(versionTint('#2563eb', 1)).toBe('#ffffff')
    expect(versionTint('#000000', 0.5)).toBe('#808080')
  })
})

