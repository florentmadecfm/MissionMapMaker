import type { GherkinUserStory, Product, Specification, TestScenario } from '../../api/types'

// Ce qu'une activité (ou un ensemble de spécifications) trace dans le
// produit : ses spécifications (Activity.traceLinks), les User Stories
// Gherkin de ces spécifications, et les tests V&V qui les vérifient (de
// niveau SSS ou User Story). Une seule définition partagée par toutes les
// vues de la mission map (carte du diagramme, fiche d'activité, vue par
// persona) pour qu'elles affichent toujours la même chose.
export interface Trace {
  specs: Specification[]
  userStories: GherkinUserStory[]
  tests: TestScenario[]
}

export const EMPTY_TRACE: Trace = { specs: [], userStories: [], tests: [] }

export function traceForSpecIds(
  product: Pick<Product, 'specifications' | 'userStories' | 'testScenarios'> | null | undefined,
  specIds: string[],
): Trace {
  if (!product || specIds.length === 0) return EMPTY_TRACE
  const wanted = new Set(specIds)
  // Ordre du produit (SSS-001, SSS-002…) plutôt que celui des liens, et
  // chaque spécification une seule fois ; un lien vers une spécification
  // supprimée entre-temps est simplement ignoré.
  const specs = product.specifications.filter((s) => wanted.has(s.id))
  const ids = new Set(specs.map((s) => s.id))
  return {
    specs,
    userStories: product.userStories.filter((us) => ids.has(us.specificationId)),
    tests: product.testScenarios.filter((t) => ids.has(t.specificationId)),
  }
}

// Élément du produit à ouvrir depuis une autre vue (puce cliquable) : le
// sous-onglet de "Spécification et VV" où il vit, et son id.
export type SpecVVItemKind = 'specifications' | 'stories' | 'tests'

export interface SpecVVFocus {
  tab: SpecVVItemKind
  id: string
}

export type OpenProductItem = (tab: SpecVVItemKind, id: string) => void
