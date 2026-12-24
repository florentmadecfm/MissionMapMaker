import type { ConopsHypothesis, ConopsScenario, HypothesisStatus, Product, ProductConops } from '../../api/types'
import { bare, filled, joinFr } from './conopsShared'

// Hypothèses du cadrage (étape 1 — Cadrer) : statut, alerte « tombée ».

export const HYPOTHESIS_STATUS_LABEL: Record<HypothesisStatus, string> = {
  to_check: 'À vérifier',
  verified: 'Vérifiée',
  fallen: 'Tombée',
}

export const hypothesisStatus = (h: ConopsHypothesis): HypothesisStatus => h.status ?? 'to_check'

// Hypothèses qualifiées non vides (une ligne laissée blanche ne compte pas).
export const statedHypotheses = (c: ProductConops) => (c.hypotheses ?? []).filter((h) => filled(h.text))

export const fallenHypotheses = (c: ProductConops) => statedHypotheses(c).filter((h) => hypothesisStatus(h) === 'fallen')

// « HYP-002 (le Wi-Fi couvre la salle) »
const hypothesisRef = (h: ConopsHypothesis) => `${h.code} (${bare(h.text ?? '')})`

// Alerte « hypothèse tombée » : le concept repose sur quelque chose qui
// s'est révélé faux — le CONOPS est à réviser, en commençant par le
// scénario de rechange s'il existe.
export function fallenAlert(product: Product): string | null {
  const fallen = fallenHypotheses(product.conops)
  if (fallen.length === 0) return null
  const fallback = fallen
    .map((h) => product.conops.scenarios.find((sc) => sc.id === h.scenarioId))
    .filter((sc): sc is ConopsScenario => Boolean(sc))
    .map((sc) => sc.code)
  return `${fallen.length > 1 ? 'Hypothèses tombées' : 'Hypothèse tombée'} : ${joinFr(fallen.map(hypothesisRef))}. Le CONOPS est à réviser${
    fallback.length > 0 ? ` — en partant du scénario de rechange ${joinFr(fallback)}` : ''
  }.`
}

// §1 — les hypothèses qualifiées, en tableau (le même dans l'onglet et le
// Word : un tableau se relit en revue mieux qu'une liste) ; l'alerte
// « hypothèse tombée » ouvre le §1.
