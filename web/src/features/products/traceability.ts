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

// Reporte dans une collection COMPLÈTE du produit les modifications faites
// sur une vue restreinte de celle-ci (onglet "Spécifications et VV" d'une
// mission, qui n'affiche que ce que trace sa Cible) : un élément de la vue
// modifié est remplacé à sa place, un élément retiré de la vue est
// supprimé, un nouvel élément est ajouté à la fin — et tout ce qui est
// hors de la vue (autres missions du produit) reste intact. Sans cela,
// enregistrer la vue restreinte telle quelle effacerait du produit tout ce
// qu'elle ne montre pas.
export function mergeScoped<T extends { id: string }>(full: T[], scopedBefore: T[], scopedAfter: T[]): T[] {
  const before = new Set(scopedBefore.map((x) => x.id))
  const afterById = new Map(scopedAfter.map((x) => [x.id, x]))
  const fullIds = new Set(full.map((x) => x.id))
  const result: T[] = []
  for (const item of full) {
    const updated = afterById.get(item.id)
    if (updated) result.push(updated)
    else if (!before.has(item.id)) result.push(item)
  }
  for (const item of scopedAfter) {
    if (!fullIds.has(item.id)) result.push(item)
  }
  return result
}

// Compteur du sous-onglet "User Stories" : le nombre de User Stories
// elles-mêmes, et le nombre de SSS qu'elles couvrent — une SSS pouvant en
// avoir plusieurs, le premier dépasse souvent le nombre de SSS, ce qui
// prêtait à confusion avec le compteur des spécifications (retour
// utilisateur). Ex. " (5 · 3 SSS)" ; vide sans User Story.
export function userStoriesCountLabel(userStories: { specificationId: string }[]): string {
  if (userStories.length === 0) return ''
  const coveredSpecs = new Set(userStories.map((us) => us.specificationId)).size
  return ` (${userStories.length} · ${coveredSpecs} SSS)`
}

export function userStoriesCountTitle(userStories: { specificationId: string }[]): string {
  const coveredSpecs = new Set(userStories.map((us) => us.specificationId)).size
  const n = userStories.length
  return `${n} User Stor${n > 1 ? 'ies' : 'y'} couvrant ${coveredSpecs} SSS`
}
