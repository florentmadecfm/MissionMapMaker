import { describe, expect, it } from 'vitest'
import { dotMarkerId, gradientId, scenarioLinkEdge, toFlowEdge } from './edgeRendering'
import type { LayoutEdge } from './layout'

// Passe « code mort et couverture » : le rendu des flèches de la carte
// n'avait aucun test unitaire.
const edge = (extra: Partial<LayoutEdge> = {}): LayoutEdge =>
  ({ id: 'e1', source: 'a', target: 'b', sourceHandle: 'r', targetHandle: 'l', label: 'Commande', condition: '', physicalEvidence: '', sourceColor: '#2563eb', targetColor: '#16a34a', ...extra }) as LayoutEdge

describe('edgeRendering', () => {
  it('identifiants de marqueur et de dégradé stables', () => {
    expect(dotMarkerId('#2563eb')).toBe('mmm-dot-2563eb')
    expect(gradientId('e1')).toBe('mmm-grad-e1')
  })

  it('libellé : condition, preuve physique, tronqué à la place disponible', () => {
    expect(toFlowEdge(edge()).label).toBe('Commande')
    expect(toFlowEdge(edge({ condition: 'paiement refusé' })).label).toBe('Si paiement refusé')
    expect(toFlowEdge(edge({ physicalEvidence: 'reçu' })).label).toBe('Commande · 🧾 reçu')
    expect(toFlowEdge(edge({ label: 'Une information bien trop longue pour tenir' })).label).toBe('Une information bien trop l…')
    expect(toFlowEdge(edge({ maxLabelChars: 6 })).label).toBe('Comma…')
  })

  it('trait : pointillé pour une condition, renforcé quand il est désigné, estompé hors scénario', () => {
    expect(toFlowEdge(edge({ condition: 'x' })).style).toMatchObject({ strokeDasharray: '6 4', strokeWidth: 2 })
    expect(toFlowEdge(edge(), 'removed').style).toMatchObject({ strokeDasharray: '3 3', strokeWidth: 3 })
    expect(toFlowEdge(edge(), undefined, 'focused').style).toMatchObject({ strokeWidth: 4 })
    expect(toFlowEdge(edge(), undefined, undefined, undefined, 'outside').style).toMatchObject({ opacity: 0.2 })
    expect(toFlowEdge(edge(), 'added', 'dimmed', 'interface', 'path').className).toBe(
      'diagram-edge-diff-added diagram-edge-selection-dimmed diagram-edge-product-interface diagram-edge-scenario-path',
    )
    expect(toFlowEdge(edge()).className).toBeUndefined()
  })

  it('enchaînement de scénario sans échange : libellé « étape n → n+1 »', () => {
    expect(scenarioLinkEdge({ id: 's', source: 'a', target: 'b', fromStep: 2 })).toMatchObject({ label: 'étape 2 → 3 (sans échange sur la carte)', className: 'diagram-edge-scenario-link' })
  })
})
