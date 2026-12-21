import { useState } from 'react'
import type { Activity, ConopsScenario, PainPoint, Product, ProductVersion, Project } from '../../api/types'
import { DECISION_LABEL, effectiveDecision, SCENARIO_KIND_LABEL } from '../products/conops'
import { formatUserStoryGherkin } from '../products/gherkin'
import { KpiLinksSection } from '../products/KpiLinksSection'
import { ProductVersionField } from '../products/ProductVersionField'
import { TraceChip } from '../products/TraceChip'
import { type OpenProductItem, traceForSpecIds } from '../products/traceability'
import { PainPointSolutionsModal } from './PainPointSolutionsModal'

interface Props {
  project: Project
  activityId: string
  onChange: (project: Project) => void
  onClose: () => void
  // Transmis tel quel à PainPointSolutionsModal — voir ce fichier.
  isTargetActive: boolean
  // Produit associé à la mission (Project.productId), résolu par
  // ProjectShell.tsx — undefined si aucun (voir KpiLinksSection.tsx pour
  // l'état affiché dans ce cas), Phase 3 du plan Produit/Vision/KPI.
  // Depuis le déplacement des spécifications/tests vers le produit (voir
  // api/types.ts), sert aussi de source pour "Spécifications liées"/
  // "Tests V&V liés" ci-dessous (plus project.specifications/
  // testScenarios) et est transmis à PainPointSolutionsModal.
  product: Product | undefined
  // Transmis tel quel à PainPointSolutionsModal — voir ce fichier. Absent
  // quand `product` l'est aussi (ProcessDiagram.tsx) : sans conséquence,
  // PainPointSolutionsModal n'appelle jamais cette fonction sans produit.
  onProductChange?: (product: Product) => void
  // Ouvre une SSS/User Story/un test dans l'écran Produits (puces
  // cliquables) — voir ProcessDiagram.tsx.
  onOpenProductItem?: OpenProductItem
  // Remplace "aucune spécification liée" quand la traçabilité porte sur
  // l'autre variante (voir ProcessDiagram.tsx).
  traceHint?: string
  // Crée une version du produit depuis le champ « Version » (voir
  // ProductVersionField.tsx) — absent : création impossible ici.
  onCreateProductVersion?: (name: string) => Promise<ProductVersion>
  // Scénarios opérationnels de la mission (CONOPS, Cible) : ceux qui
  // passent par cette activité sont listés, avec « Voir sur la carte » et
  // « Ouvrir dans le CONOPS ». missionForScenarios : le vrai projet, pour
  // relire qui décide comme le CONOPS.
  scenarios?: ConopsScenario[]
  missionForScenarios?: Project
  onShowScenario?: (scenarioId: string, stepIndex: number) => void
  onOpenConops?: (scenarioId: string) => void
}

const SPEC_TYPE_LABELS: Record<string, string> = {
  StakeholderNeed: 'SSS',
  SystemRequirement: 'Exigence système',
  SubsystemRequirement: 'Exigence sous-système',
  VerificationCriterion: 'Critère de vérification',
}

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

function sameText(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

// Ouverte au clic sur une carte d'activité du diagramme (voir
// ProcessDiagram.tsx, onNodeClick) : vue des spécifications et scénarios
// de test V&V déjà liés à cette activité (lecture seule — l'édition reste
// dans l'onglet Spécifications), et des points de friction (texte libre),
// ceux-ci éditables directement ici (comme le reste du diagramme, un
// changement remonte par onChange et sera sauvegardé automatiquement,
// voir ProjectShell.tsx). Un point de friction peut être repris depuis la liste déjà
// connue de l'acteur (sa fiche persona, ADR-055/056) plutôt que retapé, et
// un point réellement nouveau enrichit cette même fiche au passage.
export function ActivityDetailModal({
  project,
  activityId,
  onChange,
  onClose,
  isTargetActive,
  product,
  onProductChange,
  onOpenProductItem,
  traceHint,
  onCreateProductVersion,
  scenarios = [],
  missionForScenarios,
  onShowScenario,
  onOpenConops,
}: Props) {
  const [newPainPoint, setNewPainPoint] = useState('')
  const [knownPainPointId, setKnownPainPointId] = useState('')
  // Point de friction en cours de résolution (ADR-066) — ouvre
  // PainPointSolutionsModal PAR-DESSUS cette modale : les deux partagent
  // la même classe .modal-backdrop (position fixed, même z-index), donc
  // la seconde se superpose naturellement à l'écran, simplement montée
  // après dans le DOM.
  const [solvingPainPointId, setSolvingPainPointId] = useState<string | null>(null)
  const activity = project.activities.find((a) => a.id === activityId)
  if (!activity) return null

  const actor = project.actors.find((a) => a.id === activity.actorId)

  // Points de friction déjà connus pour cet acteur (sa fiche persona,
  // ADR-055/056), pas encore repris sur cette activité — proposés en
  // sélection plutôt que de devoir retaper un texte déjà utilisé ailleurs
  // pour le même acteur.
  const knownPainPoints = (actor?.painPoints ?? []).filter(
    (kp) => !activity.painPoints.some((p) => sameText(p.text, kp.text)),
  )

  function addPainPoint(text: string) {
    if (!text || !activity) return
    const painPoint: PainPoint = { id: newId('pp'), text }
    onChange({
      ...project,
      activities: project.activities.map((a) =>
        a.id === activity.id ? { ...a, painPoints: [...a.painPoints, painPoint] } : a,
      ),
      // Un point de friction réellement nouveau (jamais vu dans la fiche de
      // cet acteur) l'enrichit au passage — devient à son tour sélectionnable
      // pour les autres activités de cet acteur, y compris dans une autre
      // mission (ADR-056).
      actors:
        actor && !actor.painPoints.some((p) => sameText(p.text, text))
          ? project.actors.map((a) =>
              a.id === actor.id ? { ...a, painPoints: [...a.painPoints, { id: newId('app'), text }] } : a,
            )
          : project.actors,
    })
  }

  function addNewPainPoint() {
    const text = newPainPoint.trim()
    if (!text) return
    addPainPoint(text)
    setNewPainPoint('')
  }

  function addKnownPainPoint() {
    const known = knownPainPoints.find((kp) => kp.id === knownPainPointId)
    if (!known) return
    addPainPoint(known.text)
    setKnownPainPointId('')
  }

  function removePainPoint(id: string) {
    if (!activity) return
    onChange({
      ...project,
      activities: project.activities.map((a) =>
        a.id === activity.id ? { ...a, painPoints: a.painPoints.filter((p) => p.id !== id) } : a,
      ),
    })
  }

  function updateKpiLinks(ids: string[]) {
    if (!activity) return
    onChange({
      ...project,
      activities: project.activities.map((a) => (a.id === activity.id ? { ...a, kpiLinks: ids } : a)),
    })
  }

  // Version du produit (vue CONOPS) : undefined retire le champ (non
  // précisée) plutôt que d'enregistrer une chaîne vide.
  function updateVersion(versionId: string | undefined) {
    if (!activity) return
    const withVersion = (a: Activity): Activity => {
      if (versionId) return { ...a, productVersionId: versionId }
      const { productVersionId: _removed, ...rest } = a
      return rest
    }
    onChange({
      ...project,
      activities: project.activities.map((a) => (a.id === activity.id ? withVersion(a) : a)),
    })
  }

  const phase = project.phases.find((p) => p.id === activity.phaseId)

  // SSS tracées par cette activité, leurs User Stories Gherkin et leurs
  // tests (traceability.ts, même définition que la carte du diagramme et
  // la vue par persona).
  const { specs, userStories, tests } = traceForSpecIds(product, activity.traceLinks)
  const open = (tab: 'specifications' | 'stories' | 'tests', id: string) =>
    onOpenProductItem ? () => onOpenProductItem(tab, id) : undefined
  const emptyTraceMessage =
    traceHint ??
    "Aucune spécification liée pour l'instant — générez-les ou ajoutez-les depuis l'écran Produits, onglet « Spécification et VV »."

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal activity-detail-modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>{activity.name}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>
        <p className="activity-detail-meta">
          {actor?.name ?? '(persona supprimé)'} · {phase?.name ?? '(phase supprimée)'}
        </p>
        {activity.description && <p className="activity-detail-meta">{activity.description}</p>}

        {/* Place de l'activité dans le CONOPS du produit — Cible seulement,
            comme la traçabilité (le filtre « Version » du diagramme s'en
            sert). */}
        {isTargetActive && product && (
          <ProductVersionField
            versions={product.versions}
            value={activity.productVersionId}
            onChange={updateVersion}
            onCreateVersion={onCreateProductVersion}
          />
        )}

        <h3>Points de friction</h3>
        {activity.painPoints.length === 0 ? (
          <p className="actor-warning">Aucun point de friction pour l'instant.</p>
        ) : (
          <ul className="item-list item-list-warning">
            {activity.painPoints.map((p) => {
              const resolvedSpec = p.resolvedBySpecId
                ? product?.specifications.find((s) => s.id === p.resolvedBySpecId)
                : undefined
              return (
                <li key={p.id}>
                  <span>{p.text}</span>
                  {/* Résolu (ADR-066) : la SSS générée fait déjà foi (visible
                      dans "Spécifications liées" ci-dessous via traceLinks) —
                      pas de second bouton "Solutions" qui recréerait une SSS
                      en doublon pour le même point de friction. */}
                  {resolvedSpec ? (
                    <span className="painpoint-resolved-badge" title={resolvedSpec.text}>
                      ✓ résolu ({resolvedSpec.code})
                    </span>
                  ) : (
                    <button type="button" className="painpoint-solve-button" onClick={() => setSolvingPainPointId(p.id)}>
                      💡 Solutions
                    </button>
                  )}
                  <button type="button" className="danger" onClick={() => removePainPoint(p.id)}>
                    supprimer
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {knownPainPoints.length > 0 && (
          <div className="item-add">
            <select value={knownPainPointId} onChange={(e) => setKnownPainPointId(e.target.value)}>
              <option value="">Point de friction déjà connu pour {actor?.name}…</option>
              {knownPainPoints.map((kp) => (
                <option key={kp.id} value={kp.id}>
                  {kp.text}
                </option>
              ))}
            </select>
            <button type="button" onClick={addKnownPainPoint} disabled={!knownPainPointId}>
              Ajouter
            </button>
          </div>
        )}
        <div className="item-add">
          <input
            value={newPainPoint}
            onChange={(e) => setNewPainPoint(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addNewPainPoint()}
            placeholder="Ex. le client attend souvent plusieurs minutes avant d'être servi"
          />
          <button type="button" onClick={addNewPainPoint} disabled={!newPainPoint.trim()}>
            Ajouter
          </button>
        </div>

        <KpiLinksSection product={product} linkedIds={activity.kpiLinks} onChange={updateKpiLinks} />

        {isTargetActive && scenarios.length > 0 && (
          <>
            <h3>Scénarios opérationnels</h3>
            {(() => {
              const passing = scenarios.flatMap((sc) =>
                sc.steps.map((st, i) => ({ sc, st, i })).filter(({ st }) => st.activityId === activity.id),
              )
              if (passing.length === 0) return <p className="actor-warning">Aucun scénario du CONOPS ne passe par cette activité.</p>
              return (
                <ul className="scenario-trace-list">
                  {passing.map(({ sc, st, i }) => (
                    <li key={`${sc.id}-${st.id}`}>
                      <span>
                        <strong>{sc.code}</strong> ({SCENARIO_KIND_LABEL[sc.kind ?? 'nominal']}) « {sc.title?.trim() || 'sans titre'} » — étape {i + 1},{' '}
                        {DECISION_LABEL[effectiveDecision(st, missionForScenarios ?? project)]}
                      </span>
                      {onShowScenario && (
                        <button type="button" onClick={() => onShowScenario(sc.id, i)}>
                          Voir sur la carte
                        </button>
                      )}
                      {onOpenConops && (
                        <button type="button" onClick={() => onOpenConops(sc.id)}>
                          Ouvrir dans le CONOPS
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )
            })()}
          </>
        )}

        <h3>Spécifications liées</h3>
        {specs.length === 0 ? (
          <p className="actor-warning">{emptyTraceMessage}</p>
        ) : (
          <ul className="spec-list">
            {specs.map((s) => (
              <li key={s.id} className="spec-view-card">
                <div className="spec-view-meta">
                  <TraceChip kind="spec" code={s.code} title={s.text} onOpen={open('specifications', s.id)} />
                  <span>{SPEC_TYPE_LABELS[s.type] ?? s.type}</span>
                  <span>{s.status}</span>
                </div>
                <p className="spec-view-text">{s.text}</p>
              </li>
            ))}
          </ul>
        )}

        {specs.length > 0 && (
          <>
            <h3>User Stories liées</h3>
            {userStories.length === 0 ? (
              <p className="actor-warning">
                Aucune User Story pour ces spécifications — générez-les depuis l'écran Produits, onglet « Spécification
                et VV » › « User Stories ».
              </p>
            ) : (
              <ul className="spec-list">
                {userStories.map((us) => {
                  const spec = specs.find((s) => s.id === us.specificationId)
                  const edgeCases = us.scenarios.filter((sc) => sc.edgeCase).length
                  const nominals = us.scenarios.length - edgeCases
                  return (
                    <li key={us.id} className="spec-view-card">
                      <div className="spec-view-meta">
                        <TraceChip kind="story" code={us.code} title={us.title} onOpen={open('stories', us.id)} />
                        <span>{us.title}</span>
                        {spec && <span>— couvre {spec.code}</span>}
                      </div>
                      {(us.asA || us.iWant || us.soThat) && (
                        <p className="spec-view-text">
                          {us.asA && <>En tant que {us.asA}, </>}
                          {us.iWant && <>je veux {us.iWant}</>}
                          {us.soThat && <> afin de {us.soThat}</>}.
                        </p>
                      )}
                      <p className="spec-view-text">
                        {nominals > 1 ? `${nominals} scénarios nominaux` : `${nominals} scénario nominal`} ·{' '}
                        {edgeCases > 1 ? `${edgeCases} cas limites` : `${edgeCases} cas limite`}
                      </p>
                      {us.acceptanceCriteria.length > 0 && (
                        <ul className="acceptance-criteria-list">
                          {us.acceptanceCriteria.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      )}
                      <details className="gherkin-preview">
                        <summary>Gherkin</summary>
                        <pre>{formatUserStoryGherkin(us, spec?.code)}</pre>
                      </details>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}

        {specs.length > 0 && <h3>Tests V&V liés</h3>}
        {specs.length === 0 ? null : tests.length === 0 ? (
          <p className="actor-warning">
            Aucun test lié pour l'instant — générez-les ou ajoutez-les depuis l'écran Produits, onglet « Spécification
            et VV ».
          </p>
        ) : (
          <ul className="spec-list">
            {tests.map((t) => {
              const linkedSpec = specs.find((s) => s.id === t.specificationId)
              const linkedStory = t.userStoryId ? userStories.find((us) => us.id === t.userStoryId) : undefined
              return (
                <li key={t.id} className="spec-view-card">
                  <div className="spec-view-meta">
                    <TraceChip kind="test" code={t.code} title={t.title} onOpen={open('tests', t.id)} />
                    <span>{t.title}</span>
                    {linkedSpec && <span>— vérifie {linkedSpec.code}</span>}
                    {linkedStory && <span>· {linkedStory.code}</span>}
                  </div>
                  {t.preconditions && <p className="spec-view-text">Préconditions : {t.preconditions}</p>}
                  {t.steps.length > 0 && (
                    <table className="test-steps">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Action</th>
                          <th>Résultat attendu</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.steps.map((step, i) => (
                          <tr key={i}>
                            <td>{i + 1}</td>
                            <td>{step.action}</td>
                            <td>{step.expectedResult}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {t.acceptanceCriteria.length > 0 && (
                    <>
                      <p className="spec-view-text">Critères d'acceptation :</p>
                      <ul className="acceptance-criteria-list">
                        {t.acceptanceCriteria.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {solvingPainPointId &&
        (() => {
          const painPoint = activity.painPoints.find((p) => p.id === solvingPainPointId)
          if (!painPoint) return null
          return (
            <PainPointSolutionsModal
              project={project}
              activity={activity}
              painPoint={painPoint}
              onChange={onChange}
              onClose={() => setSolvingPainPointId(null)}
              isTargetActive={isTargetActive}
              product={product}
              onProductChange={onProductChange}
            />
          )
        })()}
    </div>
  )
}
