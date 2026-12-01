import { Check, X } from 'lucide-react'
import type { GherkinUserStory, Specification, TestScenario } from '../../api/types'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { TraceChip } from './TraceChip'
import type { SpecVVItemKind } from './traceability'

interface Props {
  specifications: Specification[]
  // User Stories Gherkin : comptées par spécification dans l'en-tête de
  // colonne, à côté de la couverture par les tests.
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  // Ouvre la spécification dans son sous-onglet (clic sur son code).
  onNavigate: (tab: SpecVVItemKind, id: string) => void
  // Activités CIBLE agrégées de TOUTES les missions rattachées au produit
  // (voir ProductSpecVVPanel.tsx) — plus les seules activités d'un projet
  // ouvert (ancienne version mission-locale, TraceabilityMatrix.tsx dans
  // features/specifications, retirée lors du déplacement des
  // spécifications vers le produit) : la traçabilité d'un produit couvre
  // désormais plusieurs missions.
  activityRows: ActivityRow[]
  onToggle: (missionId: string, activityId: string, specId: string) => void
}

export function TraceabilityMatrix({ specifications, userStories, testScenarios, activityRows, onToggle, onNavigate }: Props) {
  if (activityRows.length === 0 || specifications.length === 0) {
    return (
      <p className="placeholder">
        Ajoutez au moins une activité dans la variante Cible d'une mission rattachée et une spécification pour voir
        la matrice.
      </p>
    )
  }

  // Une spécification est couverte dès qu'au moins un scénario de test
  // V&V la vérifie (voir le sous-onglet Tests V&V) — indépendant de la
  // traçabilité activité <-> spécification que la matrice édite déjà.
  const testCount = (specId: string) => testScenarios.filter((t) => t.specificationId === specId).length
  const isCovered = (specId: string) => testCount(specId) > 0
  const storyCount = (specId: string) => userStories.filter((us) => us.specificationId === specId).length

  return (
    <div className="matrix-scroll">
      <table className="trace-matrix">
        <thead>
          <tr>
            <th>Activité (Cible) \ Spécification</th>
            {specifications.map((spec) => (
              <th key={spec.id} title={spec.text}>
                <div>
                  <TraceChip
                    kind="spec"
                    code={spec.code}
                    title={spec.text}
                    actionLabel="Voir la spécification"
                    onOpen={() => onNavigate('specifications', spec.id)}
                  />
                </div>
                <span className={`coverage-badge ${storyCount(spec.id) > 0 ? 'covered' : 'uncovered'}`}>
                  {storyCount(spec.id) > 0 ? (
                    <>
                      <Check size={12} aria-hidden="true" /> {storyCount(spec.id)} US
                    </>
                  ) : (
                    <>
                      <X size={12} aria-hidden="true" /> sans US
                    </>
                  )}
                </span>
                <span className={`coverage-badge ${isCovered(spec.id) ? 'covered' : 'uncovered'}`}>
                  {isCovered(spec.id) ? (
                    <>
                      <Check size={12} aria-hidden="true" /> {testCount(spec.id)} test{testCount(spec.id) > 1 ? 's' : ''}
                    </>
                  ) : (
                    <>
                      <X size={12} aria-hidden="true" /> sans test
                    </>
                  )}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {activityRows.map((row) => (
            <tr key={`${row.missionId}:${row.activity.id}`}>
              <th scope="row">
                {row.activity.name}
                <span className="trace-matrix-mission">{row.missionName}</span>
              </th>
              {specifications.map((spec) => (
                <td key={spec.id}>
                  <input
                    type="checkbox"
                    checked={row.activity.traceLinks.includes(spec.id)}
                    onChange={() => onToggle(row.missionId, row.activity.id, spec.id)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
