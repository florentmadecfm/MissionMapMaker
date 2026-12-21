import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleHelp, Redo2, Undo2 } from 'lucide-react'
import {
  ReactFlow,
  Background,
  Controls,
  Panel,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api } from '../../api/client'
import { classifyGenerationError } from '../../api/generationErrors'
import type { Activity, Interaction, Phase, Product, ProductVersion, Project } from '../../api/types'
import type { OpenProductItem } from '../products/traceability'
import {
  ALL_VERSIONS,
  computeCoverage,
  coverageSummary,
  interactionRole,
  versionColor,
  versionColorStyle,
  versionLabel,
} from '../products/productVersions'
import { Spinner } from '../../components/Spinner'
import { generateAndMerge } from '../nl-input/generateUpdate'
import { ActorProfileModal } from '../actor-view/ActorProfileModal'
import { toWorkingProject } from '../project-shell/activeVariant'
import { HeaderMenu } from '../project-shell/HeaderMenu'
import type { DiffFocusTarget, DiffSelection, MissionDiff } from '../project-shell/missionDiff'
import { ActivityDetailModal } from './ActivityDetailModal'
import { dotMarkerId, gradientId, scenarioLinkEdge, toFlowEdge } from './edgeRendering'
import { computeScenarioOverlay, missionScenarios, scenarioCardData } from './scenarioOverlay'
import { DECISION_LABEL, SCENARIO_KIND_LABEL } from '../products/conops'
import { InteractionDetailModal } from './InteractionDetailModal'
import {
  CARD_HEIGHT_ESTIMATE,
  CARD_WIDTH,
  cellTopLeft,
  computeDropTarget,
  computeLayout,
  MAX_OFFSET_X,
  MAX_OFFSET_Y,
  type DropTarget,
  type LayoutEdge,
  type LayoutNode,
} from './layout'
import { nodeTypes } from './nodes'
import { PhaseDetailModal } from './PhaseDetailModal'
import { captureReactFlowPng, exportOffscreenProjectToPng, triggerPngDownload, waitForTransformSettled } from './pngExport'
import { SketchPreviewModal } from './SketchPreviewModal'
import './process-diagram.css'

interface Props {
  project: Project
  onChange: (project: Project) => void
  // Transmis à ActivityDetailModal -> PainPointSolutionsModal — voir ce
  // dernier fichier. false quand omis (onglet Diagramme utilisé hors du
  // contexte Actuel/Cible, ex. tests).
  isTargetActive?: boolean
  // Produit associé à la mission (Project.productId), résolu par
  // ProjectShell.tsx — undefined si aucun produit associé (Phase 3 du plan
  // Produit/Vision/KPI). Transmis à ActivityDetailModal/PhaseDetailModal
  // (section "KPI liés") et à computeLayout (compte de KPI liés du badge).
  product?: Product
  // Persiste le produit mis à jour — transmis à ActivityDetailModal ->
  // PainPointSolutionsModal, qui y ajoute la SSS/le test générés pour un
  // point de friction résolu (specs/tests du produit, voir api/types.ts).
  // Absent quand `product` l'est aussi : pas de garde-fou nécessaire côté
  // appel, PainPointSolutionsModal n'appelle jamais cette fonction sans
  // produit (voir son propre garde-fou).
  onProductChange?: (product: Product) => void
  // Le vrai projet (Actuel + Cible), pour que l'export PNG puisse
  // proposer d'exporter l'autre variante que celle affichée à l'écran —
  // `project` ci-dessus, lui, porte déjà la CIBLE remplacée par l'ACTUEL
  // (ou l'inverse) selon activeVariant côté ProjectShell (voir
  // activeVariant.ts, toWorkingProject). Optionnel : omis, seule la
  // variante affichée est proposée à l'export (ex. tests).
  rootProject?: Project | null
  // Surlignage des différences avec l'autre variante — uniquement fourni
  // depuis VariantComparisonScreen.tsx (voir missionDiff.ts), absent (donc
  // aucun surlignage) partout ailleurs : onglet Diagramme normal, tests...
  diff?: MissionDiff
  // Différence précise sélectionnée depuis la liste détaillée
  // (DiffList.tsx, ADR-082) — surligne CET élément (et estompe le reste)
  // sur ce panneau s'il y existe, absent/no-op sinon (ex. un élément
  // "ajouté" sélectionné ne concerne que le panneau Cible). Sans effet si
  // `diff` lui-même est absent.
  focusedDiff?: DiffFocusTarget | null
  // Ouvre une SSS/User Story/un test dans l'écran Produits (puces de la
  // fiche d'activité) — absent (puces non cliquables) hors de l'onglet
  // Diagramme d'une mission ouverte (ex. vue de comparaison).
  onOpenProductItem?: OpenProductItem
  // Message à afficher dans la fiche d'activité à la place de "aucune
  // spécification liée" quand la traçabilité porte sur une AUTRE variante
  // que celle affichée (vue Actuel d'une mission qui a une Cible).
  traceHint?: string
  // Ouvre la gestion des versions du produit (ProjectShell.tsx) — absent
  // (pas de bouton) hors de l'onglet Diagramme d'une mission ouverte.
  onManageVersions?: () => void
  // Crée une version du produit depuis la fiche d'activité (champ
  // « Version ») — voir ProjectShell.createProductVersion.
  onCreateProductVersion?: (name: string) => Promise<ProductVersion>
  // Scénario opérationnel (CONOPS) à afficher dès l'ouverture — « Voir sur
  // la carte » depuis l'onglet CONOPS du produit. Un nouvel objet relance
  // l'affichage même pour le même scénario.
  initialScenario?: { id: string } | null
  // Ouvre un scénario dans l'onglet CONOPS du produit — absent (pas de
  // bouton) hors de l'onglet Diagramme d'une mission ouverte.
  onOpenConops?: (scenarioId: string) => void
}

// Retrouve le statut de comparaison (ajouté/supprimé/modifié) d'un nœud du
// diagramme, si `diff` en fournit un pour son type — les en-têtes
// d'acteur/phase portent un id préfixé (voir computeLayout, layout.ts),
// contrairement aux cartes d'activité qui gardent l'id métier brut.
function diffStatusForNode(node: LayoutNode, diff: MissionDiff) {
  if (node.type === 'activity') return diff.activities.get(node.id)
  if (node.type === 'actorHeader') return diff.actors.get(node.id.replace(/^actor-header-/, ''))
  if (node.type === 'phaseHeader') return diff.phases.get(node.id.replace(/^phase-header-/, ''))
  return undefined
}

// Traduit une sélection de la liste détaillée (kind + id métier) en id(s)
// de NŒUD React Flow — les en-têtes d'acteur/phase ont un id préfixé (voir
// diffStatusForNode ci-dessus), une interaction n'a pas de "nœud" propre
// mais ses deux extrémités (activités source/cible) en ont. `null` quand
// l'élément désigné n'existe pas DANS CE panneau (ex. une activité
// "ajoutée" sélectionnée depuis la Cible n'a pas d'équivalent côté
// Actuel) : le panneau reste alors inchangé plutôt que de recadrer sur
// rien ou de laisser un id orphelin dans data.diffSelection.
function resolveFocusNodeIds(focusedDiff: DiffFocusTarget | null | undefined, nodes: LayoutNode[], edges: LayoutEdge[]): string[] | null {
  if (!focusedDiff) return null
  const nodeIds = nodes.map((n) => n.id)
  if (focusedDiff.kind === 'activity') {
    return nodeIds.includes(focusedDiff.id) ? [focusedDiff.id] : null
  }
  if (focusedDiff.kind === 'actor') {
    const id = `actor-header-${focusedDiff.id}`
    return nodeIds.includes(id) ? [id] : null
  }
  if (focusedDiff.kind === 'phase') {
    const id = `phase-header-${focusedDiff.id}`
    return nodeIds.includes(id) ? [id] : null
  }
  // interaction : pas de nœud dédié, seulement ses deux extrémités.
  const edge = edges.find((e) => e.id === focusedDiff.id)
  return edge ? [edge.source, edge.target] : null
}

// Doit rester cohérent avec maxTextLength côté serveur
// (internal/service/generate_service.go) et avec la même constante de
// NlInput.tsx : au-delà, la génération est de toute façon rejetée.
const MAX_TEXT_LENGTH = 20000

// Profondeur maximale de l'historique annuler/rétablir du diagramme (voir
// commitChange, ProcessDiagram) — un état complet du projet par entrée,
// bornée pour ne pas accumuler indéfiniment en mémoire sur une longue
// session d'édition.
const MAX_UNDO_HISTORY = 50

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

// Aperçu de dépose ("ombre") pendant le glisser d'une carte. Rendu en
// calque superposé (position CSS absolue, converti coordonnées du
// canevas -> écran via useViewport), plutôt que comme un nœud parmi
// `nodes` : passer un tableau `nodes` qui change à chaque frame du
// glisser cassait le rendu — React Flow resynchronise sa position interne
// sur le tableau contrôlé reçu en prop à chaque rendu, ce qui figeait la
// carte déplacée à sa position statique (calculée par computeLayout, donc
// indépendante du glisser en cours) au lieu de suivre le curseur.
function DropTargetPreview({ cellPosition }: { cellPosition: { x: number; y: number } | null }) {
  const viewport = useViewport()
  if (!cellPosition) return null
  return (
    <div
      className="drop-shadow-card"
      style={{
        position: 'absolute',
        left: viewport.x + cellPosition.x * viewport.zoom,
        top: viewport.y + cellPosition.y * viewport.zoom,
        width: CARD_WIDTH * viewport.zoom,
        height: CARD_HEIGHT_ESTIMATE * viewport.zoom,
      }}
    />
  )
}

// `fitView` (prop sur <ReactFlow>) ne recadre la vue qu'au montage : tant
// que l'onglet reste ouvert (génération d'un complément en langage
// naturel, boutons "+", CRUD dans l'onglet Édition...), le nombre de
// nœuds change mais la vue ne recadre jamais dessus — une activité créée
// hors du cadre actuel semble alors ne "rien changer" au diagramme, alors
// que la donnée a bien été mise à jour (ADR-043). Recadrer explicitement
// via useReactFlow().fitView() dès que le nombre de nœuds change corrige
// ce cas sans perturber le zoom/pan pendant une interaction qui ne change
// pas ce nombre (glisser-déposer, simple relecture...). Rendu comme
// enfant de <ReactFlow>, seul endroit où useReactFlow() est utilisable
// (même contrainte que useViewport() pour DropTargetPreview ci-dessus).
function AutoFitOnChange({ nodeCount }: { nodeCount: number }) {
  const { fitView } = useReactFlow()
  const prevCount = useRef(nodeCount)
  useEffect(() => {
    if (nodeCount !== prevCount.current) {
      fitView({ duration: 300, padding: 0.15 })
      prevCount.current = nodeCount
    }
  }, [nodeCount, fitView])
  return null
}

// Recadre la vue sur l'élément sélectionné depuis la liste détaillée des
// différences (DiffList.tsx, ADR-082) dès que cette sélection change —
// sans quoi rien ne garantit que l'élément désigné (surligné via
// data.diffSelection, voir nodes.tsx/edgeRendering.ts) soit seulement
// visible dans le cadre actuel du diagramme. `nodeIds` vient déjà résolu
// (resolveFocusNodeIds ci-dessus) : ce composant se contente de recadrer,
// jamais de décider QUOI recadrer — même séparation des responsabilités
// qu'AutoFitOnChange juste au-dessus. `null` (rien à recadrer, sélection
// absente ou sans équivalent dans ce panneau) ne fait rien.
function FocusOnDiffSelection({ nodeIds }: { nodeIds: string[] | null }) {
  const { fitView } = useReactFlow()
  const key = nodeIds?.join('|') ?? null
  useEffect(() => {
    if (!nodeIds || nodeIds.length === 0) return
    fitView({ nodes: nodeIds.map((id) => ({ id })), duration: 400, padding: 0.6, maxZoom: 1.2 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}

type ExportVariant = 'current' | 'target'

// Export PNG du diagramme (backlog blueprint #10), avec le choix de la
// variante quand la mission en a une (Actuel seulement, Cible seulement,
// ou les deux — sinon un simple bouton, pas de menu à ouvrir pour une
// seule option). useReactFlow() n'est utilisable qu'à l'intérieur de
// <ReactFlow>, d'où ce composant enfant plutôt qu'un bouton dans l'en-tête
// (hors de cet arbre).
function DownloadPngButton({
  project,
  product,
  isTargetActive,
  rootProject,
  onSketchGenerated,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  // Le diagramme actuellement affiché (variante active) — sert à la fois
  // à l'export PNG technique (projectName) et au sketch IA ci-dessous
  // (noms d'acteurs/phases/activités, voir handleGenerateSketch).
  project: Project
  // Produit associé : la variante exportée hors écran porte les mêmes
  // étiquettes de version et compteurs que celle affichée.
  product?: Product
  isTargetActive: boolean
  // Le vrai projet (Actuel + Cible), voir Props.rootProject ci-dessus —
  // null si non fourni (aucun choix de variante proposé, seule celle
  // affichée à l'écran est exportable).
  rootProject: Project | null
  // Remonte le sketch généré au parent (ProcessDiagram) plutôt que de le
  // télécharger directement d'ici — voir handleGenerateSketch : affiché
  // dans SketchPreviewModal (rendue hors de <ReactFlow>, ce composant-ci
  // vit dedans) avant tout téléchargement, jamais un fichier livré à
  // l'aveugle sans que l'utilisateur ait vu le résultat.
  onSketchGenerated: (dataUrl: string, filename: string) => void
  // Annuler/rétablir (voir commitChange/handleUndo/handleRedo,
  // ProcessDiagram) : l'historique lui-même vit dans le composant parent
  // (partagé avec tous les autres gestes d'édition du diagramme, pas
  // seulement l'export), ce bouton ne fait que déclencher/désactiver.
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}) {
  const { fitView } = useReactFlow()
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sketching, setSketching] = useState(false)
  const [sketchError, setSketchError] = useState<string | null>(null)
  const hasTarget = Boolean(rootProject?.target)
  const projectName = project.name

  // Capture le canevas INTERACTIF déjà affiché à l'écran. Recadre via
  // fitView() (le même mécanisme, déjà fiable, qu'AutoFitOnChange
  // ci-dessus) plutôt que de recalculer soi-même la transformation à
  // partir de getNodesBounds/getViewportForBounds (approche standard de
  // la documentation React Flow) : ces deux fonctions s'appuient sur les
  // dimensions MESURÉES de chaque nœud (node.measured), qui se sont
  // avérées non renseignées pour ce diagramme au moment de l'export
  // (nœuds personnalisés sans dimension fixe déclarée) — bounds calculées
  // à partir de simples points (position x/y), sans tenir compte de la
  // largeur/hauteur réelle des cartes, ce qui sous-évaluait largement le
  // cadrage. fitView(), lui, s'appuie sur la même mesure DOM déjà
  // utilisée pour l'affichage normal du diagramme — donc déjà fiable par
  // construction.
  async function captureLiveCanvas(): Promise<string> {
    const viewportEl = document.querySelector<HTMLElement>('.process-diagram .react-flow__viewport')
    const transformBefore = viewportEl?.style.transform
    await fitView({ padding: 0.1, duration: 0 })
    await waitForTransformSettled(viewportEl, transformBefore)
    // Capture .process-diagram (et non .process-diagram .react-flow) : le
    // <svg><defs> des dégradés/marqueurs de flèches (dotMarkerId/gradientId,
    // edgeRendering.ts) est un FRÈRE de <ReactFlow>, pas un descendant — le
    // capturer est nécessaire pour que les url(#...) référencés par le
    // style des flèches restent résolubles dans le PNG exporté, sans quoi
    // le trait (et le marqueur de départ) devient invisible alors que la
    // pointe de flèche intégrée à React Flow, elle, survit (définie dans
    // son propre <svg>, à l'intérieur de .react-flow).
    const containerEl = document.querySelector<HTMLElement>('.process-diagram')
    if (!containerEl) throw new Error('Diagramme introuvable')
    return captureReactFlowPng(containerEl, viewportEl)
  }

  // La variante demandée est-elle celle actuellement affichée sur le
  // canevas interactif ? Si oui, la capturer directement (plus fidèle,
  // pas de second rendu) ; sinon, la rendre hors-écran (voir
  // exportOffscreenProjectToPng, pngExport.ts) sans jamais toucher à ce
  // qui est affiché à l'utilisateur ni à l'état édité par ProjectShell.
  async function exportOne(variant: ExportVariant) {
    const isLive = (variant === 'target') === isTargetActive
    const dataUrl = isLive
      ? await captureLiveCanvas()
      : await exportOffscreenProjectToPng(toWorkingProject(rootProject as Project, variant), product)
    const suffix = hasTarget ? (variant === 'target' ? ' — cible' : ' — actuel') : ''
    triggerPngDownload(dataUrl, `${projectName || 'diagramme'}${suffix}.png`)
  }

  async function handleExport(selection: ExportVariant | 'both') {
    setExporting(true)
    setError(null)
    try {
      if (selection === 'both') {
        await exportOne('current')
        await exportOne('target')
      } else {
        await exportOne(selection)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setExporting(false)
    }
  }

  // Génération d'image (ADR-073) : illustration "sketch" résumant le
  // diagramme actuellement affiché (variante active uniquement — pas de
  // choix Actuel/Cible/Les deux comme l'export PNG technique ci-dessus,
  // une illustration d'ensemble a moins besoin de cette granularité).
  // Jamais persistée sur le projet — mais affichée (onSketchGenerated,
  // voir SketchPreviewModal) avant tout téléchargement, contrairement à
  // l'export PNG technique ci-dessus qui télécharge directement (c'est
  // déjà un rendu FIDÈLE du diagramme affiché à l'écran, pas besoin d'un
  // second aperçu ; le sketch, lui, est une génération dont le résultat
  // mérite d'être vu avant de l'enregistrer).
  async function handleGenerateSketch() {
    setSketching(true)
    setSketchError(null)
    try {
      const { imageDataUrl } = await api.generateDiagramSketch({
        missionName: project.name,
        actorNames: project.actors.map((a) => a.name),
        phaseNames: [...project.phases].sort((a, b) => a.order - b.order).map((p) => p.name),
        activityNames: project.activities.map((a) => a.name),
      })
      onSketchGenerated(imageDataUrl, `${project.name || 'diagramme'} — sketch.png`)
    } catch (e) {
      setSketchError(String(e))
    } finally {
      setSketching(false)
    }
  }

  return (
    <Panel position="top-right" className="diagram-export-panel">
      <div className="diagram-toolbar-row">
        <button
          type="button"
          className="diagram-history-btn"
          onClick={onUndo}
          disabled={!canUndo}
          title="Annuler (Ctrl+Z)"
          aria-label="Annuler la dernière action du diagramme"
        >
          <Undo2 size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="diagram-history-btn"
          onClick={onRedo}
          disabled={!canRedo}
          title="Rétablir (Ctrl+Maj+Z)"
          aria-label="Rétablir l'action annulée"
        >
          <Redo2 size={14} aria-hidden="true" />
        </button>
        {/* Menu burger unique : regroupe l'export PNG (technique, fidèle au
            diagramme affiché) ET la génération de sketch (illustration IA)
            — deux boutons séparés auparavant, fusionnés ici pour ne garder
            qu'un seul déclencheur dans ce coin du canevas, cohérent avec le
            menu burger des actions fichier (ExportImportMenu.tsx,
            ProjectShell.tsx). */}
        <HeaderMenu triggerClassName="png-export-trigger" triggerLabel="Export du diagramme (PNG) et génération d'un sketch IA">
          {hasTarget ? (
            <>
              <button type="button" onClick={() => handleExport('current')} disabled={exporting}>
                {exporting ? 'Export…' : 'Exporter en PNG — Actuel seulement'}
              </button>
              <button type="button" onClick={() => handleExport('target')} disabled={exporting}>
                {exporting ? 'Export…' : 'Exporter en PNG — Cible seulement'}
              </button>
              <button type="button" onClick={() => handleExport('both')} disabled={exporting}>
                {exporting ? 'Export…' : 'Exporter en PNG — Les deux'}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => handleExport('current')} disabled={exporting}>
              {exporting ? 'Export…' : 'Exporter en PNG'}
            </button>
          )}
          <button type="button" className={sketching ? 'btn-loading' : ''} onClick={handleGenerateSketch} disabled={sketching}>
            {sketching ? (
              <>
                <Spinner /> Génération…
              </>
            ) : (
              'Générer un sketch'
            )}
          </button>
        </HeaderMenu>
      </div>
      {error && <span className="error">{error}</span>}
      {sketchError && <span className="error">{sketchError}</span>}
    </Panel>
  )
}

// Sauvegarde automatique (ProjectShell.tsx) : cet onglet ne persiste plus
// lui-même, il se contente de remonter chaque changement via onChange.
export function ProcessDiagram({
  project,
  onChange,
  isTargetActive = false,
  rootProject = null,
  diff,
  focusedDiff,
  product,
  onProductChange,
  onOpenProductItem,
  traceHint,
  onManageVersions,
  onCreateProductVersion,
  initialScenario = null,
  onOpenConops,
}: Props) {
  // Ensemble des ids de KPI réellement connus du produit lié — computeLayout
  // filtre Activity/Phase.kpiLinks contre cet ensemble pour le compte du
  // badge (jamais la longueur brute, voir layout.ts) : un id qui ne
  // correspond plus à aucun KPI du produit (supprimé entretemps) ne doit
  // pas gonfler artificiellement le compte affiché sur la carte/l'en-tête.
  const validKpiIds = useMemo(() => new Set((product?.kpis ?? []).map((k) => k.id)), [product])
  const { nodes, edges } = useMemo(() => computeLayout(project, validKpiIds, product), [project, validKpiIds, product])
  // Id(s) de nœud correspondant à la différence sélectionnée dans la liste
  // détaillée (DiffList.tsx), résolus pour CE panneau — `null` si absente
  // ou sans équivalent ici (voir resolveFocusNodeIds ci-dessus), auquel
  // cas rien dans ce panneau ne doit changer d'apparence.
  const focusNodeIds = useMemo(() => resolveFocusNodeIds(focusedDiff, nodes, edges), [focusedDiff, nodes, edges])
  // Filtre « Version » (vue CONOPS du produit, productVersions.ts) : sur la
  // Cible d'une mission liée à un produit, ce que le produit prend en
  // charge à la version choisie (ou à toutes), le reste du processus
  // estompé, ses interfaces surlignées. Recalculé à chaque rendu depuis
  // les versions du produit : un renommage ou un réordonnancement se voit
  // aussitôt. '' : désactivé.
  const [versionFilter, setVersionFilter] = useState('')
  const versionsAvailable = isTargetActive && !!product && !diff
  const coverage = useMemo(
    () => (versionsAvailable && product ? computeCoverage(project, product.versions, versionFilter) : null),
    [versionsAvailable, product, project, versionFilter],
  )
  // Scénario opérationnel du CONOPS affiché sur la Cible (scenarioOverlay.ts) :
  // ses activités numérotées dans l'ordre des étapes, avec qui décide, les
  // échanges empruntés renforcés, le reste estompé ; lecture pas à pas.
  // Exclusif du filtre Version : les deux estompent le reste du processus,
  // superposés on ne saurait plus lequel parle.
  const missionId = (rootProject ?? project).id
  const scenarios = useMemo(() => (versionsAvailable ? missionScenarios(product, missionId) : []), [versionsAvailable, product, missionId])
  const [scenarioId, setScenarioId] = useState(initialScenario?.id ?? '')
  const [scenarioStep, setScenarioStep] = useState<number | null>(initialScenario ? 0 : null)
  useEffect(() => {
    if (!initialScenario) return
    setScenarioId(initialScenario.id)
    setScenarioStep(0)
    setVersionFilter('')
  }, [initialScenario])
  const activeScenario = scenarios.find((sc) => sc.id === scenarioId)
  const overlay = useMemo(
    () => (activeScenario ? computeScenarioOverlay(activeScenario, rootProject ?? project, project) : null),
    [activeScenario, rootProject, project],
  )
  function showScenario(id: string, step: number | null = id ? 0 : null) {
    setScenarioId(id)
    setScenarioStep(step)
    if (id) setVersionFilter('')
  }
  // Repère « SCN ×n » des cartes : codes des scénarios qui passent par
  // chaque activité de la Cible (hors scénario affiché).
  const scenarioCodesByActivity = useMemo(() => {
    const byActivity = new Map<string, string[]>()
    for (const sc of scenarios)
      for (const st of sc.steps)
        if (st.activityId && !(byActivity.get(st.activityId) ?? []).includes(sc.code))
          byActivity.set(st.activityId, [...(byActivity.get(st.activityId) ?? []), sc.code])
    return byActivity
  }, [scenarios])
  const scenarioFocusIds = useMemo(() => {
    if (!overlay) return null
    const current = scenarioStep !== null ? overlay.steps[scenarioStep]?.activityId : undefined
    return current ? [current] : [...overlay.stepsByActivity.keys()]
  }, [overlay, scenarioStep])
  // Nœuds effectivement passés à <ReactFlow> ci-dessous : identiques à
  // `nodes` hors comparaison (diff absent) et hors sélection (focusNodeIds
  // absent), sinon chaque nœud concerné reçoit son statut dans
  // `data.diffStatus` et/ou son état de sélection dans `data.diffSelection`
  // (lus par ActivityNode/ActorHeaderNode/PhaseHeaderNode, voir nodes.tsx).
  // `nodes` lui-même reste inchangé : cellTopLeft/computeDropTarget
  // ci-dessous n'ont besoin que de la géométrie, jamais de ces deux-là.
  // Seuls les types de nœud "de contenu" (activité, en-tête d'acteur/de
  // phase) participent à l'effet d'estompage — la grille de repère, la
  // ligne de synthèse des points de friction... restent des éléments de
  // fond, sans rapport avec la comparaison.
  // Repère « SCN ×n » posé sur les cartes (hors scénario affiché).
  const nodesWithCodes = useMemo(
    () =>
      scenarioCodesByActivity.size > 0
        ? nodes.map((n) => (n.type === 'activity' && scenarioCodesByActivity.has(n.id) ? { ...n, data: { ...n.data, scenarioCodes: scenarioCodesByActivity.get(n.id) } } : n))
        : nodes,
    [nodes, scenarioCodesByActivity],
  )
  const decoratedNodes = useMemo(() => {
    const nodes = nodesWithCodes
    if (coverage) {
      return nodes.map((n) =>
        n.type === 'activity'
          ? { ...n, data: { ...n.data, versionStatus: coverage.status.get(n.id), versionName: coverage.versionName.get(n.id) } }
          : n,
      )
    }
    if (!diff && !focusNodeIds) return nodes
    // Une interaction sélectionnée n'a pas de "nœud" propre : ses deux
    // extrémités (focusNodeIds) sont seulement ÉPARGNÉES par l'estompage
    // (spareIds), jamais mises en avant elles-mêmes — c'est la FLÈCHE qui
    // porte le surlignage 'focused' (voir plus bas, edges.map). Pour une
    // activité/un acteur/une phase sélectionné, focusNodeIds désigne au
    // contraire directement le nœud à mettre en avant (focusedIds).
    const spareIds = new Set(focusNodeIds ?? [])
    const focusedIds = focusedDiff?.kind === 'interaction' ? new Set<string>() : spareIds
    return nodes.map((n) => {
      const status = diff ? diffStatusForNode(n, diff) : undefined
      let selection: DiffSelection | undefined
      if (focusNodeIds && (n.type === 'activity' || n.type === 'actorHeader' || n.type === 'phaseHeader')) {
        if (focusedIds.has(n.id)) selection = 'focused'
        else if (!spareIds.has(n.id)) selection = 'dimmed'
      }
      if (!status && !selection) return n
      return {
        ...n,
        data: { ...n.data, ...(status ? { diffStatus: status } : {}), ...(selection ? { diffSelection: selection } : {}) },
      }
    })
  }, [nodesWithCodes, diff, focusNodeIds, focusedDiff, coverage])
  // Scénario affiché : chaque carte reçoit ses numéros d'étape, qui décide
  // et son état (courante, parcourue, estompée).
  const displayNodes = useMemo(
    () => (overlay ? nodes.map((n) => (n.type === 'activity' ? { ...n, data: { ...n.data, scenario: scenarioCardData(overlay, n.id, scenarioStep) } } : n)) : decoratedNodes),
    [overlay, nodes, scenarioStep, decoratedNodes],
  )
  // `<ReactFlow nodes={...}>` DOIT être accompagné d'un onNodesChange dès
  // que le glisser-déposer de nœud est activé (nodesConnectable/draggable
  // ci-dessous) : React Flow suit en interne des informations que ce
  // composant ne connaît pas lui-même (position en cours de glisser avant
  // le lâcher, dimensions mesurées de chaque carte via ResizeObserver...),
  // et sans onNodesChange pour les faire redescendre dans un état React
  // que ce composant contrôle, un rendu déclenché PENDANT un glisser (ex.
  // handleNodeDrag ci-dessous, qui appelle setDragTarget à chaque
  // déplacement) réinjecte le tableau `nodes` tel qu'il était AVANT le
  // geste — désynchronisant le suivi interne de React Flow de ce qui est
  // réellement affiché. Correspond exactement au signalement "le
  // diagramme disparaît, aucune erreur" : les nœuds restent présents dans
  // le DOM (React Flow ne les démonte pas) mais leurs dimensions mesurées
  // ne sont plus fiables, laissant le canevas visuellement vide sans
  // qu'aucune exception ne soit levée (c'est un anti-pattern documenté de
  // la librairie, pas un bug applicatif à proprement parler). `flowNodes`
  // ci-dessous est donc le SEUL tableau passé à <ReactFlow>, synchronisé
  // sur `displayNodes` à chaque changement de la donnée source (l'effet
  // ne se redéclenche pas pendant un glisser, puisque `project` — et donc
  // `displayNodes` — ne change qu'au lâcher, voir handleActivityDrop), et
  // par ailleurs tenu à jour par onNodesChange pour tout ce que React Flow
  // gère lui-même (glisser en cours, sélection, mesure).
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>(displayNodes as unknown as Node[])
  useEffect(() => {
    setFlowNodes(displayNodes as unknown as Node[])
  }, [displayNodes, setFlowNodes])
  // Astuces d'utilisation du diagramme (glisser-déposer, boutons "+"...) :
  // repliées par défaut plutôt qu'un paragraphe dense toujours affiché en
  // haut de l'écran — trouvé lors de l'audit UX/UI (ADR-068), c'était le
  // premier élément vu à chaque ouverture de l'onglet, sur tout projet,
  // même pour un utilisateur qui connaît déjà l'outil.
  const [hintOpen, setHintOpen] = useState(false)
  // Cellule (acteur, phase) visée par le glisser en cours, recalculée à
  // chaque déplacement (onNodeDrag) : sert à afficher un aperçu ("ombre")
  // de l'endroit où la carte atterrirait si on la lâchait maintenant.
  const [dragTarget, setDragTarget] = useState<DropTarget | null>(null)
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null)
  const [selectedPhaseId, setSelectedPhaseId] = useState<string | null>(null)
  const [selectedInteractionId, setSelectedInteractionId] = useState<string | null>(null)
  const [selectedActorProfileId, setSelectedActorProfileId] = useState<string | null>(null)
  // Sketch IA généré (ADR-073) en attente d'aperçu/téléchargement — voir
  // DownloadPngButton.onSketchGenerated et SketchPreviewModal ci-dessous.
  const [sketchPreview, setSketchPreview] = useState<{ dataUrl: string; filename: string } | null>(null)
  const [updateText, setUpdateText] = useState('')
  const [updating, setUpdating] = useState(false)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [updateNotConfigured, setUpdateNotConfigured] = useState(false)
  const [updateRateLimited, setUpdateRateLimited] = useState(false)
  const [updateNoEffect, setUpdateNoEffect] = useState(false)
  // Erreur survenue dans un GESTIONNAIRE D'ÉVÉNEMENT (glisser-déposer,
  // création d'interaction...), donc invisible pour un ErrorBoundary React
  // (qui n'intercepte que les erreurs de RENDU, jamais celles levées dans
  // un event handler) — voir signalement utilisateur "le diagramme
  // disparaît" : sans ce filet, une exception ici serait seulement logguée
  // en console, sans aucun signe visible, ce qui rend le symptôme
  // impossible à diagnostiquer depuis un simple retour utilisateur.
  // Affichée juste au-dessus du canevas (voir plus bas), effacée à la
  // prochaine action réussie plutôt qu'au montage seulement.
  const [actionError, setActionError] = useState<string | null>(null)

  // Annuler/rétablir une action du diagramme — pile locale d'états
  // précédents, indépendante de la sauvegarde automatique (ProjectShell.tsx) :
  // chaque geste d'édition (glisser-déposer, ajout de phase/activité,
  // création d'interaction, modification via une modale de détail...)
  // passe par commitChange ci-dessous plutôt que d'appeler onChange
  // directement, pour être capturé dans l'historique. Bornée
  // (MAX_UNDO_HISTORY) pour ne pas accumuler indéfiniment en mémoire sur
  // une longue session d'édition.
  const [past, setPast] = useState<Project[]>([])
  const [future, setFuture] = useState<Project[]>([])

  // Changer de variante (Actuel/Cible) remplace entièrement `project` par
  // un diagramme sans rapport avec l'historique accumulé jusque-là — sans
  // remonter ProcessDiagram (contrairement à l'ouverture d'un autre
  // projet, qui le fait via key={project.id}, voir ProjectShell.tsx),
  // donc à vider explicitement ici plutôt que de laisser les piles
  // pointer vers la mauvaise variante.
  useEffect(() => {
    setPast([])
    setFuture([])
  }, [isTargetActive])

  function commitChange(next: Project) {
    setPast((p) => [...p, project].slice(-MAX_UNDO_HISTORY))
    setFuture([])
    onChange(next)
  }

  function handleUndo() {
    if (past.length === 0) return
    const previous = past[past.length - 1]
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [project, ...f].slice(0, MAX_UNDO_HISTORY))
    onChange(previous)
  }

  function handleRedo() {
    if (future.length === 0) return
    const next = future[0]
    setFuture((f) => f.slice(1))
    setPast((p) => [...p, project].slice(-MAX_UNDO_HISTORY))
    onChange(next)
  }

  // Raccourcis clavier standards — ignorés si le focus est dans un champ
  // texte (saisie en cours dans une modale de détail, le champ de mise à
  // jour en langage naturel...) : Ctrl/Cmd+Z y doit annuler la frappe
  // elle-même (comportement natif du navigateur), pas une action du
  // diagramme.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      const key = e.key.toLowerCase()
      if (!(e.ctrlKey || e.metaKey) || key !== 'z') return
      e.preventDefault()
      if (e.shiftKey) {
        handleRedo()
      } else {
        handleUndo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, past, future])

  const startColors = useMemo(() => [...new Set(edges.map((e) => e.sourceColor))], [edges])

  const dragTargetPosition = useMemo(
    () => (dragTarget ? cellTopLeft(nodes, dragTarget) : null),
    [dragTarget, nodes],
  )

  // Décrire des ajouts/modifications en langage naturel sans quitter le
  // diagramme : même pipeline que l'onglet "Générer" (generateAndMerge,
  // partagé avec NlInput.tsx — voir generateUpdate.ts), qui fournit au LLM
  // le processus déjà existant en contexte pour qu'il puisse à la fois
  // éviter les doublons ET exprimer de vraies modifications d'activités
  // déjà présentes (renommage, description précisée, changement
  // d'acteur/de phase) plutôt que de rester sans effet faute de savoir ce
  // qui existe déjà (ADR-040).
  async function handleGenerateUpdate() {
    if (!updateText.trim()) return
    setUpdating(true)
    setUpdateError(null)
    setUpdateNotConfigured(false)
    setUpdateRateLimited(false)
    setUpdateNoEffect(false)
    try {
      const { project: updated, changed } = await generateAndMerge(project, updateText)
      if (!changed) {
        // Ébauche vide ou noms d'acteur/phase/activité non reconnus : ne
        // rien changer en silence, sans quoi la demande semble n'avoir
        // simplement pas été prise en compte — voir mergeDraft.ts. Le
        // texte reste dans le champ pour permettre de le reformuler sans
        // tout retaper.
        setUpdateNoEffect(true)
        return
      }
      commitChange(updated)
      setUpdateText('')
    } catch (e) {
      switch (classifyGenerationError(e)) {
        case 'not-configured':
          setUpdateNotConfigured(true)
          break
        case 'rate-limited':
          setUpdateRateLimited(true)
          break
        default:
          setUpdateError(String(e))
      }
    } finally {
      setUpdating(false)
    }
  }

  // Pendant le glisser (avant le lâcher), recalcule en continu la cellule
  // visée pour y afficher un aperçu — voir dropShadowNode ci-dessus et
  // .drop-shadow-card en CSS.
  function handleNodeDrag(_event: unknown, node: Node) {
    const activity = project.activities.find((a) => a.id === node.id)
    if (!activity) return
    setDragTarget(computeDropTarget(project, nodes, node.position, activity.actorId, activity.phaseId))
  }

  // Glisser-déposer une carte d'activité la réassigne à l'acteur/la phase
  // de la cellule où elle a été lâchée (et à la position voulue au sein
  // de la pile de cette cellule, si plusieurs activités s'y trouvent déjà
  // — voir computeDropTarget). Comme pour les autres onglets, remonte par
  // onChange et sera sauvegardé automatiquement (ProjectShell.tsx).
  function handleNodeDragStop(_event: unknown, node: Node) {
    setDragTarget(null)
    setActionError(null)
    const activity = project.activities.find((a) => a.id === node.id)
    if (!activity) return // pas une carte d'activité (les en-têtes ne sont pas déplaçables)

    const target = computeDropTarget(project, nodes, node.position, activity.actorId, activity.phaseId)
    if (!target) return

    // Voir le commentaire sur actionError (déclaration de l'état,
    // ci-dessus) : ce bloc s'exécute dans un gestionnaire d'événement React
    // Flow (onNodeDragStop), jamais intercepté par un ErrorBoundary — une
    // exception non rattrapée ici resterait invisible pour l'utilisateur
    // (juste une ligne en console), ce qui correspond exactement au
    // signalement "le diagramme disparaît sans message".
    try {
      handleActivityDrop(activity, target, node)
    } catch (e) {
      console.error('[Diagramme] erreur pendant le glisser-déposer d\'une activité :', e, {
        activityId: activity.id,
        target,
      })
      setActionError(String(e instanceof Error ? e.message : e))
    }
  }

  function handleActivityDrop(activity: Activity, target: DropTarget, node: Node) {
    const targetSubRow = Math.max(target.subRowIndex, 0)
    const siblings = project.activities
      .filter(
        (a) =>
          a.id !== activity.id &&
          a.actorId === target.actorId &&
          a.phaseId === target.phaseId &&
          Math.max(a.subRow, 0) === targetSubRow,
      )
      .sort((a, b) => a.order - b.order)
    const rawIndex = Math.max(target.subColumnIndex, 0)

    let updatedActivities: Activity[]
    if (rawIndex <= siblings.length) {
      // Dépose au sein (ou juste après) de la pile actuelle des activités
      // de cet acteur dans cette phase (et cette sous-ligne) : réordonne
      // par `order`, comme avant l'ajout des colonnes explicites. `column`
      // est remis à 0 pour repasser en empilement automatique, au cas où
      // cette carte avait une position explicite d'un déplacement
      // précédent. `subRow` est fixé à la sous-ligne visée (0 = ligne
      // principale de l'acteur).
      const sequence = [
        ...siblings.slice(0, rawIndex).map((a) => a.id),
        activity.id,
        ...siblings.slice(rawIndex).map((a) => a.id),
      ]
      const orderById = new Map(sequence.map((id, i) => [id, i]))

      updatedActivities = project.activities.map((a) => {
        if (a.id === activity.id) {
          return {
            ...a,
            actorId: target.actorId,
            phaseId: target.phaseId,
            column: 0,
            subRow: targetSubRow,
            order: orderById.get(a.id) ?? a.order,
          }
        }
        return orderById.has(a.id) ? { ...a, order: orderById.get(a.id) ?? a.order } : a
      })
    } else {
      // Dépose au-delà de ce que l'empilement automatique de cet acteur
      // occuperait dans cette phase (et cette sous-ligne) : l'intention est
      // de s'aligner sur une sous-colonne précise qu'un AUTRE acteur a fait
      // apparaître dans cette phase (voir ADR-020). On fixe une position
      // explicite plutôt que d'insérer dans la pile de cet acteur, qui
      // n'irait de toute façon pas jusque-là.
      updatedActivities = project.activities.map((a) =>
        a.id === activity.id
          ? { ...a, actorId: target.actorId, phaseId: target.phaseId, column: rawIndex, subRow: targetSubRow }
          : a,
      )
    }

    // Décalage fin (ADR-051) : au-delà de la case elle-même (déterminée
    // ci-dessus), l'écart entre le point de dépose réel et la position par
    // défaut de cette case affine la position affichée sans changer la
    // case — computeLayout de la position par défaut (offsetX/Y remis à 0
    // le temps du calcul) sert de référence, plutôt que de dupliquer ici
    // la logique de résolution des sous-colonnes (resolveColumns).
    const zeroed = updatedActivities.map((a) => (a.id === activity.id ? { ...a, offsetX: 0, offsetY: 0 } : a))
    const defaultNode = computeLayout({ ...project, activities: zeroed }).nodes.find((n) => n.id === activity.id)
    const defaultPosition = defaultNode?.position ?? node.position
    const offsetX = Math.min(Math.max(node.position.x - defaultPosition.x, 0), MAX_OFFSET_X)
    const offsetY = Math.min(Math.max(node.position.y - defaultPosition.y, 0), MAX_OFFSET_Y)

    commitChange({
      ...project,
      activities: zeroed.map((a) => (a.id === activity.id ? { ...a, offsetX, offsetY } : a)),
    })
  }

  // Glisser depuis la poignée d'une carte vers celle d'une autre crée
  // directement une interaction entre les deux activités, sans repasser
  // par l'onglet Édition. Le texte "Information échangée" (même valeur
  // par défaut que le bouton "+ Ajouter une interaction" de l'onglet
  // Édition) reste à préciser ensuite — cohérent avec le reste de l'app,
  // qui ne suppose jamais un texte final généré automatiquement. Cliquer
  // sur la flèche fraîchement créée (InteractionDetailModal, voir
  // handleEdgeClick) permet de la nommer sans quitter le diagramme, en
  // plus de l'édition déjà possible dans l'onglet Édition (ADR-049).
  // Les poignées de départ/arrivée réellement utilisées ne sont pas
  // mémorisées : computeLayout choisit le routage (haut/bas ou
  // gauche/droite) à partir de la topologie à chaque rendu, comme pour
  // toute autre interaction du projet.
  function handleConnect(connection: Connection) {
    // Voir le commentaire sur actionError (déclaration de l'état) et sur
    // handleNodeDragStop ci-dessus : même garde, ce gestionnaire n'est pas
    // couvert par un ErrorBoundary.
    setActionError(null)
    try {
      const { source, target } = connection
      if (!source || !target || source === target) return
      const interaction: Interaction = {
        id: newId('int'),
        fromActivityId: source,
        toActivityId: target,
        information: 'Information échangée',
      }
      commitChange({ ...project, interactions: [...project.interactions, interaction] })
    } catch (e) {
      console.error('[Diagramme] erreur pendant la création d\'une interaction :', e, connection)
      setActionError(String(e instanceof Error ? e.message : e))
    }
  }

  // Bouton "+ Phase" de la colonne ajoutée après la dernière phase : même
  // logique que "+ Ajouter une phase" de l'onglet Édition (nom par
  // défaut à préciser ensuite), pour construire le diagramme sans y
  // aller et venir.
  function addPhase() {
    const phase: Phase = {
      id: newId('ph'),
      name: 'Nouvelle phase',
      order: project.phases.length + 1,
      subColumns: 0,
      icon: '',
      kpiLinks: [],
    }
    commitChange({ ...project, phases: [...project.phases, phase] })
  }

  // Bouton "+" en coin de l'en-tête de phase : réserve une sous-colonne
  // supplémentaire pour CETTE phase (voir Phase.subColumns), avant même
  // qu'une activité y soit déposée — sans quoi il n'y aurait nulle part où
  // glisser-déposer une activité pour la faire apparaître.
  function addSubColumnForPhase(phaseId: string) {
    commitChange({
      ...project,
      phases: project.phases.map((p) => (p.id === phaseId ? { ...p, subColumns: Math.max(p.subColumns, 1) + 1 } : p)),
    })
  }

  // Symétrique de addSubColumnForPhase, sur l'axe vertical (voir
  // Actor.subLanes).
  function addSubLaneForActor(actorId: string) {
    commitChange({
      ...project,
      actors: project.actors.map((a) => (a.id === actorId ? { ...a, subLanes: Math.max(a.subLanes, 1) + 1 } : a)),
    })
  }

  // Bouton "+ Activité" de la cellule d'un acteur, même colonne : ajoute
  // une activité pour CET acteur (contrairement à l'onglet Édition, qui
  // prend toujours le premier acteur/la première phase par défaut —
  // ici l'acteur est déjà connu du contexte). Placée dans la première
  // phase par défaut ; à repositionner ensuite par glisser-déposer ou
  // depuis l'onglet Édition, comme toute activité.
  function addActivityForActor(actorId: string) {
    if (project.phases.length === 0) return
    const activity: Activity = {
      id: newId('a'),
      name: 'Nouvelle activité',
      actorId,
      phaseId: project.phases[0].id,
      order: project.activities.length + 1,
      column: 0,
      subRow: 0,
      offsetX: 0,
      offsetY: 0,
      description: '',
      userStories: [],
      traceLinks: [],
      painPoints: [],
      kpiLinks: [],
    }
    commitChange({ ...project, activities: [...project.activities, activity] })
  }

  // Clic sur une carte d'activité : ouvre la consultation de ses
  // spécifications et tests V&V liés (voir ActivityDetailModal). Clic sur
  // un bouton "+" de la colonne d'ajout : crée la phase/l'activité
  // correspondante. Clic sur le bouton "+" en coin d'un en-tête de
  // phase/acteur (voir nodes.tsx) : réserve une sous-colonne/sous-ligne
  // supplémentaire — distingué du reste de l'en-tête via event.target
  // (React Flow ne remonte pas d'identifiant de sous-élément cliqué), qui
  // ouvre désormais sa propre modale de détail (PhaseDetailModal — section
  // "KPI liés", Phase 3 du plan Produit/Vision/KPI ; ActorProfileModal
  // pour un en-tête d'acteur, déjà existant).
  function handleNodeClick(event: React.MouseEvent, node: Node) {
    if (node.type === 'activity') {
      setSelectedActivityId(node.id)
    } else if (node.type === 'addPhase') {
      addPhase()
    } else if (node.type === 'addActivity') {
      addActivityForActor(node.data.actorId as string)
    } else if (node.type === 'phaseHeader') {
      if ((event.target as HTMLElement).closest('.add-subcolumn-button')) {
        addSubColumnForPhase(node.data.phaseId as string)
      } else {
        setSelectedPhaseId(node.data.phaseId as string)
      }
    } else if (node.type === 'actorHeader') {
      if ((event.target as HTMLElement).closest('.add-sublane-button')) {
        addSubLaneForActor(node.data.actorId as string)
      } else {
        setSelectedActorProfileId(node.data.actorId as string)
      }
    } else if (node.type === 'painPointCell') {
      const activityId = (event.target as HTMLElement).closest('[data-activity-id]')?.getAttribute('data-activity-id')
      if (activityId) setSelectedActivityId(activityId)
    }
  }

  // Clic sur une flèche d'interaction : ouvre InteractionDetailModal pour
  // la nommer/renommer directement depuis le diagramme (voir handleConnect
  // ci-dessus, qui ne pose qu'un texte générique à préciser ensuite).
  function handleEdgeClick(_event: React.MouseEvent, edge: Edge) {
    setSelectedInteractionId(edge.id)
  }

  if (project.actors.length === 0 || project.phases.length === 0) {
    return <p className="placeholder">Ajoutez au moins un persona et une phase pour voir le diagramme.</p>
  }

  return (
    <div className="process-diagram-page">
      <header className="editor-header">
        <button
          type="button"
          className="diagram-hint-toggle"
          onClick={() => setHintOpen((v) => !v)}
          aria-expanded={hintOpen}
        >
          <CircleHelp size={14} aria-hidden="true" />
          Comment utiliser ce diagramme
        </button>
      </header>
      {hintOpen && (
        <p className="nl-hint diagram-hint-text">
          Glissez-déposez une carte pour la réassigner, glissez depuis le bord d'une carte vers une autre pour créer
          une interaction (cliquez ensuite sur la flèche pour la nommer), cliquez sur une carte pour consulter ses
          spécifications et tests liés, cliquez sur le nom d'un persona pour ouvrir sa fiche (à propos, bio,
          objectifs, points de friction du métier), utilisez les boutons "+" après la dernière phase pour ajouter
          une phase ou une activité, ou le petit "+" en coin d'un en-tête pour ajouter une colonne (phase) ou une
          ligne (persona) supplémentaire.
        </p>
      )}
      <div className="diagram-nl-update">
        <textarea
          rows={2}
          maxLength={MAX_TEXT_LENGTH}
          placeholder="Décrivez des ajouts ou modifications en langage naturel (ex. « le support escalade aussi les tickets urgents au responsable »)…"
          value={updateText}
          onChange={(e) => setUpdateText(e.target.value)}
        />
        <button
          type="button"
          className={updating ? 'btn-loading' : ''}
          onClick={handleGenerateUpdate}
          disabled={updating || !updateText.trim()}
        >
          {updating ? (
            <>
              <Spinner /> Mise à jour…
            </>
          ) : (
            'Mettre à jour le diagramme'
          )}
        </button>
      </div>
      {updateNotConfigured && (
        <div className="nl-warning">
          Génération indisponible : aucune clé API n'est configurée. Ouvrez <strong>Paramètres</strong> en bas de
          la barre latérale pour en saisir une, ou utilisez l'édition manuelle.
        </div>
      )}
      {updateRateLimited && (
        <div className="nl-warning">
          Le fournisseur LLM limite temporairement le nombre d'appels (429) — réessayez dans quelques instants, ou
          changez de fournisseur depuis <strong>Paramètres</strong> si cela persiste.
        </div>
      )}
      {updateNoEffect && (
        <div className="nl-warning">
          Cette demande n'a entraîné aucun ajout ni modification détectable — reformulez-la en étant plus explicite
          (par ex. en reprenant les noms exacts des personas/phases/activités déjà présents), ou apportez le
          changement manuellement dans l'onglet Édition.
        </div>
      )}
      {updateError && <p className="error">{updateError}</p>}
      {actionError && (
        <div className="nl-warning diagram-action-error">
          Une erreur est survenue pendant la dernière action sur le diagramme (glisser-déposer ou création
          d'interaction) : {actionError} — vos autres modifications restent enregistrées. Réessayez l'action, ou
          signalez ce message si le problème persiste.
          <button type="button" className="diagram-action-error-dismiss" onClick={() => setActionError(null)}>
            Fermer
          </button>
        </div>
      )}
      {versionsAvailable && product && (
        <div className="diagram-version-bar">
          <label>
            Version
            <select
              aria-label="Version du produit affichée"
              value={coverage ? versionFilter : ''}
              onChange={(e) => {
                setVersionFilter(e.target.value)
                if (e.target.value) showScenario('')
              }}
            >
              <option value="">— (tout le processus)</option>
              {product.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {versionLabel(v)}
                </option>
              ))}
              {product.versions.length > 0 && <option value={ALL_VERSIONS}>Toutes les versions</option>}
            </select>
          </label>
          {onManageVersions && (
            <button type="button" onClick={onManageVersions}>
              Gérer les versions…
            </button>
          )}
          {product.versions.length > 0 && (
            <span className="diagram-version-legend" aria-label="Code couleur des versions">
              {product.versions.map((v, i) => (
                <span key={v.id} className="version-chip" style={versionColorStyle(versionColor(i))}>
                  {versionLabel(v)}
                </span>
              ))}
            </span>
          )}
          <span className="diagram-version-summary" aria-live="polite">
            {coverage
              ? coverageSummary(coverage)
              : product.versions.length === 0
                ? 'Créez les versions du produit pour voir ce qu’il prend en charge du processus à chacune.'
                : 'Choisissez une version pour voir ce que le produit prend en charge du processus.'}
          </span>
        </div>
      )}
      {versionsAvailable && product && (
        <div className="diagram-scenario-bar">
          <label>
            Scénario
            <select aria-label="Scénario opérationnel affiché" value={activeScenario?.id ?? ''} onChange={(e) => showScenario(e.target.value)}>
              <option value="">— aucun</option>
              {scenarios.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.code} — {sc.title?.trim() || '(sans titre)'} ({SCENARIO_KIND_LABEL[sc.kind ?? 'nominal']})
                </option>
              ))}
            </select>
          </label>
          {overlay && overlay.steps.length > 0 ? (
            <>
              <button
                type="button"
                aria-label="Étape précédente"
                disabled={(scenarioStep ?? 0) <= 0}
                onClick={() => setScenarioStep((i) => Math.max(0, (i ?? 0) - 1))}
              >
                ◀
              </button>
              <span className="diagram-scenario-position">
                Étape {(scenarioStep ?? 0) + 1} / {overlay.steps.length}
              </span>
              <button
                type="button"
                aria-label="Étape suivante"
                disabled={(scenarioStep ?? 0) >= overlay.steps.length - 1}
                onClick={() => setScenarioStep((i) => Math.min(overlay.steps.length - 1, (i ?? 0) + 1))}
              >
                ▶
              </button>
              {(() => {
                const st = overlay.steps[scenarioStep ?? 0]
                return (
                  <span className="diagram-scenario-caption" aria-live="polite">
                    <strong>{st.actor}</strong> : {st.action} — <em>{DECISION_LABEL[st.decision]}</em>
                    {!st.activityId && <span className="diagram-scenario-offmap"> (étape hors carte)</span>}
                  </span>
                )
              })()}
              {onOpenConops && activeScenario && (
                <button type="button" onClick={() => onOpenConops(activeScenario.id)}>
                  Ouvrir dans le CONOPS
                </button>
              )}
            </>
          ) : (
            <span className="diagram-scenario-summary">
              {overlay
                ? 'Ce scénario n’a pas encore d’étape : complétez-le dans Produit › CONOPS.'
                : scenarios.length > 0
                  ? 'Choisissez un scénario pour suivre son parcours sur la carte, étape par étape.'
                  : 'Aucun scénario opérationnel pour cette mission : créez-en dans Produit › CONOPS.'}
            </span>
          )}
        </div>
      )}
      {overlay && (overlay.offMap.length > 0 || overlay.virtualLinks.length > 0) && (
        <p className="diagram-scenario-notes">
          {overlay.virtualLinks.length > 0 &&
            `${overlay.virtualLinks.length} enchaînement(s) sans échange dessiné sur la carte (en pointillé orangé). `}
          {overlay.offMap.length > 0 &&
            `Hors carte : ${overlay.offMap.map((st) => `étape ${st.number} — ${st.actor} : ${st.action}`).join(' ; ')}.`}
        </p>
      )}
      <div className="process-diagram">
        {/* Défini une fois, référencé par les styles/markers des flèches
            ci-dessus : dégradé par flèche (couleur départ -> arrivée) et un
            marqueur "point de départ" mutualisé par couleur d'acteur. */}
        <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden="true">
          <defs>
            {edges.map((e) => (
              <linearGradient
                key={e.id}
                id={gradientId(e.id)}
                gradientUnits="userSpaceOnUse"
                x1={e.gradient.x1}
                y1={e.gradient.y1}
                x2={e.gradient.x2}
                y2={e.gradient.y2}
              >
                <stop offset="0%" stopColor={e.sourceColor} />
                <stop offset="100%" stopColor={e.targetColor} />
              </linearGradient>
            ))}
            {startColors.map((color) => (
              <marker
                key={color}
                id={dotMarkerId(color)}
                markerWidth={8}
                markerHeight={8}
                refX={4}
                refY={4}
                viewBox="0 0 8 8"
              >
                <circle cx={4} cy={4} r={3.2} fill={color} />
              </marker>
            ))}
          </defs>
        </svg>
        <ReactFlow
          nodes={flowNodes}
          onNodesChange={onNodesChange}
          edges={[
            ...edges.map((e) =>
              toFlowEdge(
                e,
                diff?.interactions.get(e.id),
                focusNodeIds ? (focusedDiff?.kind === 'interaction' && e.id === focusedDiff.id ? 'focused' : 'dimmed') : undefined,
                coverage ? interactionRole(coverage, { id: e.id, fromActivityId: e.source, toActivityId: e.target }) : undefined,
                overlay ? (overlay.pathEdgeIds.has(e.id) ? 'path' : 'outside') : undefined,
              ),
            ),
            ...(overlay ? overlay.virtualLinks.map(scenarioLinkEdge) : []),
          ]}
          nodeTypes={nodeTypes}
          fitView
          nodesConnectable
          elementsSelectable
          panOnScroll
          zoomOnScroll
          // Le zoom minimal par défaut de React Flow (0.5) empêchait
          // fitView() de dézoomer suffisamment pour un diagramme à
          // beaucoup de phases/acteurs — trouvé lors de la vérification de
          // l'export PNG (ADR-072) : la colonne d'acteurs se retrouvait
          // partiellement hors du cadre visible (masquée par l'overflow du
          // conteneur), y compris dans la vue interactive normale, pas
          // seulement à l'export.
          minZoom={0.1}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          onNodeClick={handleNodeClick}
          onEdgeClick={handleEdgeClick}
        >
          <Background gap={24} />
          <Controls showInteractive={false} />
          <DropTargetPreview cellPosition={dragTargetPosition} />
          <AutoFitOnChange nodeCount={nodes.length} />
          <FocusOnDiffSelection nodeIds={focusNodeIds ?? scenarioFocusIds} />
          <DownloadPngButton
            project={project}
            product={product}
            isTargetActive={isTargetActive}
            rootProject={rootProject}
            onSketchGenerated={(dataUrl, filename) => setSketchPreview({ dataUrl, filename })}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        </ReactFlow>
      </div>
      {selectedActivityId && (
        <ActivityDetailModal
          project={project}
          activityId={selectedActivityId}
          onChange={commitChange}
          onClose={() => setSelectedActivityId(null)}
          isTargetActive={isTargetActive}
          product={product}
          onProductChange={onProductChange}
          onOpenProductItem={onOpenProductItem}
          traceHint={traceHint}
          onCreateProductVersion={onCreateProductVersion}
          scenarios={scenarios}
          missionForScenarios={rootProject ?? project}
          onShowScenario={(id, step) => {
            setSelectedActivityId(null)
            showScenario(id, step)
          }}
          onOpenConops={onOpenConops}
        />
      )}
      {selectedPhaseId && (
        <PhaseDetailModal
          project={project}
          phaseId={selectedPhaseId}
          onChange={commitChange}
          onClose={() => setSelectedPhaseId(null)}
          product={product}
        />
      )}
      {selectedInteractionId && (
        <InteractionDetailModal
          project={project}
          interactionId={selectedInteractionId}
          onChange={commitChange}
          onClose={() => setSelectedInteractionId(null)}
        />
      )}
      {selectedActorProfileId && (
        <ActorProfileModal
          project={project}
          actorId={selectedActorProfileId}
          onChange={commitChange}
          onClose={() => setSelectedActorProfileId(null)}
        />
      )}
      {sketchPreview && (
        <SketchPreviewModal
          dataUrl={sketchPreview.dataUrl}
          filename={sketchPreview.filename}
          onClose={() => setSketchPreview(null)}
        />
      )}
    </div>
  )
}
