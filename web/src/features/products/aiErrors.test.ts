import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { aiErrorMessage } from './aiErrors'

// Lot H1 : un échec de l'IA dit ce qui s'est passé et quoi faire.
describe('aiErrorMessage', () => {
  it('traduit les statuts du serveur', () => {
    expect(aiErrorMessage(new ApiError(503, 'clé API non configurée'))).toBe('Aucun fournisseur d’IA n’est configuré : renseignez-en un dans Options › Paramètres, puis réessayez.')
    expect(aiErrorMessage(new ApiError(429, 'limite'))).toBe('Le fournisseur d’IA limite le nombre de demandes : réessayez dans une minute.')
    expect(aiErrorMessage(new ApiError(400, 'le brief est vide'))).toBe('le brief est vide')
    expect(aiErrorMessage(new ApiError(502, 'appel API Mistral : Post "x": context deadline exceeded'))).toBe('Le fournisseur d’IA a mis trop de temps à répondre : réessayez.')
    expect(aiErrorMessage(new ApiError(502, 'appel API Mistral : 500 Internal Server Error'))).toBe(
      'Le fournisseur d’IA n’a pas répondu correctement : réessayez. (Détail : appel API Mistral : 500 Internal Server Error)',
    )
    expect(aiErrorMessage(new ApiError(502, 'x'.repeat(400)))).toMatch(/x…\)$/)
  })

  it('serveur injoignable, autre erreur', () => {
    expect(aiErrorMessage(new TypeError('Failed to fetch'))).toBe('Serveur injoignable : vérifiez que l’application tourne toujours, puis réessayez.')
    expect(aiErrorMessage(new Error('Produit changé'))).toBe('Produit changé')
    expect(aiErrorMessage('brut')).toBe('brut')
  })
})
