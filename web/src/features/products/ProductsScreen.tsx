import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Maximize2, Menu } from 'lucide-react'
import { api, ConflictError, normalizeProduct } from '../../api/client'
import type { ConopsSource, Product, ProductKpi, Project, ProjectSummary } from '../../api/types'
import { rebaseOnGeneration, useSpecGeneration } from './specGeneration'
import { buildKpiTree, excludeSelfAndDescendants } from './kpiTree'
import { KpiMissionImpact } from './KpiMissionImpact'
import { KpiTreeDiagram } from './KpiTreeDiagram'
import type { SubTab as SpecVVSubTab } from './ProductSpecVVPanel'
import { ProductSpecVVPanel } from './ProductSpecVVPanel'
import { VisionRefinementModal } from './VisionRefinementModal'
import { ProductVersionsEditor } from './ProductVersionsEditor'
import { ConopsPanel } from './ConopsPanel'
import { ConopsScenarios } from './ConopsScenarios'
import { buildConops, conopsChecklist, fallenAlert, retainedScenarios, revealedNeeds, statedHypotheses, treatByScenario } from './conops'
import { journeyStatus, type JourneyStep } from './journey'
import type { QueueItem } from './aiQueue'

const JOURNEY_MODE_KEY = 'mmm-journey-mode'
import { CartographierStep, itemsOf, JourneyNav, StepFooter, StepIntro, type CartoMode, type MissionsAdmin, type MissionWorkspace } from './ProductJourney'
import type { SpecVVItemKind } from './traceability'
import { EprouverStep } from './EprouverStep'
import { RevealedNeeds } from './RevealedNeeds'
import { CadragePanel } from './CadragePanel'
import { clearVersionFromProject, versionUsage } from './productVersions'
import { loadMissions } from './versionMissions'
import { useLinkedMissions } from './useLinkedMissions'
import { acceptTarget, isTargetPending, markTargetPending, targetFromProposal, targetProposalContext } from './conopsTarget'
import { runAutopilot, targetLauncher, type AutopilotStage, type StageResult } from './conopsAutopilot'
import { AI_CONCURRENCY, createLimiter } from './pool'
import { applyBrief, mapBriefMissions, mapsStageResult, missionMapText, unplacedComments, withMappedMissions, type BriefMission } from './conopsBrief'
import { aiErrorMessage } from './aiErrors'
import { roleOf, setRole, withoutRole, withRoles } from './conopsEssentials'
import { acceptProposals } from './aiQueue'
import { nb } from './conopsShared'
import { generateAndMerge } from '../nl-input/generateUpdate'
import { AiAssistantBar } from './AiAssistantBar'
import { LegacyImportModal } from './LegacyImportModal'
import { ExpressJourney } from './ExpressJourney'
import { HeaderMenu } from '../project-shell/HeaderMenu'

const ALERT_STEPS: JourneyStep[] = ['cadrer', 'eprouver', 'rediger']

// Étape du parcours CONOPS du produit (journey.ts) — remplace les anciens
// onglets Stratégie / Spécification et VV / CONOPS.
export type ProductTab = JourneyStep

interface Props {
  // Tenu à jour par ProjectShell.tsx (rafraîchi après chaque création/
  // sauvegarde/suppression de produit) — même patron que `actors` pour
  // ActorMissionsScreen.tsx (ADR-041/046). null tant que le premier
  // chargement n'a pas répondu.
  products: Product[] | null
  error: string | null
  onProductsChanged: () => void
  // Missions déjà connues du shell (résumés), pour lister celles
  // rattachées au produit sélectionné sans requête dédiée, et proposer
  // d'en lier de nouvelles (voir handleLinkMission).
  missions: ProjectSummary[]
  // `target` : ouvre la mission sur sa variante Cible (lien depuis une
  // activité tracée, voir ProductSpecVVPanel.tsx).
  onOpenMission: (projectId: string, options?: { target?: boolean; scenarioId?: string }) => void
  // Rafraîchit `missions` (ProjectShell.refreshList) après avoir lié une
  // mission à ce produit — distinct de onProductsChanged, qui ne
  // recharge que les produits. Aussi transmis à ProductSpecVVPanel.tsx,
  // qui sauvegarde directement une mission (toggle de la matrice,
  // génération) sans passer par le reste de cet écran.
  onMissionsChanged: () => void
  // Onglet à présélectionner (visite guidée, WelcomeTour.tsx) — undefined
  // en usage normal, où la sélection reste pilotée uniquement par les
  // clics. Un effet ci-dessous l'applique dès qu'il change.
  initialTab?: ProductTab
  initialSpecSubTab?: SpecVVSubTab
  // Produit à sélectionner à l'ouverture de l'écran — "Voir dans le
  // produit" du bandeau de génération automatique des SSS/User Stories/
  // tests d'une mission (ProjectShell.tsx). undefined en usage normal.
  focusProductId?: string
  // Élément à montrer dans "Spécification et VV" (puce cliquée dans la
  // mission map) — voir ProductSpecVVPanel.forcedFocusId.
  initialSpecFocusId?: string
  // Scénario opérationnel à mettre en évidence dans l'onglet CONOPS
  // (« Ouvrir dans le CONOPS » depuis le diagramme d'une mission).
  initialConopsScenarioId?: string
  // Mission à ouvrir dans Cartographier (onglet de la mission, sous-onglet)
  // — une mission rattachée s'ouvre dans le parcours (ProjectShell).
  initialCarto?: { productId: string; missionId: string; mode: CartoMode }
  // Diagramme et Édition d'une mission rendus dans l'étape Cartographier
  // (fournis par ProjectShell) ; absent pendant la visite guidée.
  missionWorkspace?: MissionWorkspace
  // Missions à afficher directement dans ProductSpecVVPanel sans passer
  // par l'API (visite guidée, ProjectShell.tsx) — voir le commentaire sur
  // ce même nom de prop dans ProductSpecVVPanel.tsx. undefined en usage
  // normal.
  demoMissionProjects?: Project[]
}

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

function emptyKpi(): ProductKpi {
  return { id: newId('kpi'), name: '' }
}

// Délai d'inactivité avant sauvegarde automatique — même valeur et même
// mécanisme que ProjectShell.tsx (dirtyRef/savingRef/runSave).
const AUTOSAVE_DEBOUNCE_MS = 900
// Lot J2 : le temps de traiter plusieurs objections d'affilée avant que
// l'IA ne rédige leurs fiches, en une seule demande.
const DETAILS_BATCH_MS = 1200

// Écran indépendant de tout projet ouvert (voir ProjectShell.tsx, état
// `view`) : un produit à la fois (sélectionné depuis un dropdown en
// en-tête, pas une liste master-detail — retour utilisateur : la liste
// prenait une colonne entière pour peu d'usage), pour définir vision/
// différenciateurs/piliers stratégiques/KPI. Sauvegarde automatique
// débouncée (retour utilisateur : des ajouts manuels de différenciateurs/
// piliers/KPI se perdaient silencieusement si l'utilisateur oubliait de
// cliquer sur "Enregistrer" avant de changer de produit ou de recharger
// la page) — même mécanisme que l'éditeur de mission (dirtyRef/savingRef/
// runSave ci-dessous). Plus de bouton "Enregistrer" (demande utilisateur) :
// la sauvegarde automatique est la seule façon de persister, et suffit.
export function ProductsScreen({
  products,
  error,
  onProductsChanged,
  missions,
  onOpenMission,
  onMissionsChanged,
  initialTab,
  initialSpecSubTab,
  focusProductId,
  initialSpecFocusId,
  initialConopsScenarioId,
  initialCarto,
  missionWorkspace,
  demoMissionProjects,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Product | null>(null)
  // Bascule Stratégie (contenu historique : vision, différenciateurs,
  // piliers, KPI, missions rattachées) / Spécification et VV (déplacé
  // depuis l'onglet Spécifications d'une mission, ProductSpecVVPanel.tsx)
  // — 'strategie' par défaut, le cas d'usage le plus courant.
  const [productTab, setProductTab] = useState<ProductTab>('cadrer')
  // Mode Express (audit « simplifier ») par défaut : Décrire → Vérifier →
  // Exporter ; le parcours en 6 étapes est le mode Expert (choix gardé dans
  // le navigateur). Aller voir une étape depuis l'Express l'ouvre pour la
  // session, avec un retour à l'Express.
  const [journeyMode, setJourneyModeState] = useState<'express' | 'expert'>(() => {
    try {
      return localStorage.getItem(JOURNEY_MODE_KEY) === 'expert' ? 'expert' : 'express'
    } catch {
      return 'express'
    }
  })
  const [expertVisit, setExpertVisit] = useState(false)
  const setJourneyMode = (mode: 'express' | 'expert') => {
    setJourneyModeState(mode)
    setExpertVisit(false)
    try {
      localStorage.setItem(JOURNEY_MODE_KEY, mode)
    } catch {
      // Stockage indisponible : le choix vaut pour cette page.
    }
  }
  // Sous-onglets de l'étape Cadrer : le cadrage du CONOPS (problème,
  // périmètre, hypothèses, risques) et la stratégie produit (vision,
  // différenciateurs, piliers, versions, KPI). La visite guidée montre le
  // cadrage (lot C : visite réécrite sur le parcours).
  const [cadrerTab, setCadrerTab] = useState<'cadrage' | 'strategie'>('cadrage')
  // Sous-menu de l'étape Cartographier : vue d'ensemble des missions, ou
  // diagramme / édition d'une mission sans quitter le parcours.
  const [cartoMode, setCartoMode] = useState<CartoMode>('map')
  const [cartoMissionId, setCartoMissionId] = useState<string | null>(null)
  // Retours du diagramme vers le parcours (« Ouvrir dans le CONOPS »,
  // puce SSS) : changement d'étape et élément à montrer, ici même.
  const [localScenarioFocus, setLocalScenarioFocus] = useState<string | undefined>(undefined)
  const [localSpecFocus, setLocalSpecFocus] = useState<{ subTab: SpecVVItemKind; itemId: string } | null>(null)
  const [newName, setNewName] = useState('')
  const [creatingOpen, setCreatingOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [newDifferentiator, setNewDifferentiator] = useState('')
  const [newPillar, setNewPillar] = useState('')
  // Phase 2 du plan Produit/Vision/KPI : mode de la modale de génération
  // assistée actuellement ouverte, ou null si fermée — voir
  // VisionRefinementModal.tsx (2 modes dans le même composant).
  const [aiModalMode, setAiModalMode] = useState<'vision' | 'kpis' | null>(null)
  // Liaison d'une mission déjà existante à ce produit — voir
  // handleLinkMission ci-dessous.
  // Id de la mission en cours de rattachement (bouton « Rattacher » par
  // ligne du panneau « Missions du produit »).
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [linkError, setLinkError] = useState<string | null>(null)
  // Id de la mission en cours de déliaison (handleUnlinkMission) — bouton
  // par ligne plutôt qu'un état global, pour ne désactiver que celui sur
  // lequel l'utilisateur vient de cliquer.
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null)
  // Id du KPI brièvement mis en surbrillance après un clic dans
  // KpiTreeDiagram.tsx (voir handleSelectKpi) — retiré après un court
  // délai, pas un état de sélection persistant.
  const [highlightedKpiId, setHighlightedKpiId] = useState<string | null>(null)
  // Bascule Configuration/Graphe/Valeur des missions de la section KPI
  // (retour utilisateur : un onglet dédié plutôt que le graphe affiché en
  // permanence au-dessus des cartes) — 'config' par défaut, l'édition
  // reste le cas d'usage principal. 'impact'
  // (angle "Missions → Produit", plan Produit/KPI/Missions) charge à la
  // demande les projets complets des missions rattachées — voir l'effet
  // ci-dessous.
  const [kpiView, setKpiView] = useState<'config' | 'graph' | 'impact'>('config')
  // Vue agrandie du graphe (retour utilisateur : voir tous les KPI d'un
  // coup, sans être limité à la largeur de la colonne principale) — une
  // modale plutôt qu'un panneau intégré, sur le modèle déjà établi
  // ailleurs dans l'app (.modal-backdrop/.modal).
  const [kpiTreeExpanded, setKpiTreeExpanded] = useState(false)
  // Sauvegarde automatique (voir AUTOSAVE_DEBOUNCE_MS/runSave ci-dessous) :
  // même triplet de refs que ProjectShell.tsx (dirtyRef/savingRef +
  // draftRef pour que runSave lise toujours la dernière valeur, jamais
  // une fermeture périmée d'un déclenchement différé).
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const draftRef = useRef<Product | null>(null)
  draftRef.current = draft
  // Lot E1 : produit enregistré ailleurs depuis sa lecture — la sauvegarde
  // automatique attend que l'utilisateur choisisse (recharger ou garder).
  const [productConflict, setProductConflict] = useState<Product | null>(null)
  const productConflictRef = useRef<Product | null>(null)
  productConflictRef.current = productConflict
  useEffect(() => {
    setProductConflict(null)
  }, [selectedId])
  function reloadConflictedProduct() {
    if (!productConflict) return
    dirtyRef.current = false
    setDraft(productConflict)
    setSaveError(null)
    setProductConflict(null)
    onProductsChanged()
  }
  async function keepMyProduct() {
    const mine = draftRef.current
    if (!mine) return
    try {
      const saved = await api.saveProduct(mine, { force: true })
      setDraft(saved)
      setProductConflict(null)
      setSaveError(null)
      setSavedAt(new Date().toLocaleTimeString())
      onProductsChanged()
    } catch (e) {
      setSaveError(String(e))
    }
  }

  useEffect(() => {
    if (!products) return
    setSelectedId((current) => (current && products.some((p) => p.id === current) ? current : products[0]?.id ?? null))
  }, [products])

  // Déclaré APRÈS l'effet ci-dessus (même rendu de montage) : il a le
  // dernier mot sur la sélection par défaut (premier produit de la liste).
  useEffect(() => {
    if (focusProductId) setSelectedId(focusProductId)
  }, [focusProductId])

  // Applique l'onglet présélectionné demandé par le parent (visite
  // guidée, ProjectShell.tsx) — se redéclenche à chaque changement plutôt
  // qu'au montage seul.
  useEffect(() => {
    if (initialTab) setProductTab(initialTab)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab])
  // Lien vers un scénario précis (depuis une mission) : l'étape s'ouvre
  // en mode Expert pour la session.
  useEffect(() => {
    if (initialConopsScenarioId) setExpertVisit(true)
  }, [initialConopsScenarioId])

  // Cartographier : la mission éditée (celle choisie, sinon la première du
  // produit) est chargée dans l'espace de travail du shell à l'ouverture
  // du sous-menu Diagramme ou Édition.
  // Visite guidée : la mission de démonstration n'est pas enregistrée,
  // donc absente de la liste du shell — ses onglets viennent d'elle.
  const productMissionIds = demoMissionProjects
    ? demoMissionProjects.map((m) => m.id)
    : missions.filter((m) => m.productId === selectedId).map((m) => m.id)
  const cartoTargetId = cartoMissionId && productMissionIds.includes(cartoMissionId) ? cartoMissionId : (productMissionIds[0] ?? null)
  const workspaceLoadedId = missionWorkspace?.loadedId ?? null
  useEffect(() => {
    if (!missionWorkspace || productTab !== 'cartographier' || !cartoTargetId) return
    if (workspaceLoadedId !== cartoTargetId) void missionWorkspace.load(cartoTargetId)
    // missionWorkspace : nouvel objet à chaque rendu du shell ; seuls la
    // mission visée et le mode comptent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceLoadedId, cartoTargetId, cartoMode, productTab])
  // Entrée sur une mission précise (initialCarto) : appliquée une fois le
  // bon produit sélectionné — le changement de produit remet sinon
  // Cartographier sur la Carte de sa première mission.
  const pendingCarto = useRef<{ productId: string; missionId: string; mode: CartoMode } | null>(null)
  useEffect(() => {
    if (!initialCarto) return
    setProductTab('cartographier')
    if (initialCarto.productId === selectedId) {
      setCartoMissionId(initialCarto.missionId)
      setCartoMode(initialCarto.mode)
    } else {
      pendingCarto.current = initialCarto
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCarto])
  useEffect(() => {
    const pending = pendingCarto.current
    if (pending && pending.productId === selectedId) {
      pendingCarto.current = null
      setCartoMissionId(pending.missionId)
      setCartoMode(pending.mode)
      return
    }
    setCartoMode('map')
    setCartoMissionId(null)
  }, [selectedId])
  useEffect(() => {
    if (productTab !== 'scenariser') setLocalScenarioFocus(undefined)
    if (productTab !== 'exiger') setLocalSpecFocus(null)
  }, [productTab])

  // Le brouillon local se resynchronise avec le produit sélectionné à
  // chaque rafraîchissement de `products` (ex. juste après la création
  // d'un produit — sa sélection peut précéder l'arrivée de la liste
  // rafraîchie, voir handleCreate — ou après une sauvegarde, voir
  // runSave) : sans ça, le brouillon resterait vide/périmé tant que
  // `selectedId` lui-même ne change pas. En revanche, savedAt/saveError
  // ne sont réinitialisés QUE quand la SÉLECTION elle-même change (suivi
  // via ce ref) — pas à chaque rafraîchissement de `products` — sans quoi
  // le rafraîchissement déclenché par runSave lui-même effacerait le
  // message "Enregistré à ..." qu'il vient tout juste d'afficher.
  //
  // Le resync lui-même est sauté si le brouillon est actuellement modifié
  // (dirtyRef) ou en cours d'envoi (savingRef) ET que la sélection n'a
  // pas changé : `products` vient d'un rafraîchissement en masse
  // asynchrone (onProductsChanged, après chaque runSave) qui peut arriver
  // légèrement après la frappe la plus récente de l'utilisateur — sans ce
  // garde-fou, ce resync écraserait cette frappe avec une version du
  // produit déjà périmée. runSave applique lui-même la version
  // fraîchement enregistrée dès la réponse du serveur (setDraft(saved)),
  // ce garde-fou ne fait qu'éviter qu'un resync concurrent la court-circuite.
  const lastSelectedIdRef = useRef<string | null>(null)
  // Sans bouton "Enregistrer", la sauvegarde automatique est la seule voie :
  // une modification encore en attente de son délai (moins d'une seconde)
  // est envoyée tout de suite quand on change de produit ou qu'on quitte
  // l'écran, plutôt que perdue avec le brouillon.
  // Génération terminée sur le produit affiché (exécutée par le shell, elle
  // a pu être lancée d'un autre écran) : des modifications non encore
  // enregistrées du brouillon sont rebasées sur son résultat plutôt que de
  // l'écraser au prochain enregistrement (voir rebaseOnGeneration).
  const { subscribe: subscribeToGeneration } = useSpecGeneration()
  useEffect(
    () =>
      subscribeToGeneration((event) => {
        const current = draftRef.current
        if (!current || current.id !== event.productId) return
        if (!dirtyRef.current && !savingRef.current) return
        dirtyRef.current = true
        setDraft((d) => (d && d.id === event.productId ? rebaseOnGeneration(d, event.before, event.after) : d))
      }),
    [subscribeToGeneration],
  )

  function flushPendingDraft() {
    const pending = draftRef.current
    if (!dirtyRef.current || savingRef.current || !pending || pending.name.trim() === '') return
    dirtyRef.current = false
    api.saveProduct(pending).then(
      () => onProductsChanged(),
      () => undefined,
    )
  }
  useEffect(
    () => () => flushPendingDraft(),
    // Au démontage seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  useEffect(() => {
    const selectionChanged = lastSelectedIdRef.current !== selectedId
    if (selectionChanged) {
      flushPendingDraft()
      lastSelectedIdRef.current = selectedId
      setSaveError(null)
      setSavedAt(null)
      dirtyRef.current = false
    }
    if (selectionChanged || (!dirtyRef.current && !savingRef.current)) {
      const selected = products?.find((p) => p.id === selectedId) ?? null
      setDraft(selected)
    }
    // flushPendingDraft ne lit que des refs (aucune valeur périmée possible) :
    // le resync ne dépend que de la sélection et de la liste.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, products])

  // Import d'une ancienne version (LegacyImportModal).
  const [legacyOpen, setLegacyOpen] = useState(false)
  // Avant d'importer dans le produit ouvert : ses modifications en attente
  // partent d'abord (l'import repart de la version enregistrée).
  async function settleDraft(productId: string) {
    for (let i = 0; i < 50 && draftRef.current?.id === productId && (dirtyRef.current || savingRef.current); i++) {
      if (dirtyRef.current && !savingRef.current) await runSave()
      else await new Promise((resolve) => window.setTimeout(resolve, 100))
    }
  }

  async function handleCreate() {
    if (!newName.trim()) return
    setCreating(true)
    setCreateError(null)
    try {
      const created = await api.createProduct(newName.trim())
      setNewName('')
      setCreatingOpen(false)
      onProductsChanged()
      setSelectedId(created.id)
    } catch (e) {
      setCreateError(String(e))
    } finally {
      setCreating(false)
    }
  }

  // Sauvegarde effective — appelée automatiquement par l'effet de
  // debounce ci-dessous.
  // N'utilise jamais `draft` capturé par une fermeture (qui pourrait être
  // périmé au moment où un déclenchement différé se produit), toujours
  // draftRef.current. dirtyRef/savingRef : même garde double que
  // ProjectShell.runSave (pas de sauvegarde si rien de neuf, pas deux
  // sauvegardes en vol à la fois — une modification arrivée pendant
  // l'envoi est reprise juste après plutôt que perdue).
  async function runSave() {
    const current = draftRef.current
    if (!current || !dirtyRef.current || savingRef.current || productConflictRef.current) return
    // Nom vidé par l'utilisateur (voir l'input dans le rendu ci-dessous,
    // et le message d'erreur inline déjà affiché tant qu'il l'est) :
    // n'envoie rien plutôt que de laisser le serveur rejeter (name is
    // required, Product.Validate) à chaque frappe intermédiaire pendant
    // que l'utilisateur retape un nom — dirtyRef reste true, l'effet de
    // debounce se redéclenchera de lui-même au prochain changement de
    // `draft` (ex. une lettre retapée), aucune boucle de nouvelle tentative
    // nécessaire ici puisque rien n'a été perdu ni envoyé.
    if (current.name.trim() === '') return
    savingRef.current = true
    dirtyRef.current = false
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await api.saveProduct(current)
      // Ne remplace le brouillon par la réponse que s'il n'a pas bougé
      // pendant l'envoi (comme ProjectShell.runSave) : une frappe arrivée
      // entre-temps était sinon effacée de l'écran, puis du serveur par la
      // reprise ci-dessous (échec intermittent de conops.spec). Le serveur
      // n'oppose pas de conflit à un onglet qui enchaîne ses propres
      // sauvegardes, même avec une date en retard (concurrency.go).
      setDraft((prev) => (prev === current ? saved : prev))
      setSavedAt(new Date().toLocaleTimeString())
      onProductsChanged()
    } catch (e) {
      setSaveError(String(e))
      // Lot E1 : modifié ailleurs — pas de nouvel essai (il écraserait
      // l'autre version) ; l'utilisateur choisit dans le bandeau.
      if (e instanceof ConflictError) setProductConflict(normalizeProduct(e.current as Product))
      else dirtyRef.current = true // à retenter — rien n'a été perdu
    } finally {
      savingRef.current = false
      setSaving(false)
      if (dirtyRef.current) {
        window.setTimeout(() => {
          void runSave()
        }, AUTOSAVE_DEBOUNCE_MS)
      }
    }
  }

  useEffect(() => {
    if (!dirtyRef.current) return
    const timer = window.setTimeout(() => {
      void runSave()
    }, AUTOSAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
    // runSave n'est pas mémoïsée (nouvelle fermeture à chaque rendu) et ne
    // doit déclencher cet effet QUE sur un changement de `draft`, pas à
    // chaque rendu — même choix que ProjectShell.tsx.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  // Missions complètes rattachées au produit sélectionné : UNE source pour
  // tout le parcours (étapes, document, indicateurs, KPI › Valeur des
  // missions) et l'étape Exiger — voir useLinkedMissions.ts. Une mission
  // n'est relue que si sa date de modification change ; la mission ouverte
  // dans l'espace de travail y figure telle qu'elle est en train d'être
  // modifiée. Pendant une relecture, le contenu précédent reste affiché.
  const linkedSummaries = useMemo(() => (selectedId ? missions.filter((m) => m.productId === selectedId) : []), [missions, selectedId])
  const linkedStore = useLinkedMissions({
    productId: selectedId,
    linked: linkedSummaries,
    live: missionWorkspace?.live ?? null,
    writeOpen: missionWorkspace?.writeOpen,
    onSaved: onMissionsChanged,
    demo: demoMissionProjects,
  })
  const missionsError = linkedStore.error
  const writeMission = linkedStore.write
  // Retour sur la fenêtre (modification faite dans un autre onglet du
  // navigateur) : la liste des missions est relue, et seules les missions
  // dont la date de modification a changé sont rechargées.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'hidden') return
      onMissionsChanged()
      onProductsChanged()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
    // Nouvelles fermetures à chaque rendu du parent : abonnement unique.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Missions liées complètes (démo de la visite guidée, sinon chargées),
  // document CONOPS assemblé et état d'avancement des étapes du parcours.
  const missionList = linkedStore.list
  const conopsDoc = useMemo(() => (draft && missionList ? buildConops(draft, missionList) : null), [draft, missionList])
  const conopsChecks = useMemo(() => (draft && missionList && conopsDoc ? conopsChecklist(draft, missionList, conopsDoc) : []), [draft, missionList, conopsDoc])
  const stepStatus = useMemo(() => (draft && missionList && conopsDoc ? journeyStatus(conopsChecks) : null), [draft, missionList, conopsDoc, conopsChecks])
  const express = journeyMode === 'express' && !expertVisit && demoMissionProjects === undefined

  // Marque le brouillon "sale" avant de l'appliquer — à utiliser pour
  // toute modification déclenchée par l'utilisateur (ajout/retrait de
  // différenciateur/pilier/KPI, saisie de la vision, retour de la
  // génération assistée par IA). Jamais pour un resync depuis `products`
  // ni pour la valeur reçue après une sauvegarde : ces deux-là appellent
  // setDraft directement, sans passer par ici.
  function setDraftDirty(next: Product) {
    dirtyRef.current = true
    setDraft(next)
  }

  // Lot G2 : la Cible d'une mission proposée par l'IA — enregistrée sur la
  // mission, marquée « à relire » sur le produit (avec les versions qu'elle
  // introduit) jusqu'à ce qu'on la valide. Une mission qui a déjà sa Cible
  // n'est jamais écrasée.
  const [targetSummaries, setTargetSummaries] = useState<Record<string, string>>({})
  async function proposeTarget(missionId: string) {
    const base = draftRef.current
    const mission = missionList?.find((m) => m.id === missionId)
    if (!base || !mission) return
    if (mission.target) throw new Error(`« ${mission.name} » a déjà sa Cible.`)
    const proposal = await api.proposeTarget(targetProposalContext(base, mission))
    const { target, newVersions } = targetFromProposal(base, mission, proposal)
    if (target.activities.length === 0) throw new Error('L’IA n’a proposé aucune activité : complétez l’état Actuel de la mission, puis réessayez.')
    await writeMission(missionId, (p) => (p.target ? p : { ...p, target }))
    const latest = draftRef.current ?? base
    setDraftDirty({
      ...latest,
      versions: [...latest.versions, ...newVersions.filter((v) => !latest.versions.some((x) => x.id === v.id))],
      conops: markTargetPending(latest.conops, missionId),
    })
    if (proposal.summary?.trim()) setTargetSummaries((prev) => ({ ...prev, [missionId]: proposal.summary!.trim() }))
  }

  // Lot G4 : « Tout préparer par l'IA » — Cible, scénarios, revue, champs,
  // relecture, enchaînés en tâche de fond sur le produit le plus récent.
  // Changer de produit arrête d'appliquer les résultats.
  const [autopilot, setAutopilot] = useState<{ running: boolean; results: StageResult[] } | null>(null)
  // Lot J2 : une seule préparation à la fois, lue sans attendre le rendu
  // (une demande faite pendant une préparation attend sa fin).
  const autopilotRef = useRef(autopilot)
  autopilotRef.current = autopilot
  const runningRef = useRef(false)
  // Revue de code : la préparation appartient au produit qui l'a lancée.
  // Avant, ouvrir un autre produit montrait l'avancement du précédent (et
  // « Vérifier ce que l'IA a préparé » à la place de « Tout préparer »).
  const [autopilotFor, setAutopilotFor] = useState<string | null>(null)
  async function exclusive(task: () => Promise<void>) {
    if (runningRef.current) return
    runningRef.current = true
    setAutopilotFor(draftRef.current?.id ?? null)
    try {
      await task()
    } finally {
      runningRef.current = false
      setAutopilot((a) => (a ? { ...a, running: false } : a))
      if (detailsWaitingRef.current) scheduleDetails(detailsWaitingRef.current)
    }
  }
  function autopilotIo(productId: string, missions: Project[], before: StageResult[] = []) {
    return {
      api,
      getProduct: () => {
        const p = draftRef.current
        if (!p || p.id !== productId) throw new Error('Produit changé : préparation interrompue.')
        return p
      },
      setProduct: (p: Product) => {
        if (draftRef.current?.id !== productId) return
        draftRef.current = p
        setDraftDirty(p)
      },
      missions,
      saveTarget: (missionId: string, target: NonNullable<Project['target']>) => writeMission(missionId, (p) => (p.target ? p : { ...p, target })),
      saveRoles: async (roles: { key: string; text: string }[]) => {
        for (const m of missions) if (withRoles(m, roles) !== m) await writeMission(m.id, (p) => withRoles(p, roles))
      },
      onProgress: (results: StageResult[]) => setAutopilot({ running: true, results: [...before, ...results] }),
    }
  }

  async function prepareAll() {
    const base = draftRef.current
    if (!base || !missionList) return
    await exclusive(async () => {
      setAutopilot({ running: true, results: [] })
      await runAutopilot(autopilotIo(base.id, missionList))
    })
  }

  // Lot G3 : « Partir d'un brief » — l'IA en tire le cadrage et les
  // missions ; chaque mission est cartographiée (état Actuel, irritants),
  // puis la préparation par l'IA (G4) enchaîne le reste.
  // Lot H1 : une panne ne casse plus rien (la mission n'est créée qu'une
  // fois sa carte dessinée, une mission existante est complétée), et chaque
  // étape en échec se réessaie seule.
  const lastBriefRef = useRef('')
  const lastBriefKindRef = useRef<ConopsSource['kind']>('brief')
  const failedMapsRef = useRef<BriefMission[]>([])
  async function startFromBrief(text: string, kind: ConopsSource['kind'] = 'brief') {
    const base = draftRef.current
    if (!base || !missionList || runningRef.current) return
    const productId = base.id
    lastBriefRef.current = text
    lastBriefKindRef.current = kind
    const done: StageResult[] = []
    const show = (r: StageResult) => setAutopilot({ running: true, results: [...done, r] })
    await exclusive(async () => {
      setAutopilot({ running: true, results: [] })
      show({ stage: 'brief', status: 'running', detail: '' })
      const started = Date.now()
      let brief
      try {
        brief = await api.readBrief({ productName: base.name, brief: text, existingMissions: missionList.map((m) => m.name) })
      } catch (e) {
        done.push({ stage: 'brief', status: 'error', detail: aiErrorMessage(e), durationMs: Date.now() - started })
        setAutopilot({ running: true, results: [...done] })
        return
      }
      const latest = draftRef.current
      if (!latest || latest.id !== productId) return
      const applied = applyBrief(latest, brief, { kind, text })
      draftRef.current = applied
      setDraftDirty(applied)
      done.push({
        stage: 'brief',
        status: 'done',
        detail: `${nb(brief.missions.length, 'mission décrite', 'missions décrites')}, ${nb(brief.hypotheses.length, 'hypothèse')}`,
        durationMs: Date.now() - started,
      })
      await mapThenPrepare(productId, brief.missions, missionList, done, text)
    })
  }

  // Cartes des missions du brief, puis le reste de la préparation.
  async function mapThenPrepare(productId: string, briefMissions: BriefMission[], missions: Project[], done: StageResult[], briefText: string) {
    setAutopilot({ running: true, results: [...done, { stage: 'maps', status: 'running', detail: '' }] })
    const started = Date.now()
    // Lot J1 : la Cible d'une mission part dès que sa carte est prête ; un
    // seul plafond d'appels simultanés pour les cartes et les Cibles.
    const limit = createLimiter(AI_CONCURRENCY)
    const targets = targetLauncher(autopilotIo(productId, missions, done), limit)
    const r = await mapBriefMissions(
      {
        generateMap: (mission, text) => limit(async () => (await generateAndMerge(mission, missionMapText(mission.name, text, briefText))).project),
        onMapped: targets.start,
        createProject: (name) => api.createProject(name),
        saveProject: (p) => api.saveProject(p),
        errorMessage: aiErrorMessage,
        onProgress: (finished, total) => {
          if (total > 1) setAutopilot({ running: true, results: [...done, { stage: 'maps', status: 'running', detail: `${finished}/${total}` }] })
        },
      },
      briefMissions,
      missions,
      productId,
    )
    failedMapsRef.current = r.failed.map((f) => f.mission)
    done.push({ ...mapsStageResult(r), durationMs: Date.now() - started })
    // Lot H4 : un irritant que la carte ne reconnaît pas devient un commentaire.
    const holder = draftRef.current
    if (r.unplaced.length > 0 && holder && holder.id === productId) {
      const next = { ...holder, conops: { ...holder.conops, comments: [...(holder.conops.comments ?? []), ...unplacedComments(r.unplaced)] } }
      draftRef.current = next
      setDraftDirty(next)
    }
    if (r.created.length > 0 || r.enriched.length > 0) onMissionsChanged()
    setAutopilot({ running: true, results: [...done] })
    await runAutopilot({ ...autopilotIo(productId, withMappedMissions(missions, r), done), targetsInFlight: targets.inFlight })
  }

  // « Réessayer » sur une étape en échec : elle seule, sauf les cartes, qui
  // relancent ensuite la suite pour les missions rattrapées.
  async function retryStage(stage: AutopilotStage) {
    const base = draftRef.current
    if (!base || !missionList || runningRef.current) return
    if (stage === 'brief') return startFromBrief(lastBriefRef.current, lastBriefKindRef.current)
    const before = (autopilotRef.current?.results ?? []).filter((r) => r.stage !== stage && (stage !== 'maps' || r.stage === 'brief'))
    await exclusive(async () => {
      setAutopilot({ running: true, results: before })
      if (stage === 'maps') await mapThenPrepare(base.id, failedMapsRef.current, missionList, [...before], lastBriefRef.current)
      else await runAutopilot({ ...autopilotIo(base.id, missionList, before), only: [stage] })
    })
  }

  // Lot I2 : une objection traitée par un scénario (Express) — le scénario
  // est ajouté, l'objection retenue, puis l'IA rédige sa fiche.
  // Lot J2 : plusieurs objections traitées d'affilée (ou pendant une
  // préparation) n'appellent l'IA qu'une fois — l'étape « fiches » reprend
  // tous les scénarios dont la fiche est incomplète, avec la même demande.
  // Revue de code : le lot attend pour SON produit (id gardé) et s'annule
  // en changeant de produit ou en quittant l'écran — avant, un lot en
  // attente partait sur le produit ouvert entre-temps.
  const detailsTimerRef = useRef<number | undefined>(undefined)
  const detailsWaitingRef = useRef<string | null>(null)
  function scheduleDetails(productId: string) {
    detailsWaitingRef.current = productId
    window.clearTimeout(detailsTimerRef.current)
    detailsTimerRef.current = window.setTimeout(() => {
      if (runningRef.current) return // repris à la fin de la préparation en cours (exclusive)
      detailsWaitingRef.current = null
      if (draftRef.current?.id === productId) void retryStage('details')
    }, DETAILS_BATCH_MS)
  }
  useEffect(
    () => () => {
      window.clearTimeout(detailsTimerRef.current)
      detailsWaitingRef.current = null
    },
    [selectedId],
  )
  function treatChallenge(challengeId: string) {
    const base = draftRef.current
    if (!base || !missionList) return
    const { product: next, scenario } = treatByScenario(base, challengeId, missionList)
    if (!scenario) return
    draftRef.current = next
    setDraftDirty(next)
    scheduleDetails(base.id)
  }

  // Un autre produit ne montre de la préparation en cours que l'occupation
  // de l'IA (ses boutons restent désactivés jusqu'à la fin).
  const shownAutopilot = !autopilot || autopilotFor === draft?.id ? autopilot : autopilot.running ? { running: true, results: [] } : null

  // Mode Express : ouvre une étape du parcours (mode Expert, pour la
  // session), sur l'élément visé s'il y en a un.
  function goExpert(step: JourneyStep, item?: QueueItem) {
    if (item?.kind === 'scenario') setLocalScenarioFocus(item.ref)
    if (item?.kind === 'target') setCartoMissionId(item.ref)
    setExpertVisit(true)
    setProductTab(step)
  }

  // Lot H3 : le rôle d'un acteur s'écrit sur toutes ses missions ; l'écrire
  // ou le corriger le fait sien (plus « à relire »).
  async function writeRole(key: string, text: string) {
    for (const m of missionList ?? []) if (setRole(m, key, text) !== m) await writeMission(m.id, (p) => setRole(p, key, text))
    const latest = draftRef.current
    if (latest) setDraftDirty({ ...latest, conops: acceptProposals(latest.conops, [key]) })
  }
  async function rejectRole(key: string) {
    const latest = draftRef.current
    const text = latest && missionList ? (roleOf(latest, missionList, key)?.role ?? '') : ''
    for (const m of missionList ?? []) if (withoutRole(m, key, text) !== m) await writeMission(m.id, (p) => withoutRole(p, key, text))
    const now = draftRef.current
    if (now) setDraftDirty({ ...now, conops: acceptProposals(now.conops, [key]) })
  }

  async function rejectTarget(missionId: string) {
    await writeMission(missionId, (p) => ({ ...p, target: undefined }))
    const latest = draftRef.current
    if (latest) setDraftDirty({ ...latest, conops: acceptTarget(latest.conops, missionId) })
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Supprimer définitivement le produit « ${name} » ? Cette action est irréversible.`)) return
    try {
      await api.deleteProduct(id)
      if (selectedId === id) setSelectedId(null)
      onProductsChanged()
    } catch (e) {
      setSaveError(String(e))
    }
  }

  function addDifferentiator() {
    const text = newDifferentiator.trim()
    if (!text || !draft) return
    setDraftDirty({ ...draft, differentiators: [...draft.differentiators, text] })
    setNewDifferentiator('')
  }

  function removeDifferentiator(index: number) {
    if (!draft) return
    setDraftDirty({ ...draft, differentiators: draft.differentiators.filter((_, i) => i !== index) })
  }

  function addPillar() {
    const text = newPillar.trim()
    if (!text || !draft) return
    setDraftDirty({ ...draft, pillars: [...draft.pillars, text] })
    setNewPillar('')
  }

  function removePillar(index: number) {
    if (!draft) return
    setDraftDirty({ ...draft, pillars: draft.pillars.filter((_, i) => i !== index) })
  }

  function addKpi() {
    if (!draft) return
    setDraftDirty({ ...draft, kpis: [...draft.kpis, emptyKpi()] })
  }

  function updateKpi(id: string, patch: Partial<ProductKpi>) {
    if (!draft) return
    setDraftDirty({ ...draft, kpis: draft.kpis.map((k) => (k.id === id ? { ...k, ...patch } : k)) })
  }

  // Réattache les éventuels sous-KPI du nœud supprimé au parent DE CE
  // NŒUD (pas au premier niveau) avant de le retirer — sans cette
  // réattache, supprimer un KPI parent laisserait ses enfants avec un
  // parentId pendant (référençant un KPI qui n'existe plus), rejeté par
  // Product.Validate() côté serveur au prochain envoi.
  function removeKpi(id: string) {
    if (!draft) return
    const deleted = draft.kpis.find((k) => k.id === id)
    const reparented = draft.kpis.map((k) => (k.parentId === id ? { ...k, parentId: deleted?.parentId } : k))
    setDraftDirty({ ...draft, kpis: reparented.filter((k) => k.id !== id) })
  }

  // Relie la visualisation d'ensemble (KpiTreeDiagram.tsx, vue 'graph' ou
  // modale agrandie) au formulaire d'édition (vue 'config') : un clic sur
  // un nœud de l'arbre ferme la modale si ouverte, bascule vers
  // Configuration puis fait défiler jusqu'à sa carte (id="kpi-card-{id}"
  // posé sur chaque carte ci-dessous) et la met brièvement en
  // surbrillance (.kpi-card-highlighted, App.css) pour que l'utilisateur
  // retrouve immédiatement où éditer ce KPI. Les cartes ne sont pas
  // montées tant que la vue reste 'graph' (rendu conditionnel ci-dessous)
  // : requestAnimationFrame attend que le changement de vue soit commité
  // au DOM avant de chercher la carte, sans quoi elle n'existerait pas
  // encore au moment du scroll.
  function handleSelectKpi(kpiId: string) {
    setKpiView('config')
    setKpiTreeExpanded(false)
    requestAnimationFrame(() => {
      document.getElementById(`kpi-card-${kpiId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setHighlightedKpiId(kpiId)
      window.setTimeout(() => {
        setHighlightedKpiId((current) => (current === kpiId ? null : current))
      }, 1200)
    })
  }

  // Lie une mission DÉJÀ EXISTANTE à ce produit, depuis l'écran Produits —
  // désormais l'UNIQUE façon de faire ce lien (l'ancien sélecteur "Produit
  // associé" de l'onglet Édition d'une mission a été retiré, retour
  // utilisateur : hors de propos à cet endroit). Pas d'endpoint PATCH
  // dédié : même aller-retour complet get/save que le reste de cet écran
  // (autosave, runSave ci-dessus), aucune nouvelle route API.
  //
  // Marque aussi le produit : cette mission entre dans
  // pendingImpactReviewMissionIds (fait apparaître le bandeau "impact non
  // évalué" dans ProductSpecVVPanel.tsx) — son impact sur les SSS/VV déjà
  // rédigées n'a pas encore été examiné. Sauvegarde explicite du produit
  // (pas setDraftDirty+autosave) : un geste ponctuel déclenché par un
  // clic, comme le reste de cette fonction, pas une frappe continue à
  // déboucher.
  async function handleLinkMission(missionId: string) {
    if (!draft) return
    setLinkingId(missionId)
    setLinkError(null)
    try {
      // Par la source unique (useLinkedMissions.write) : si la mission est
      // ouverte dans l'espace de travail, c'est sa version en cours qui est
      // rattachée — sa sauvegarde automatique ne défait plus le lien.
      await writeMission(missionId, (p) => ({ ...p, productId: draft.id }))
      await api.saveProduct({
        ...draft,
        pendingImpactReviewMissionIds: [...new Set([...draft.pendingImpactReviewMissionIds, missionId])],
      })
      // La mission rattachée s'ouvre dans son onglet.
      setCartoMissionId(missionId)
      setCartoMode('map')
      onProductsChanged()
    } catch (e) {
      setLinkError(String(e))
    } finally {
      setLinkingId(null)
    }
  }

  // Cartographier › « + Nouvelle mission » : la mission (son diagramme)
  // naît rattachée au produit et s'ouvre dans l'étape — vide, elle
  // propose d'emblée de la décrire (panneau Générer). Pas d'analyse
  // d'impact : une mission vide ne change encore rien au produit.
  async function handleCreateMission(name: string) {
    if (!draft) return
    const created = await api.createProject(name)
    await api.saveProject({ ...created, productId: draft.id })
    setCartoMissionId(created.id)
    setCartoMode('map')
    onMissionsChanged()
  }

  // Délie une mission de ce produit — sens inverse de handleLinkMission
  // ci-dessus, même patron (get/save complet, productId: undefined plutôt
  // qu'omis : un champ absent du JSON envoyé laisse le pointeur Go à son
  // zéro `nil` côté serveur, donc bien effacé et pas seulement ignoré).
  // Ne supprime ni la mission ni ses données, seulement le rattachement :
  // pas de confirmation nécessaire, contrairement à handleDelete.
  //
  // Retire aussi cette mission de pendingImpactReviewMissionIds si elle y
  // figurait (liée puis déliée avant d'avoir été analysée) — évite un
  // bandeau d'impact fantôme référençant une mission qui n'est déjà plus
  // rattachée.
  //
  // Deux cas pour la suite, demande explicite :
  // - S'il reste au moins une autre mission liée : l'ajoute à
  //   pendingScopeReviewMissionIds (son ID, pas son nom — une fois déliée
  //   son Project reste consultable par id, voir le commentaire du champ,
  //   api/types.ts) — fait apparaître le bandeau de revue de périmètre
  //   dans ProductSpecVVPanel.tsx, qui recalcule alors le delta exact
  //   d'activités qu'elle apportait et qui ne sont plus couvertes.
  // - Sinon (plus AUCUNE mission liée) : rien à analyser (aucune activité
  //   Cible restante pour justifier quoi que ce soit) — les spécifications,
  //   les User Stories Gherkin ET les scénarios de test (toujours liés à
  //   une spécification, jamais flottants, voir
  //   TestScenario.SpecificationID) sont supprimés
  //   directement, sans bandeau ni possibilité d'analyse.
  async function handleUnlinkMission(missionId: string) {
    setUnlinkingId(missionId)
    setLinkError(null)
    try {
      await writeMission(missionId, (p) => ({ ...p, productId: undefined }))
      if (draft) {
        // `missions` n'a pas encore été rafraîchi (writeMission le relit
        // sans l'attendre) : exclut explicitement `missionId` plutôt que de s'appuyer
        // sur un productId déjà à jour pour cette mission.
        const remainingLinked = missions.filter((m) => m.productId === draft.id && m.id !== missionId)
        if (remainingLinked.length === 0) {
          await api.saveProduct({
            ...draft,
            specifications: [],
            userStories: [],
            testScenarios: [],
            pendingImpactReviewMissionIds: [],
            pendingScopeReviewMissionIds: [],
          })
        } else {
          await api.saveProduct({
            ...draft,
            pendingImpactReviewMissionIds: draft.pendingImpactReviewMissionIds.filter((id) => id !== missionId),
            pendingScopeReviewMissionIds: [...new Set([...draft.pendingScopeReviewMissionIds, missionId])],
          })
        }
      }
      onProductsChanged()
    } catch (e) {
      setLinkError(String(e))
    } finally {
      setUnlinkingId(null)
    }
  }

  if (error) {
    return <p className="error">{error}</p>
  }
  if (!products) {
    return <p>Chargement…</p>
  }

  const linkedMissions = draft ? missions.filter((m) => m.productId === draft.id) : []
  // Missions proposées au lien : TOUTES sauf celles déjà liées à CE
  // produit — y compris celles déjà liées à un AUTRE produit (réassigner
  // depuis ici est un geste déjà possible depuis ProjectEditor.tsx, pas
  // de raison de le masquer ici).
  const linkableMissions = draft ? missions.filter((m) => m.productId !== draft.id) : []
  // Missions rattachées (lier/délier) : panneau repliable de l'étape
  // Cartographier. Plus de « Ouvrir cette mission » : la mission se voit
  // et se modifie dans l'étape même (onglets, sous-onglets).
  // Panneau « Missions du produit » de Cartographier : missions à
  // rattacher (sans produit d'abord, puis celles d'un autre produit) et
  // actions — le rendu vit dans CartographierStep.
  const missionsAdmin: MissionsAdmin | null = draft
    ? {
        linkable: linkableMissions
          .map((m) => ({ id: m.id, name: m.name, otherProduct: m.productId ? products.find((p) => p.id === m.productId)?.name : undefined }))
          .sort((a, b) => Number(Boolean(a.otherProduct)) - Number(Boolean(b.otherProduct)) || a.name.localeCompare(b.name)),
        onLink: handleLinkMission,
        linkingId,
        onUnlink: handleUnlinkMission,
        unlinkingId,
        error: linkError,
      }
    : null

  // En-tête commun du parcours, sur une ligne : le nom du produit en titre
  // (éditable) et un seul menu burger (demande utilisateur) qui regroupe
  // les actions sur les produits : changer de produit, en créer un, le
  // supprimer.
  const fallen = draft ? fallenAlert(draft) : null
  return (
    <div className="products-screen">
      {productConflict && draft && productConflict.id === draft.id && (
        <div className="conflict-banner" role="alert">
          <span>
            <strong>Produit « {productConflict.name} » modifié ailleurs</strong> (un autre onglet ou une autre personne) depuis votre dernière lecture :
            vos dernières modifications ne sont pas enregistrées.
          </span>
          <button type="button" onClick={reloadConflictedProduct}>
            Recharger la version enregistrée
          </button>
          <button type="button" className="danger" onClick={() => void keepMyProduct()}>
            Garder ma version
          </button>
        </div>
      )}
      <div className="products-header">
        {draft ? (
          <input
            className="product-name-input"
            aria-label="Nom du produit"
            value={draft.name}
            onChange={(e) => setDraftDirty({ ...draft, name: e.target.value })}
            placeholder="Nom du produit"
          />
        ) : (
          <span className="products-header-spacer" />
        )}
        <HeaderMenu
          trigger={<Menu size={18} aria-hidden="true" />}
          triggerClassName="header-menu-trigger products-menu-trigger"
          triggerLabel="Menu des produits"
          dropdownClassName="header-menu-dropdown products-menu"
        >
          {products.length > 0 && (
            <>
              <span className="products-menu-label">Changer de produit</span>
              <div className="products-menu-list">
                {products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-product-id={p.id}
                    aria-current={p.id === selectedId ? 'true' : undefined}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <span className="products-menu-check" aria-hidden="true">
                      {p.id === selectedId && <Check size={14} />}
                    </span>
                    {p.name}
                  </button>
                ))}
              </div>
              <hr />
            </>
          )}
          <button type="button" onClick={() => setCreatingOpen(true)}>
            + Nouveau produit
          </button>
          <button type="button" onClick={() => setLegacyOpen(true)}>
            Importer d’une ancienne version…
          </button>
          {draft && (
            <>
              <hr />
              <button type="button" className="danger-item" onClick={() => handleDelete(draft.id, draft.name)}>
                Supprimer le produit…
              </button>
            </>
          )}
        </HeaderMenu>
      </div>
      {creatingOpen && (
        <div className="new-product">
          <input
            autoFocus
            placeholder="Nom du nouveau produit"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
          <button type="button" className="btn-primary" onClick={handleCreate} disabled={creating}>
            {creating ? 'Création…' : 'Créer'}
          </button>
          <button type="button" onClick={() => setCreatingOpen(false)} disabled={creating}>
            Annuler
          </button>
        </div>
      )}
      {createError && <p className="error">{createError}</p>}
      {products.length === 0 && !creatingOpen && (
        <p className="placeholder">
          Aucun produit pour l'instant.{' '}
          <button type="button" onClick={() => setCreatingOpen(true)}>
            + Nouveau produit
          </button>{' '}
          <button type="button" onClick={() => setLegacyOpen(true)}>
            Importer d’une ancienne version…
          </button>
        </p>
      )}
      {legacyOpen && (
        <LegacyImportModal
          current={draft}
          beforeImportInto={settleDraft}
          onImported={(result) => {
            onProductsChanged()
            onMissionsChanged()
            if (draftRef.current?.id === result.product.id) {
              // Le produit ouvert a reçu l'import : on repart de sa version
              // enregistrée (sinon la sauvegarde suivante buterait sur
              // « modifié ailleurs », voir importLegacy côté serveur).
              dirtyRef.current = false
              draftRef.current = result.product
              setDraft(result.product)
            } else {
              setSelectedId(result.product.id)
            }
          }}
          onClose={() => setLegacyOpen(false)}
        />
      )}

      {draft && (
        <>
          {draft.name.trim() === '' && <p className="error">Le nom du produit ne peut pas être vide.</p>}

          {/* Mode Express (audit « simplifier ») ; la visite guidée montre
              toujours le parcours en 6 étapes. */}
          {express ? (
            <ExpressJourney
              key={draft.id}
              product={draft}
              missions={missionList}
              onChange={setDraftDirty}
              readOnly={demoMissionProjects !== undefined}
              checks={conopsChecks}
              autopilot={shownAutopilot}
              onPrepareAll={() => void prepareAll()}
              onStartFromBrief={(text, kind) => void startFromBrief(text, kind)}
              onRetryStage={(stage) => void retryStage(stage)}
              onTreatChallenge={treatChallenge}
              onRejectTarget={rejectTarget}
              onSetRole={writeRole}
              onRejectRole={rejectRole}
              onGoExpert={goExpert}
              onSwitchToExpert={() => setJourneyMode('expert')}
              exporter={(goVerify) => (
                <ConopsPanel
                  product={draft}
                  onChange={setDraftDirty}
                  missions={missionList}
                  missionsError={missionsError}
                  refreshing={linkedStore.loading && missionList !== null}
                  onGoToStep={(step) => goExpert(step)}
                  onSettle={goVerify}
                  readOnly={demoMissionProjects !== undefined}
                />
              )}
            />
          ) : (
            <>
          {demoMissionProjects === undefined && (
            <div className="express-return">
              {journeyMode === 'express' ? (
                <button type="button" className="conops-edit-link" onClick={() => setExpertVisit(false)}>
                  ← Retour au mode express
                </button>
              ) : (
                <button type="button" className="conops-edit-link" onClick={() => setJourneyMode('express')} title="Décrire → Vérifier → Exporter : l’IA prépare, vous vérifiez">
                  Mode express (3 écrans)
                </button>
              )}
            </div>
          )}
          <JourneyNav
            current={productTab}
            onSelect={setProductTab}
            status={stepStatus}
            items={{
              cadrer: itemsOf(
                statedHypotheses(draft.conops).map((h) => h.code),
                'hypothèse',
                'hypothèses',
              ),
              cartographier: itemsOf(
                (missionList ?? []).map((m) => m.name),
                'mission',
                'missions',
              ),
              scenariser: itemsOf(
                retainedScenarios(draft.conops).map((s) => s.code),
                'scénario',
                'scénarios',
              ),
              exiger: itemsOf(
                draft.specifications.map((s) => s.code),
                'exigence',
                'exigences',
              ),
            }}
            tags={draft.conops.snapshots.map((s, i) => s.versionName?.trim() || `V${i + 1}`)}
            alerts={fallen ? { cadrer: fallen } : undefined}
          />
          <StepIntro step={productTab} />
          <AiAssistantBar
            product={draft}
            missions={missionList}
            onChange={setDraftDirty}
            readOnly={demoMissionProjects !== undefined}
            autopilot={shownAutopilot}
            onPrepareAll={() => void prepareAll()}
            onStartFromBrief={(text, kind) => void startFromBrief(text, kind)}
            onRetryStage={(stage) => void retryStage(stage)}
            onRejectTarget={rejectTarget}
            onSaveRole={writeRole}
            onRejectRole={rejectRole}
            onGoTo={(item) => {
              if ('kind' in item && item.kind === 'scenario') setLocalScenarioFocus(item.ref)
              if ('kind' in item && item.kind === 'target') setCartoMissionId(item.ref)
              setProductTab(item.step)
            }}
          />
          {/* Hypothèse tombée : en entier là où elle se traite (Cadrer),
              s'éprouve (Éprouver) et se lit (Rédiger) ; ailleurs, une
              pastille rouge sur le nœud 1 du parcours suffit. */}
          {fallen && ALERT_STEPS.includes(productTab) && (
            <p className="conops-alert journey-alert" role="alert">
              ⚠ {fallen}{' '}
              {productTab !== 'cadrer' && (
                <button type="button" className="conops-edit-link" onClick={() => setProductTab('cadrer')}>
                  Voir les hypothèses — étape 1. Cadrer
                </button>
              )}
            </p>
          )}
          {missionsError && <p className="error">Missions liées illisibles : {missionsError}</p>}
          {/* Lot G2 : Cible proposée par l'IA, à relire puis valider. */}
          {productTab === 'cartographier' && (missionList ?? [])
            .filter((m) => m.target && isTargetPending(draft.conops, m.id))
            .map((m) => (
              <div key={m.id} className="ai-target-banner" role="status" data-ai-target={m.id}>
                <p>
                  ✨ <strong>La Cible de « {m.name} » a été proposée par l’IA</strong> — relisez-la sur la carte (étape 2, Cartographier : état actuel / avec le
                  produit), modifiez ce qui ne convient pas, puis validez-la.
                </p>
                {targetSummaries[m.id] && <p className="conops-hint">{targetSummaries[m.id]}</p>}
                <div className="ai-target-actions">
                  {demoMissionProjects === undefined && (
                    <button type="button" className="btn-primary" onClick={() => setDraftDirty({ ...draft, conops: acceptTarget(draft.conops, m.id) })}>
                      Valider la Cible
                    </button>
                  )}
                </div>
              </div>
            ))}

          {productTab === 'cartographier' && (
            <CartographierStep
              product={draft}
              missions={missionList}
              doc={conopsDoc}
              missionTabs={(demoMissionProjects ?? linkedMissions).map((m) => ({ id: m.id, name: m.name }))}
              selectedId={cartoTargetId}
              onSelect={setCartoMissionId}
              mode={missionWorkspace ? cartoMode : 'map'}
              onMode={setCartoMode}
              workspace={
                missionWorkspace
                  ? cartoTargetId && missionWorkspace.loadedId === cartoTargetId
                    ? missionWorkspace.render(cartoMode === 'map' ? 'diagram' : cartoMode, {
                        onOpenScenario: (scenarioId) => {
                          setLocalScenarioFocus(scenarioId)
                          setProductTab('scenariser')
                        },
                        onOpenProductItem: (subTab, itemId) => {
                          setLocalSpecFocus({ subTab, itemId })
                          setProductTab('exiger')
                        },
                      })
                    : <p className="placeholder">Chargement de la mission…</p>
                  : undefined
              }
              admin={missionsAdmin}
              onCreateMission={demoMissionProjects ? undefined : handleCreateMission}
              proposeTarget={demoMissionProjects ? undefined : proposeTarget}
            />
          )}

          {productTab === 'scenariser' && (
            <div className="journey-step-body conops">
              {missionList ? (
                <ConopsScenarios
                  product={draft}
                  missions={missionList}
                  onChange={setDraftDirty}
                  readOnly={demoMissionProjects !== undefined}
                  focusScenarioId={localScenarioFocus ?? initialConopsScenarioId}
                  onGoToCartographier={() => setProductTab('cartographier')}
                  createTarget={missionWorkspace?.createTarget}
                  proposeTarget={demoMissionProjects ? undefined : proposeTarget}
                />
              ) : (
                <p className="placeholder">Chargement des missions liées…</p>
              )}
            </div>
          )}

          {productTab === 'eprouver' && (
            <EprouverStep
              product={draft}
              missions={missionList}
              onChange={setDraftDirty}
              readOnly={demoMissionProjects !== undefined}
              onOpenScenario={(scenarioId) => {
                setLocalScenarioFocus(scenarioId)
                setProductTab('scenariser')
              }}
              createTarget={missionWorkspace?.createTarget}
              proposeTarget={demoMissionProjects ? undefined : proposeTarget}
              onGoToStep={setProductTab}
            />
          )}

          {productTab === 'rediger' && (
            <ConopsPanel
              product={draft}
              onChange={setDraftDirty}
              missions={missionList}
              missionsError={missionsError}
              refreshing={linkedStore.loading && missionList !== null}
              onGoToStep={setProductTab}
              readOnly={demoMissionProjects !== undefined}
            />
          )}

          {productTab === 'exiger' && (
            <ProductSpecVVPanel
              needs={<RevealedNeeds product={draft} onChange={setDraftDirty} readOnly={demoMissionProjects !== undefined} />}
              needsPending={revealedNeeds(draft).filter((n) => !n.spec).length}
              product={draft}
              onChange={setDraftDirty}
              linkedMissions={linkedMissions}
              missions={missionList}
              missionsLoading={linkedStore.loading}
              missionsError={missionsError}
              writeMission={writeMission}
              forcedSubTab={localSpecFocus?.subTab ?? initialSpecSubTab}
              forcedFocusId={localSpecFocus?.itemId ?? initialSpecFocusId}
              onOpenMission={demoMissionProjects ? undefined : (missionId) => onOpenMission(missionId, { target: true })}
              demoMissionProjects={demoMissionProjects}
            />
          )}

          {productTab === 'cadrer' && (
            <div className="journey-subnav" role="tablist" aria-label="Cadrer">
              {(['cadrage', 'strategie'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={cadrerTab === t} className={cadrerTab === t ? 'active' : ''} onClick={() => setCadrerTab(t)}>
                  {t === 'cadrage' ? 'Cadrage du CONOPS' : 'Stratégie produit'}
                </button>
              ))}
            </div>
          )}
          {productTab === 'cadrer' && cadrerTab === 'cadrage' && (
            <CadragePanel product={draft} onChange={setDraftDirty} readOnly={demoMissionProjects !== undefined} />
          )}
          {productTab === 'cadrer' && cadrerTab === 'strategie' && (
            <div className="strategy-grid">
          <section className="actor-mission-section strategy-full">
            <h3>Vision</h3>
            <textarea
              rows={3}
              placeholder="Ex. Pour les Product Owners et Designers qui veulent ancrer leurs missions dans une vision produit claire, Pulse.ConOps est l'outil de story mapping qui relie chaque activité du diagramme à un KPI mesurable — contrairement aux outils de mapping génériques, sans lien avec la stratégie produit."
              value={draft.visionStatement ?? ''}
              onChange={(e) => setDraftDirty({ ...draft, visionStatement: e.target.value })}
            />
            <div className="nl-actions">
              <button type="button" onClick={() => setAiModalMode('vision')}>
                Affiner avec l'IA
              </button>
            </div>
          </section>

          <section className="actor-mission-section">
            <h3>Différenciateurs</h3>
            {draft.differentiators.length === 0 ? (
              <p className="placeholder">Aucun différenciateur pour l'instant.</p>
            ) : (
              <ul className="item-list">
                {draft.differentiators.map((d, i) => (
                  <li key={i}>
                    <span>{d}</span>
                    <button type="button" onClick={() => removeDifferentiator(i)}>
                      retirer
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="add-item-row">
              <input
                placeholder="Nouveau différenciateur"
                value={newDifferentiator}
                onChange={(e) => setNewDifferentiator(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addDifferentiator()}
              />
              <button type="button" onClick={addDifferentiator}>
                Ajouter
              </button>
            </div>
          </section>

          <section className="actor-mission-section">
            <h3>Piliers stratégiques</h3>
            {draft.pillars.length === 0 ? (
              <p className="placeholder">Aucun pilier pour l'instant.</p>
            ) : (
              <ul className="item-list">
                {draft.pillars.map((pillar, i) => (
                  <li key={i}>
                    <span>{pillar}</span>
                    <button type="button" onClick={() => removePillar(i)}>
                      retirer
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="add-item-row">
              <input
                placeholder="Nouveau pilier"
                value={newPillar}
                onChange={(e) => setNewPillar(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addPillar()}
              />
              <button type="button" onClick={addPillar}>
                Ajouter
              </button>
            </div>
          </section>

          <section className="actor-mission-section strategy-full">
            <h3>Versions du produit</h3>
            <p className="product-versions-hint">
              Dans l'ordre de livraison. Chaque activité Cible des missions rattachées indique à partir de quelle version
              le produit la prend en charge (fiche d'activité, champ « Version ») ; le diagramme montre ainsi ce que le
              produit couvre du processus à chaque version.
            </p>
            <ProductVersionsEditor
              product={draft}
              onChange={setDraftDirty}
              disabled={demoMissionProjects !== undefined}
              getUsage={async (versionId) => versionUsage(missionList ?? (await loadMissions(linkedMissions.map((m) => m.id))), versionId)}
              clearMissions={async (versionId) => {
                for (const m of linkedMissions) await writeMission(m.id, (p) => clearVersionFromProject(p, versionId))
              }}
            />
          </section>

          <section className="actor-mission-section strategy-full">
            <div className="kpi-section-header">
              <h3>KPI</h3>
              <div className="kpi-section-header-actions">
                {kpiView === 'graph' && draft.kpis.length > 0 && (
                  <button type="button" className="kpi-tree-expand-button" onClick={() => setKpiTreeExpanded(true)}>
                    <Maximize2 size={13} aria-hidden="true" /> Agrandir
                  </button>
                )}
                <div className="variant-toggle kpi-view-toggle" role="radiogroup" aria-label="Vue des KPI">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={kpiView === 'config'}
                    className={`variant-toggle-option${kpiView === 'config' ? ' active' : ''}`}
                    onClick={() => setKpiView('config')}
                  >
                    <span className="variant-toggle-dot" aria-hidden="true" />
                    Configuration
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={kpiView === 'graph'}
                    className={`variant-toggle-option${kpiView === 'graph' ? ' active' : ''}`}
                    onClick={() => setKpiView('graph')}
                  >
                    <span className="variant-toggle-dot" aria-hidden="true" />
                    Graphe
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={kpiView === 'impact'}
                    className={`variant-toggle-option${kpiView === 'impact' ? ' active' : ''}`}
                    onClick={() => setKpiView('impact')}
                  >
                    <span className="variant-toggle-dot" aria-hidden="true" />
                    Valeur des missions
                  </button>
                </div>
              </div>
            </div>

            {kpiView === 'graph' ? (
              draft.kpis.length === 0 ? (
                <p className="placeholder">Aucun KPI pour l'instant.</p>
              ) : (
                <KpiTreeDiagram kpis={draft.kpis} onSelectKpi={handleSelectKpi} />
              )
            ) : kpiView === 'impact' ? (
              missionsError ? (
                <p className="error">{missionsError}</p>
              ) : !missionList ? (
                <p>Chargement des missions…</p>
              ) : (
                <KpiMissionImpact kpis={draft.kpis} missionProjects={missionList} />
              )
            ) : draft.kpis.length === 0 ? (
              <p className="placeholder">Aucun KPI pour l'instant.</p>
            ) : (
              <div className="product-kpi-table">
                {/* Rendu en profondeur (buildKpiTree) plutôt que dans
                    l'ordre brut de la liste : un sous-KPI apparaît juste
                    après son parent, indenté (voir --kpi-depth,
                    App.css). Une carte par KPI (retour utilisateur :
                    l'ancien tableau à 8 colonnes était trop dense) sur 3
                    lignes visibles — nom, définition, puis unité/actuel/
                    cible — plus une ligne compacte pour la hiérarchie/le
                    pilier/la suppression. id + surbrillance conditionnelle :
                    cible du clic sur un nœud de KpiTreeDiagram.tsx (voir
                    handleSelectKpi). */}
                {buildKpiTree(draft.kpis).map(({ kpi, depth }) => (
                  <div
                    id={`kpi-card-${kpi.id}`}
                    className={`product-kpi-card${kpi.id === highlightedKpiId ? ' kpi-card-highlighted' : ''}`}
                    key={kpi.id}
                  >
                    <input
                      className="product-kpi-name-input"
                      style={{ ['--kpi-depth' as string]: depth }}
                      placeholder="Nom du KPI"
                      value={kpi.name}
                      onChange={(e) => updateKpi(kpi.id, { name: e.target.value })}
                    />
                    <input
                      placeholder="Définition"
                      value={kpi.definition ?? ''}
                      onChange={(e) => updateKpi(kpi.id, { definition: e.target.value })}
                    />
                    <div className="product-kpi-metrics-row">
                      <label className="product-kpi-metric">
                        <span>Unité</span>
                        <input value={kpi.unit ?? ''} onChange={(e) => updateKpi(kpi.id, { unit: e.target.value })} />
                      </label>
                      <label className="product-kpi-metric">
                        <span>Actuel</span>
                        <input
                          value={kpi.baseline ?? ''}
                          onChange={(e) => updateKpi(kpi.id, { baseline: e.target.value })}
                        />
                      </label>
                      <label className="product-kpi-metric">
                        <span>Cible</span>
                        <input value={kpi.target ?? ''} onChange={(e) => updateKpi(kpi.id, { target: e.target.value })} />
                      </label>
                      {/* Lot K5 : pour quand la cible (§9 « Échéance »). */}
                      <label className="product-kpi-metric product-kpi-horizon">
                        <span>Échéance</span>
                        <input
                          value={kpi.horizon ?? ''}
                          placeholder="ex. 6 mois après la mise en service"
                          onChange={(e) => updateKpi(kpi.id, { horizon: e.target.value || undefined })}
                        />
                      </label>
                    </div>
                    <div className="product-kpi-meta-row">
                      <select
                        value={kpi.parentId ?? ''}
                        onChange={(e) => updateKpi(kpi.id, { parentId: e.target.value || undefined })}
                      >
                        <option value="">Sous-KPI de : — (premier niveau)</option>
                        {excludeSelfAndDescendants(draft.kpis, kpi.id).map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            Sous-KPI de : {candidate.name || '(sans nom)'}
                          </option>
                        ))}
                      </select>
                      {draft.versions.length > 0 && (
                        <select
                          aria-label={`Version qui tient la cible — ${kpi.name || 'KPI'}`}
                          value={draft.versions.some((v) => v.id === kpi.versionId) ? kpi.versionId : ''}
                          onChange={(e) => updateKpi(kpi.id, { versionId: e.target.value || undefined })}
                        >
                          <option value="">Version : —</option>
                          {draft.versions.map((v) => (
                            <option key={v.id} value={v.id}>
                              Version : {v.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <select value={kpi.pillar ?? ''} onChange={(e) => updateKpi(kpi.id, { pillar: e.target.value })}>
                        <option value="">Pilier : —</option>
                        {draft.pillars.map((pillar) => (
                          <option key={pillar} value={pillar}>
                            Pilier : {pillar}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="danger" onClick={() => removeKpi(kpi.id)}>
                        retirer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="nl-actions">
              <button type="button" onClick={addKpi}>
                + Ajouter un KPI
              </button>
              <button type="button" onClick={() => setAiModalMode('kpis')}>
                Suggérer des KPI (IA)
              </button>
            </div>
          </section>
            </div>
          )}

          <StepFooter step={productTab} onSelect={setProductTab} />
            </>
          )}

          {/* Pas de bouton "Enregistrer" (demande utilisateur) : toute
              modification d'un champ est enregistrée automatiquement après
              un court délai (runSave ci-dessus) — seul l'état de cette
              sauvegarde est affiché. */}
          <div className="products-save-row" aria-live="polite">
            {saving ? (
              <span className="autosave-status">Enregistrement…</span>
            ) : (
              savedAt && <span className="autosave-status">Enregistré à {savedAt}</span>
            )}
            {saveError && <span className="error">{saveError}</span>}
          </div>
        </>
      )}

      {aiModalMode && draft && (
        <VisionRefinementModal
          key={aiModalMode}
          product={draft}
          mode={aiModalMode}
          onChange={setDraftDirty}
          onClose={() => setAiModalMode(null)}
        />
      )}

      {kpiTreeExpanded && draft && (
        <div className="modal-backdrop" onClick={() => setKpiTreeExpanded(false)}>
          <div className="modal kpi-tree-modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-header">
              <h2>Arbre de KPI — {draft.name}</h2>
              <button type="button" className="modal-close" onClick={() => setKpiTreeExpanded(false)} aria-label="Fermer">
                ×
              </button>
            </header>
            <KpiTreeDiagram kpis={draft.kpis} onSelectKpi={handleSelectKpi} />
          </div>
        </div>
      )}
    </div>
  )
}
