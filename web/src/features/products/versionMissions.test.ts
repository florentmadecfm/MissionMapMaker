import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../../api/types'

// Passe « code mort et tests » : supprimer une version du produit la
// retire des missions (relues avant, enregistrées seulement si elles
// changent) ; le contexte de vision envoyé à l'IA.
const getProject = vi.fn()
const saveProject = vi.fn()
vi.mock('../../api/client', () => ({ api: { getProject: (id: string) => getProject(id), saveProject: (p: Project) => saveProject(p) } }))
const { clearVersionInMissions, loadMissions } = await import('./versionMissions')
const { buildProductContext } = await import('./buildProductContext')

const mission = (id: string, versionId?: string) =>
  ({ id, name: id, activities: [{ id: `${id}-a`, name: 'Commander', productVersionId: versionId }], target: { label: 'Cible', activities: [{ id: `${id}-t`, name: 'Scanner', productVersionId: versionId }] } }) as unknown as Project

describe('versionMissions', () => {
  beforeEach(() => {
    getProject.mockReset()
    saveProject.mockReset()
    getProject.mockImplementation(async (id: string) => (id === 'avec' ? mission('avec', 'v1') : mission('sans', 'v2')))
    saveProject.mockResolvedValue(undefined)
  })

  it('relit les missions depuis le serveur', async () => {
    expect((await loadMissions(['avec', 'sans'])).map((m) => m.id)).toEqual(['avec', 'sans'])
  })

  it('retire la version des activités (Actuel et Cible) et n’enregistre que les missions changées', async () => {
    await clearVersionInMissions(['avec', 'sans'], 'v1')
    expect(getProject).toHaveBeenCalledTimes(2)
    expect(saveProject).toHaveBeenCalledTimes(1)
    const saved: Project = saveProject.mock.calls[0][0]
    expect(saved.id).toBe('avec')
    expect(saved.activities[0].productVersionId).toBeUndefined()
    expect(saved.target!.activities[0].productVersionId).toBeUndefined()
  })
})

describe('buildProductContext', () => {
  it('reprend le brouillon de vision, vision vide par défaut', () => {
    expect(buildProductContext({ name: 'Commande à table', differentiators: ['Sans appli'], pillars: ['Rapidité'] } as never)).toEqual({
      productName: 'Commande à table',
      visionStatement: '',
      differentiators: ['Sans appli'],
      pillars: ['Rapidité'],
    })
  })
})
