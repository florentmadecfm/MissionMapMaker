import type { ConopsNeed, ConopsScenario, Product, Specification } from '../../api/types'
import { nextCode } from './codes'
import { filled } from './conopsShared'
import { retainedScenarios } from './conopsScenarios'

// --- Besoins révélés → exigences (étape 6 — Exiger et essayer) ---

export interface RevealedNeed {
  scenario: ConopsScenario
  need: ConopsNeed
  // La SSS née de ce besoin (lien mort ignoré).
  spec?: Specification
}

// Besoins non vides des scénarios retenus, dans l'ordre du CONOPS.
export function revealedNeeds(product: Product): RevealedNeed[] {
  return retainedScenarios(product.conops).flatMap((scenario) =>
    (scenario.needs ?? [])
      .filter((need) => filled(need.text))
      .map((need) => ({ scenario, need, spec: product.specifications.find((sp) => sp.id === need.specificationId) })),
  )
}

// « Créer la SSS » : le besoin devient un besoin partie prenante en
// brouillon (texte du besoin, à reformuler au format INCOSE), justifié par
// son scénario ; la SSS est liée au scénario (donc tracée jusqu'aux tests
// et au tag Robot Framework scenario:) et le besoin la retient.
export function specFromNeed(product: Product, scenarioId: string, needId: string): Product {
  const scenario = product.conops.scenarios.find((sc) => sc.id === scenarioId)
  const need = scenario?.needs?.find((n) => n.id === needId)
  if (!scenario || !need || !filled(need.text)) return product
  const text = need.text!.trim()
  const spec: Specification = {
    id: `spec_${crypto.randomUUID().slice(0, 8)}`,
    code: nextCode('SSS', product.specifications.map((sp) => sp.code)),
    type: 'StakeholderNeed',
    text: text.charAt(0).toUpperCase() + text.slice(1),
    rationale: `Besoin révélé par le scénario ${scenario.code}${scenario.title?.trim() ? ` « ${scenario.title.trim()} »` : ''} du CONOPS.`,
    status: 'draft',
    priority: 'must',
  }
  return {
    ...product,
    specifications: [...product.specifications, spec],
    conops: {
      ...product.conops,
      scenarios: product.conops.scenarios.map((sc) =>
        sc.id === scenarioId
          ? {
              ...sc,
              specificationIds: sc.specificationIds.includes(spec.id) ? sc.specificationIds : [...sc.specificationIds, spec.id],
              needs: (sc.needs ?? []).map((n) => (n.id === needId ? { ...n, specificationId: spec.id } : n)),
            }
          : sc,
      ),
    },
  }
}
