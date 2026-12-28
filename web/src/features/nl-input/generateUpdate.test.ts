import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../../api/types'

// Passe « code mort et tests » : le texte envoyé à la génération d'une
// carte (contexte du processus existant puis demande) n'avait aucun test.
const generateFromText = vi.fn()
vi.mock('../../api/client', () => ({ api: { generateFromText: (text: string) => generateFromText(text) } }))
const { generateAndMerge } = await import('./generateUpdate')

const empty = { id: 'm', name: 'Mission', actors: [], phases: [], activities: [], interactions: [] } as unknown as Project
const filled = {
  ...empty,
  actors: [{ id: 'a1', name: 'Client' }],
  phases: [
    { id: 'p2', name: 'Service', order: 2 },
    { id: 'p1', name: 'Commande', order: 1 },
  ],
  activities: [
    { id: 'x1', name: 'Commander', actorId: 'a1', phaseId: 'p1' },
    { id: 'x2', name: 'Orpheline', actorId: 'inconnu', phaseId: 'inconnue' },
  ],
} as unknown as Project
const noDraft = { actors: [], phases: [], activities: [], interactions: [] }

describe('generateAndMerge', () => {
  beforeEach(() => {
    generateFromText.mockReset()
    generateFromText.mockResolvedValue(noDraft)
  })

  it('mission vide : la demande seule, sans bloc de contexte', async () => {
    const { changed } = await generateAndMerge(empty, 'Le client commande.')
    expect(generateFromText).toHaveBeenCalledWith('Le client commande.')
    expect(changed).toBe(false)
  })

  it('mission remplie : le processus existant (phases dans l’ordre, noms exacts) précède la demande', async () => {
    await generateAndMerge(filled, 'Ajoute le paiement.')
    expect(generateFromText.mock.calls[0][0]).toBe(
      [
        '### Processus déjà existant (à ne jamais dupliquer — voir consignes)',
        'Acteurs : Client',
        "Phases (dans l'ordre) : Commande, Service",
        'Activités :',
        '- "Commander" (acteur : Client, phase : Commande)',
        '- "Orpheline" (acteur : ?, phase : ?)',
        '',
        '### Demande de mise à jour',
        'Ajoute le paiement.',
      ].join('\n'),
    )
  })

  it('tronque le contexte, puis le total, aux limites du serveur', async () => {
    const many = {
      ...filled,
      activities: Array.from({ length: 400 }, (_, i) => ({ id: `x${i}`, name: `Activité numéro ${i} au nom assez long`, actorId: 'a1', phaseId: 'p1' })),
    } as unknown as Project
    await generateAndMerge(many, 'Court.')
    const sent: string = generateFromText.mock.calls[0][0]
    expect(sent).toContain('… (contexte tronqué)\n\n### Demande de mise à jour\nCourt.')
    expect(sent.indexOf('\n… (contexte tronqué)')).toBe(12000)

    await generateAndMerge(filled, 'x'.repeat(25000))
    expect(generateFromText.mock.calls[1][0]).toHaveLength(20000)
  })
})
