import type { Product, Project } from '../../api/types'
import { ConopsScenarios } from './ConopsScenarios'
import { useProductAutosave } from './useProductAutosave'

interface Props {
  // Le vrai projet (Actuel + Cible) : les étapes pointent ses activités Cible.
  project: Project
  product: Product
  onProductSaved: () => void
  // Affiche le scénario sur le diagramme Cible de la mission.
  onShowOnMap: (scenarioId: string) => void
  readOnly?: boolean
}

// Onglet Édition d'une mission (Cible) : les scénarios opérationnels du
// CONOPS de cette mission, éditables ici aussi (demande utilisateur :
// « on ajoute dans le menu édition »). Mêmes données que Produit › CONOPS
// (§6) — rangées dans le produit, enregistrées automatiquement comme
// depuis l'onglet « Spécifications et VV » (useProductAutosave) : une
// modification faite ici se voit aussitôt dans le CONOPS, et inversement.
export function MissionScenariosSection({ project, product, onProductSaved, onShowOnMap, readOnly = false }: Props) {
  const { draft, update, saving, saveError } = useProductAutosave(product, onProductSaved, !readOnly)
  if (!draft) return null
  return (
    <section className="mission-scenarios conops">
      <h2>Scénarios opérationnels (CONOPS)</h2>
      <p className="nl-hint">
        Les scénarios de cette mission, partagés avec Produit › CONOPS (§6) : étapes sur les activités de la Cible, qui décide, résultat,
        exigences liées. Enregistrés automatiquement avec le produit{saving ? ' — enregistrement…' : '.'}
      </p>
      {saveError && <p className="error">{saveError}</p>}
      <ConopsScenarios
        product={draft}
        missions={[project]}
        onChange={update}
        readOnly={readOnly}
        missionId={project.id}
        onShowOnMap={(_missionId, scenarioId) => onShowOnMap(scenarioId)}
      />
    </section>
  )
}
