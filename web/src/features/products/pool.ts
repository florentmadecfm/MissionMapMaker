// Lot H5 de l'audit « mission CONOPS » : les cartes puis les Cibles se
// généraient mission par mission — avec un vrai modèle (30 à 60 s par
// appel), 5 missions coûtaient 10 appels d'affilée. Elles partent désormais
// en parallèle, quelques-unes à la fois (au-delà, le fournisseur limite le
// débit : 429). L'ordre des résultats suit celui des éléments.
export const AI_CONCURRENCY = 3

export async function runPool<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const lanes = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(lanes)
  return results
}
