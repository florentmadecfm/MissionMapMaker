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

// Lot J1 de l'audit « mutualiser les appels » : un seul plafond pour des
// appels lancés de plusieurs endroits à la fois (les cartes du brief, et la
// Cible de chaque mission qui part dès que sa carte est prête) — le
// fournisseur ne voit jamais plus de `limit` demandes en même temps.
export type Limiter = <T>(task: () => Promise<T>) => Promise<T>
export function createLimiter(limit: number): Limiter {
  let active = 0
  const waiting: (() => void)[] = []
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    while (active >= Math.max(1, limit)) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}
