import { useState } from 'react'
import type { Product, Project, Specification } from '../../api/types'
import { Spinner } from '../../components/Spinner'
import { nextCode } from './codes'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { applyProductChanges, type ProductCollections } from './specPipeline'
import { activityLabel, rowsBySpecOf, SpecificationList } from './SpecificationList'
import { TestScenariosPanel } from './TestScenariosPanel'
import { TraceabilityMatrix } from './TraceabilityMatrix'
import { mergeScoped, type SpecVVItemKind } from './traceability'
import { useProductAutosave } from './useProductAutosave'
import { useTraceFocus } from './useTraceFocus'
import { UserStoriesPanel } from './UserStoriesPanel'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

interface Props {
  // La mission ouverte, Actuel + Cible (pas la variante affichée) : la
  // traçabilité porte toujours sur la Cible, quelle que soit la variante
  // affichée par les autres onglets.
  project: Project
  // Produit de la mission (liste du shell, rafraîchie après chaque
  // sauvegarde/génération/import) — null s'il n'est pas (encore) chargé.
  product: Product | null
  productsLoaded: boolean
  // Après chaque sauvegarde du produit depuis cet onglet (rafraîchit la
  // liste du shell).
  onProductSaved: () => void
  // Modifie la mission elle-même (liens de traçabilité de la matrice) —
  // passe par l'état et la sauvegarde automatique du shell, jamais par un
  // enregistrement direct qui serait écrasé par le prochain autosave.
  onProjectChange: (project: Project) => void
  // Lance la chaîne SSS → User Stories → tests sur les activités Cible
  // sans spécification (ProjectShell.runAutoSpecPipeline, bandeau de
  // progression au-dessus des onglets).
  onGenerate: () => void
  generating: boolean
  onCreateTarget: () => void
  creatingTarget: boolean
  // Ouvre le produit (écran Produits › Spécification et VV).
  onOpenProduct: (tab: SpecVVItemKind, itemId?: string) => void
  // Une spécification supprimée ici peut être tracée par d'autres
  // missions du produit : le shell retire aussi leurs liens.
  onSpecRemoved: (specId: string) => void
  // Autres missions rattachées au même produit (affichage).
  otherMissionNames: string[]
  // Visite guidée : rien n'est enregistré (produit de démonstration).
  readOnly?: boolean
}

// Onglet "Spécifications et VV" d'une mission : les SSS, User Stories
// Gherkin, tests V&V et la matrice du PRODUIT, restreints à ce que trace
// la Cible de cette mission — pour travailler les exigences sans quitter la
// mission. Le produit reste la seule source : tout ce qui est modifié ici
// y est enregistré (sauvegarde automatique), visible aussitôt dans l'écran
// Produits et dans les autres missions qui partagent ces éléments.
export function MissionSpecsPanel({
  project,
  product,
  productsLoaded,
  onProductSaved,
  onProjectChange,
  onGenerate,
  generating,
  onCreateTarget,
  creatingTarget,
  onOpenProduct,
  onSpecRemoved,
  otherMissionNames,
  readOnly = false,
}: Props) {
  const { draft, draftRef, update, saving, saveError } = useProductAutosave(product, onProductSaved, !readOnly)
  const { subTab, setSubTab, navigate } = useTraceFocus()
  // Spécifications ajoutées à la main dans cet onglet : pas encore tracées
  // par une activité, elles resteraient sinon invisibles ici jusqu'à leur
  // première case cochée dans la matrice.
  const [addedSpecIds, setAddedSpecIds] = useState<string[]>([])

  if (!project.productId) {
    return (
      <div className="editor">
        <p className="placeholder">
          Cette mission n'est rattachée à aucun produit. Les spécifications, User Stories et tests vivent sur un
          produit : rattachez-la depuis l'écran Produits (onglet Stratégie, « Missions rattachées »).
        </p>
      </div>
    )
  }
  if (!draft) {
    return (
      <div className="editor">
        <p className="placeholder">{productsLoaded ? 'Produit associé introuvable.' : 'Chargement du produit…'}</p>
      </div>
    )
  }
  const target = project.target
  if (!target) {
    return (
      <div className="editor">
        <p className="placeholder">
          Seule la variante Cible est tracée vers le produit « {draft.name} », et cette mission n'en a pas encore.
          Créez-la (copie de l'état Actuel) : la génération des SSS, User Stories et tests se lancera automatiquement.
        </p>
        <button type="button" className="btn-primary" onClick={onCreateTarget} disabled={creatingTarget || readOnly}>
          {creatingTarget ? 'Création…' : '+ Créer la cible'}
        </button>
      </div>
    )
  }

  const activityRows: ActivityRow[] = target.activities.map((activity) => ({
    missionId: project.id,
    missionName: project.name,
    actorName: target.actors.find((a) => a.id === activity.actorId)?.name ?? '',
    activity,
  }))
  const rowsBySpec = rowsBySpecOf(activityRows)
  const untracedCount = activityRows.filter((r) => r.activity.traceLinks.length === 0).length

  // Vue restreinte à la mission : spécifications tracées par sa Cible (ou
  // ajoutées ici), puis leurs User Stories et leurs tests.
  const scopedSpecIds = new Set([...rowsBySpec.keys(), ...addedSpecIds])
  const scoped: ProductCollections = {
    specifications: draft.specifications.filter((s) => scopedSpecIds.has(s.id)),
    userStories: draft.userStories.filter((us) => scopedSpecIds.has(us.specificationId)),
    testScenarios: draft.testScenarios.filter((t) => scopedSpecIds.has(t.specificationId)),
  }

  // Toutes les écritures partent de la version la plus récente du
  // brouillon (draftRef) : une génération ou une frappe a pu le modifier
  // depuis le rendu qui a créé ce gestionnaire.
  function updateCollections(patch: Partial<ProductCollections>) {
    const latest = draftRef.current
    if (!latest) return
    const next: Product = { ...latest }
    if (patch.specifications) next.specifications = mergeScoped(latest.specifications, scoped.specifications, patch.specifications)
    if (patch.userStories) next.userStories = mergeScoped(latest.userStories, scoped.userStories, patch.userStories)
    if (patch.testScenarios) next.testScenarios = mergeScoped(latest.testScenarios, scoped.testScenarios, patch.testScenarios)
    update(next)
  }

  // Résultat d'une génération (onglets User Stories / Tests) : ajouts et
  // remplacements seulement, jamais de suppression — la vue restreinte
  // peut servir de base sans risque pour le reste du produit.
  function applyGenerated(baseline: ProductCollections, computed: ProductCollections) {
    const latest = draftRef.current
    if (latest) update(applyProductChanges(latest, baseline, computed))
  }

  function addSpec() {
    const latest = draftRef.current
    if (!latest) return
    const spec: Specification = {
      id: newId('spec'),
      code: nextCode('SPEC', latest.specifications.map((s) => s.code)),
      type: 'StakeholderNeed',
      text: '',
      status: 'draft',
      priority: 'must',
    }
    setAddedSpecIds((prev) => [...prev, spec.id])
    update({ ...latest, specifications: [...latest.specifications, spec] })
  }

  function updateSpec(id: string, patch: Partial<Specification>) {
    const latest = draftRef.current
    if (!latest) return
    update({ ...latest, specifications: latest.specifications.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  }

  // Suppression dans tout le produit (comme depuis l'écran Produits) : ses
  // User Stories et tests avec elle, ses liens retirés de cette mission
  // (état du shell) et des autres missions du produit (onSpecRemoved).
  function removeSpec(id: string) {
    const latest = draftRef.current
    if (!latest) return
    update({
      ...latest,
      specifications: latest.specifications.filter((s) => s.id !== id),
      userStories: latest.userStories.filter((us) => us.specificationId !== id),
      testScenarios: latest.testScenarios.filter((t) => t.specificationId !== id),
    })
    setAddedSpecIds((prev) => prev.filter((specId) => specId !== id))
    if (target!.activities.some((a) => a.traceLinks.includes(id))) {
      onProjectChange({
        ...project,
        target: {
          ...target!,
          activities: target!.activities.map((a) =>
            a.traceLinks.includes(id) ? { ...a, traceLinks: a.traceLinks.filter((specId) => specId !== id) } : a,
          ),
        },
      })
    }
    onSpecRemoved(id)
  }

  function toggleTraceLink(_missionId: string, activityId: string, specId: string) {
    onProjectChange({
      ...project,
      target: {
        ...target!,
        activities: target!.activities.map((a) => {
          if (a.id !== activityId) return a
          const linked = a.traceLinks.includes(specId)
          return { ...a, traceLinks: linked ? a.traceLinks.filter((x) => x !== specId) : [...a.traceLinks, specId] }
        }),
      },
    })
  }

  const coveredCount = scoped.specifications.filter((s) => scoped.testScenarios.some((t) => t.specificationId === s.id)).length

  return (
    <div className="editor mission-specs">
      <div className="mission-specs-header">
        <p>
          Exigences du produit <strong>« {draft.name} »</strong> tracées par la <strong>Cible</strong> de cette mission
          {otherMissionNames.length > 0 && <> — partagées avec {otherMissionNames.join(', ')}</>}. Toute modification est
          enregistrée dans le produit.
        </p>
        <span className="mission-specs-save" aria-live="polite">
          {readOnly ? 'Démonstration — non enregistré' : saving ? 'Enregistrement…' : saveError ? `Échec : ${saveError}` : ''}
        </span>
        <button type="button" onClick={() => onOpenProduct('specifications')}>
          Ouvrir dans le produit
        </button>
      </div>

      <nav className="tabs subtabs">
        <button type="button" className={subTab === 'specifications' ? 'active' : ''} onClick={() => setSubTab('specifications')}>
          Spécifications{scoped.specifications.length > 0 ? ` (${scoped.specifications.length})` : ''}
        </button>
        <button type="button" className={subTab === 'stories' ? 'active' : ''} onClick={() => setSubTab('stories')}>
          User Stories{scoped.userStories.length > 0 ? ` (${scoped.userStories.length})` : ''}
        </button>
        <button type="button" className={subTab === 'tests' ? 'active' : ''} onClick={() => setSubTab('tests')}>
          Tests V&V{scoped.testScenarios.length > 0 ? ` (${scoped.testScenarios.length})` : ''}
        </button>
        <button type="button" className={subTab === 'matrix' ? 'active' : ''} onClick={() => setSubTab('matrix')}>
          Matrice de traçabilité
          {scoped.specifications.length > 0 ? ` (${coveredCount}/${scoped.specifications.length} couvertes)` : ''}
        </button>
      </nav>

      {/* Pendant la chaîne de génération (qui relit puis enregistre le
          produit à la fin), l'édition est suspendue : une modification faite
          entre-temps serait écrasée par son enregistrement. */}
      <fieldset className="mission-specs-body" disabled={generating || readOnly}>
        {subTab === 'specifications' && (
          <section>
            <div className="nl-actions">
              <button
                type="button"
                className={`btn-primary${generating ? ' btn-loading' : ''}`}
                onClick={onGenerate}
                disabled={generating || untracedCount === 0}
              >
                {generating ? (
                  <>
                    <Spinner /> Génération…
                  </>
                ) : (
                  `Proposer les SSS, User Stories et tests pour les activités Cible sans spécification (IA)${untracedCount > 0 ? ` (${untracedCount})` : ''}`
                )}
              </button>
            </div>
            {untracedCount === 0 && activityRows.length > 0 && (
              <p className="generate-info">Toutes les activités de la Cible ont déjà une spécification liée.</p>
            )}
            {activityRows.length === 0 && <p className="nl-hint">La Cible de cette mission n'a pas encore d'activité.</p>}
            <SpecificationList
              specifications={scoped.specifications}
              allSpecifications={draft.specifications}
              userStories={scoped.userStories}
              testScenarios={scoped.testScenarios}
              rowsBySpec={rowsBySpec}
              onUpdate={updateSpec}
              onRemove={removeSpec}
              onAdd={addSpec}
              onNavigate={navigate}
              emptyMessage="Aucune spécification tracée par la Cible de cette mission pour l'instant."
            />
          </section>
        )}

        {subTab === 'stories' && (
          <UserStoriesPanel
            specifications={scoped.specifications}
            userStories={scoped.userStories}
            testScenarios={scoped.testScenarios}
            activitiesBySpec={
              new Map(
                [...rowsBySpec].map(([specId, rows]) => [specId, rows.map((r) => ({ name: r.activity.name, actorName: r.actorName }))]),
              )
            }
            tracedByLabels={new Map([...rowsBySpec].map(([specId, rows]) => [specId, rows.map(activityLabel)]))}
            onChange={updateCollections}
            onGenerated={applyGenerated}
            onNavigate={navigate}
          />
        )}

        {subTab === 'tests' && (
          <TestScenariosPanel
            specifications={scoped.specifications}
            userStories={scoped.userStories}
            testScenarios={scoped.testScenarios}
            onTestScenariosChange={(testScenarios) => updateCollections({ testScenarios })}
            onGenerated={applyGenerated}
            onNavigate={navigate}
          />
        )}

        {subTab === 'matrix' && (
          <section>
            {/* Colonnes : TOUTES les spécifications du produit, pour pouvoir
                relier une activité de cette mission à une exigence déjà
                rédigée pour une autre mission. */}
            <TraceabilityMatrix
              specifications={draft.specifications}
              userStories={draft.userStories}
              testScenarios={draft.testScenarios}
              activityRows={activityRows}
              onToggle={toggleTraceLink}
              // Une SSS d'une autre mission n'a pas de carte dans cet
              // onglet : elle s'ouvre dans le produit.
              onNavigate={(tab, id) => (scopedSpecIds.has(id) ? navigate(tab, id) : onOpenProduct(tab, id))}
            />
          </section>
        )}
      </fieldset>
    </div>
  )
}
