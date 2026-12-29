import { describe, expect, it } from 'vitest'
import type { Project } from '../../api/types'
import { createTargetFromCurrent, fromWorkingProject, removeTargetFromProject, toWorkingProject } from './activeVariant'

// Passe « code mort et couverture » : la bascule Actuel / Cible de
// l'éditeur de mission n'avait aucun test unitaire.
const mission = {
  id: 'm',
  name: 'Mission',
  productId: 'p1',
  actors: [{ id: 'a', name: 'Client' }],
  phases: [{ id: 'ph', name: 'Commande' }],
  activities: [{ id: 'x', name: 'Commander' }],
  interactions: [],
} as unknown as Project

describe('activeVariant', () => {
  it('créer la Cible copie l’Actuel ; la supprimer revient à « pas de Cible »', () => {
    const withTarget = createTargetFromCurrent(mission)
    expect(withTarget.target).toMatchObject({ label: 'Cible', activities: mission.activities })
    expect(removeTargetFromProject(withTarget).target).toBeUndefined()
  })

  it('vue de travail : l’Actuel tel quel ; la Cible remontée au premier niveau', () => {
    const withTarget = createTargetFromCurrent(mission)
    expect(toWorkingProject(withTarget, 'current')).toBe(withTarget)
    expect(toWorkingProject(mission, 'target')).toBe(mission)
    const target = { ...withTarget, target: { ...withTarget.target!, activities: [{ id: 'y', name: 'Scanner' }] } } as Project
    expect(toWorkingProject(target, 'target').activities.map((a) => a.name)).toEqual(['Scanner'])
  })

  it('retour de la vue de travail : la Cible modifiée, l’Actuel intact, le produit lié suivi', () => {
    const withTarget = createTargetFromCurrent(mission)
    const working = { ...toWorkingProject(withTarget, 'target'), activities: [{ id: 'y', name: 'Scanner' }], productId: 'p2' } as Project
    const back = fromWorkingProject(withTarget, working, 'target')
    expect(back.activities.map((a) => a.name)).toEqual(['Commander'])
    expect(back.target?.activities.map((a) => a.name)).toEqual(['Scanner'])
    expect(back.productId).toBe('p2')
    expect(fromWorkingProject(withTarget, working, 'current')).toBe(working)
  })
})
