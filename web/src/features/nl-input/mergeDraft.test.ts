import { describe, expect, it } from 'vitest'
import type { DraftProcess, Project } from '../../api/types'
import { mergeDraft } from './mergeDraft'

// Passe « code mort et couverture » : la fusion d'une ébauche de carte
// (génération, brief G3) n'avait aucun test unitaire.
const empty = { id: 'm', name: 'Mission', actors: [], phases: [], activities: [], interactions: [] } as unknown as Project
const draft: DraftProcess = {
  actors: [{ name: 'Client' }, { name: 'Serveur', description: 'Prend les commandes' }],
  phases: [{ name: 'Commande', order: 1 }],
  activities: [
    { name: 'Commander', actorName: 'Client', phaseName: 'Commande' },
    { name: 'Noter la commande', actorName: 'Serveur', phaseName: 'Commande', description: 'Sur un carnet' },
    { name: 'Orpheline', actorName: 'Inconnu', phaseName: 'Commande' },
  ],
  interactions: [
    { fromActivityName: 'Commander', fromActorName: 'Client', toActivityName: 'Noter la commande', toActorName: 'Serveur', information: 'Commande orale', condition: '' },
    { fromActivityName: 'Commander', fromActorName: '', toActivityName: 'Inexistante', toActorName: 'Serveur', information: 'x' },
  ],
}

describe('mergeDraft', () => {
  it('crée acteurs, phases, activités et échanges ; ignore ce qui ne se résout pas', () => {
    const { project, changed } = mergeDraft(empty, draft)
    expect(changed).toBe(true)
    expect(project.actors.map((a) => [a.name, a.description])).toEqual([
      ['Client', ''],
      ['Serveur', 'Prend les commandes'],
    ])
    expect(project.activities.map((a) => a.name)).toEqual(['Commander', 'Noter la commande'])
    expect(project.interactions).toHaveLength(1)
    const [i] = project.interactions
    expect([i.information, i.condition, project.activities.find((a) => a.id === i.fromActivityId)?.name]).toEqual(['Commande orale', undefined, 'Commander'])
  })

  it('ne duplique rien (noms sans casse) et dit quand l’ébauche n’apporte rien', () => {
    const { project } = mergeDraft(empty, draft)
    const again = mergeDraft(project, { ...draft, actors: [{ name: 'client' }], phases: [{ name: 'COMMANDE', order: 1 }] })
    expect(again.changed).toBe(false)
    expect(again.project.actors).toHaveLength(2)
    expect(again.project.activities).toHaveLength(2)
    expect(again.project.interactions).toHaveLength(1)
  })

  it('applique les modifications d’activités existantes, puis relie par le nouveau nom', () => {
    const { project } = mergeDraft(empty, draft)
    const { project: next, changed } = mergeDraft(project, {
      actors: [],
      phases: [],
      activities: [],
      interactions: [{ fromActivityName: 'Commander depuis le QR code', fromActorName: 'Client', toActivityName: 'Noter la commande', toActorName: 'Serveur', information: 'Commande écrite' }],
      activityChanges: [{ activityName: 'Commander', actorName: 'Client', newName: 'Commander depuis le QR code' }],
    })
    expect(changed).toBe(true)
    expect(next.activities.map((a) => a.name)).toEqual(['Commander depuis le QR code', 'Noter la commande'])
    expect(next.interactions.map((i) => i.information)).toEqual(['Commande orale', 'Commande écrite'])
  })
})
