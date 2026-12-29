import { ApiError } from '../../api/client'

// Lot H1 de l'audit « mission CONOPS » : un échec de l'IA s'affichait brut
// (« Error: appel API Mistral : 500 Internal Server Error … »). Le message
// dit maintenant ce qui s'est passé et quoi faire ; le détail technique
// reste lisible en fin de phrase quand il aide.
const shorten = (s: string, max = 160) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

export function aiErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = e.message.trim()
    if (e.status === 503) return 'Aucun fournisseur d’IA n’est configuré : renseignez-en un dans Options › Paramètres, puis réessayez.'
    if (e.status === 429) return 'Le fournisseur d’IA limite le nombre de demandes : réessayez dans une minute.'
    // Demande refusée par le serveur : message de validation, déjà en clair.
    if (e.status === 400) return detail
    if (/deadline exceeded|timeout|timed out/i.test(detail)) return 'Le fournisseur d’IA a mis trop de temps à répondre : réessayez.'
    return `Le fournisseur d’IA n’a pas répondu correctement : réessayez. (Détail : ${shorten(detail)})`
  }
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return 'Serveur injoignable : vérifiez que l’application tourne toujours, puis réessayez.'
  return e instanceof Error ? e.message : String(e)
}

// Lot J1 : le fournisseur limite le débit (429, après les nouvelles
// tentatives du serveur) — la préparation repasse en série.
export const isRateLimited = (e: unknown) => e instanceof ApiError && e.status === 429
