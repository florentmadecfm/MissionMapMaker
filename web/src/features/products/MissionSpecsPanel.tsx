import { useState } from 'react'
import type { Product, Project, Specification } from '../../api/types'
import { Spinner } from '../../components/Spinner'
import { nextCode } from './codes'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { exportSpecsToExcel } from './exportSpecs'
import { RobotFrameworkExport } from './RobotFrameworkExport'
import type { ProductCollections } from './specPipeline'
import { awaitsSpecification, OUT_OF_PRODUCT } from './productVersions'
import { activityLabel, rowsBySpecOf, SpecificationList } from './SpecificationList'
import { TestScenariosPanel } from './TestScenariosPanel'
import { mergeScoped, type SpecVVItemKind, userStoriesCountLabel, userStoriesCountTitle } from './traceability'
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
  // Modifie la mission elle-même (liens activité ↔ spécification) —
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
// Gherkin et tests V&V du PRODUIT, restreints à ce que trace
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
  // première liaison à une activité (depuis sa carte).
  const [addedSpecIds, setAddedSpecIds] = useState<string[]>([])
  const [exportError, setExportError] = useState<string | null>(null)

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
  const untracedCount = activityRows.filter((r) => awaitsSpecification(r.activity)).length
  const outOfProductCount = activityRows.filter((r) => r.activity.productVersionId === OUT_OF_PRODUCT).length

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

  // Spécifications du produit hors de cette mission (reprises possibles).
  const otherSpecs = draft.specifications.filter((s) => !scopedSpecIds.has(s.id))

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
        <button
          type="button"
          onClick={() => {
            setExportError(null)
            exportSpecsToExcel({
              title: `Spécifications - ${project.name}`,
              scope: `Mission « ${project.name} » (Cible) — produit « ${draft.name} »`,
              ...scoped,
              rowsBySpec,
              versions: draft.versions,
            }).catch((e) => setExportError(String(e)))
          }}
          disabled={scoped.specifications.length === 0}
        >
          Exporter les spécifications (Excel)
        </button>
        <button type="button" onClick={() => onOpenProduct('specifications')}>
          Ouvrir dans le produit
        </button>
        {exportError && <span className="error">{exportError}</span>}
      </div>
      <RobotFrameworkExport
        product={draft}
        missionScope={{ specIds: scoped.specifications.map((s) => s.id), missionName: project.name }}
        disabled={readOnly}
      />

      <nav className="tabs subtabs">
        <button type="button" className={subTab === 'specifications' ? 'active' : ''} onClick={() => setSubTab('specifications')}>
          Spécifications{scoped.specifications.length > 0 ? ` (${scoped.specifications.length})` : ''}
        </button>
        <button
          type="button"
          className={subTab === 'stories' ? 'active' : ''}
          title={userStoriesCountTitle(scoped.userStories)}
          onClick={() => setSubTab('stories')}
        >
          User Stories{userStoriesCountLabel(scoped.userStories)}
        </button>
        <button type="button" className={subTab === 'tests' ? 'active' : ''} onClick={() => setSubTab('tests')}>
          Tests V&V{scoped.testScenarios.length > 0 ? ` (${scoped.testScenarios.length})` : ''}
        </button>
      </nav>

      {/* Visite guidée : lecture seule. Pendant une génération, l'édition
          reste possible : le résultat est fusionné au produit enregistré et
          le brouillon de cet onglet y est rebasé (useProductAutosave). */}
      <fieldset className="mission-specs-body" disabled={readOnly}>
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
              <p className="generate-info">
                Toutes les activités de la Cible ont déjà une spécification liée{outOfProductCount > 0 ? ` (${outOfProductCount} hors produit, sans spécification à générer)` : ''}.
              </p>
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
              linkableRows={activityRows}
              onToggleLink={(row, specId) => toggleTraceLink(row.missionId, row.activity.id, specId)}
            />
            {/* Reprendre une exigence déjà rédigée pour une autre mission du
                produit (ce que permettait la matrice, retirée) : elle
                apparaît ici, il reste à la relier à une activité. */}
            {otherSpecs.length > 0 && (
              <div className="item-add">
                <select
                  aria-label="Reprendre une spécification du produit"
                  value=""
                  onChange={(e) => {
                    const id = e.target.value
                    if (!id) return
                    setAddedSpecIds((prev) => [...prev, id])
                    navigate('specifications', id)
                  }}
                >
                  <option value="">Reprendre une spécification du produit (autre mission)…</option>
                  {otherSpecs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.text.length > 90 ? `${s.text.slice(0, 90)}…` : s.text}
                    </option>
                  ))}
                </select>
              </div>
            )}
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
            onNavigate={navigate}
            productId={draft.id}
            generationLabel={`Mission « ${project.name} »`}
          />
        )}

        {subTab === 'tests' && (
          <TestScenariosPanel
            specifications={scoped.specifications}
            userStories={scoped.userStories}
            testScenarios={scoped.testScenarios}
            onTestScenariosChange={(testScenarios) => updateCollections({ testScenarios })}
            onNavigate={navigate}
            productId={draft.id}
            generationLabel={`Mission « ${project.name} »`}
          />
        )}

      </fieldset>
    </div>
  )
}
