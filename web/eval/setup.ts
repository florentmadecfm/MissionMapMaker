// Lot H6 : le client de l'application appelle « /api/… » (chemin relatif,
// servi par le même serveur dans le navigateur). Hors navigateur, on le
// dirige vers le serveur à évaluer.
const base = process.env.MMM_EVAL_BASE_URL
if (base) {
  const original = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    original(typeof input === 'string' && input.startsWith('/') ? `${base.replace(/\/$/, '')}${input}` : input, init)) as typeof fetch
}
