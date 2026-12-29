import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CircleHelp, Map, Menu, Package, Settings, Sparkles, Users } from 'lucide-react'
import { api, ConflictError, normalizeProject } from '../../api/client'
import type { ActorSummary, Product, Project, ProjectSummary } from '../../api/types'
import { JOURNEY_STEPS, type JourneyStep } from '../products/journey'
import { ListFilterInput } from '../../components/ListFilterInput'
import { Logo } from '../../components/Logo'
import { Spinner } from '../../components/Spinner'
import { ActorView } from '../actor-view/ActorView'
import { ActorMissionsScreen } from '../actor-missions/ActorMissionsScreen'
import { NlInput } from '../nl-input/NlInput'
import { DiagramErrorBoundary } from '../process-diagram/DiagramErrorBoundary'
import { ProcessDiagram } from '../process-diagram/ProcessDiagram'
import { WelcomeTour } from '../onboarding/WelcomeTour'
import { TOUR_DEMO_PRODUCT, TOUR_DEMO_PROJECT } from '../onboarding/tourDemoProject'
import { TOUR_STEPS } from '../onboarding/tourSteps'
import { GlossaryPanel, GlossaryProvider } from '../help/Glossary'
import { loadEmergencyExample } from '../help/emergencyExample'
import { ProductsScreen } from '../products/ProductsScreen'
import type { OpenProductItem, SpecVVItemKind } from '../products/traceability'
import {
  executeSpecJob,
  type GenerationEvent,
  type SpecGenerationApi,
  SpecGenerationContext,
  type SpecJob,
} from '../products/specGeneration'
import { withTraceLinks } from '../products/specPipeline'
import { SettingsModal } from '../settings/SettingsModal'
import {
  type ActiveVariant,
  createTargetFromCurrent,
  fromWorkingProject,
  removeTargetFromProject,
  toWorkingProject,
} from './activeVariant'
import { ExportImportMenu } from './ExportImportMenu'
import { HeaderMenu } from './HeaderMenu'
import { ProjectEditor } from './ProjectEditor'
import { VariantComparisonScreen } from './VariantComparisonScreen'
import { VariantToggle } from './VariantToggle'
import { VersionHistoryModal } from './VersionHistoryModal'
import { ProductVersionsModal } from '../products/ProductVersionsModal'
import { storedView, storeView, type MapView } from '../products/ConopsMapOrTable'
import { MissionMapTable, missionMapSummary, type CartoMode, type MissionWorkspaceMode } from '../products/ProductJourney'
import { addVersion, clearVersionFromProject, versionUsage } from '../products/productVersions'
import { clearVersionInMissions, loadMissions } from '../products/versionMissions'

// « Générer (langage naturel) » n'est plus un onglet mais une action
// (bouton de la barre d'onglets) qui ouvre le panneau de génération en
// tête de l'onglet Édition — voir generateOpen.
export type Tab = 'edition' | 'diagramme' | 'acteur'

// Onglet d'arrivée à l'ouverture d'une mission : le diagramme quand elle a
// déjà du contenu (on vient la consulter), sinon l'Édition avec le panneau
// de génération ouvert (on vient la décrire).
function isEmptyMission(p: Project): boolean {
  return p.actors.length === 0 && p.phases.length === 0 && p.activities.length === 0
}
// Vue de la zone principale, indépendante des onglets d'un projet ouvert :
// 'project' est le fonctionnement habituel (onglets ci-dessus) ; 'actors'
// est l'écran transverse "Acteurs" (ActorMissionsScreen), qui ne nécessite
// pas d'avoir ouvert un projet précis (voir ADR-041) ; 'compare' est la
// vue de comparaison côte à côte entre variantes du projet ouvert
// (VariantComparisonScreen, ADR-063).
// 'products' est l'écran transverse "Produits" (ProductsScreen), pour
// définir vision/différenciateurs/piliers/KPI — indépendant de tout
// projet ouvert, même principe que 'actors'.
export type View = 'project' | 'actors' | 'compare' | 'products'

const SIDEBAR_COLLAPSED_KEY = 'mmm-sidebar-collapsed'
// Visite guidée (ADR-078, WelcomeTour.tsx) : affichée automatiquement tant
// que cette clé est absente du stockage local de ce navigateur — posée dès
// la fermeture (Passer ou Terminer, même geste), jamais réaffichée
// ensuite sans action explicite ("Revoir la visite guidée", sidebar).
const WELCOME_TOUR_SEEN_KEY = 'mmm-welcome-tour-seen'
// Délai d'inactivité avant sauvegarde automatique (voir runSave) — assez
// court pour que rien ne se perde en cas de fermeture accidentelle de
// l'onglet, assez long pour ne pas envoyer une requête à chaque frappe.
const AUTOSAVE_DEBOUNCE_MS = 900
// Le champ de recherche de la liste de missions ne s'affiche qu'au-delà
// de ce nombre de missions — même seuil et même raisonnement que
// FILTER_THRESHOLD dans ProjectEditor.tsx : sur un compte avec peu de
// missions (le cas le plus courant), il n'aurait rien à filtrer et ne
// ferait qu'encombrer la sidebar.
const MISSION_FILTER_THRESHOLD = 8

// Bandeau de la chaîne automatique SSS → User Stories → tests de la Cible
// (voir runAutoSpecPipeline) : en cours, terminée (avec ou sans
// avertissement), en échec, ou simple explication de pourquoi elle ne
// s'est PAS lancée.
type SpecPipelineStatus = {
  kind: 'running' | 'done' | 'warning' | 'error' | 'info'
  message: string
  // Produit concerné, pour le bouton "Voir dans le produit".
  productId?: string
}

const NOT_LINKED_HINT =
  "rattachez-la à un produit (écran Produits → « Missions rattachées ») : la génération des SSS, User Stories et tests de sa Cible s'y fera depuis le bandeau « Analyser l'impact »."

// Téléphone (revue UX) : déplié, le menu prenait 300 px sur 390 et
// l'écran du produit n'en gardait que 90 — Express était inutilisable.
// Sous ce seuil le menu démarre replié et se replie après chaque choix ;
// déplié, il passe en surimpression (App.css) au lieu de pousser l'écran.
const PHONE_QUERY = '(max-width: 720px)'

function isPhone(): boolean {
  try {
    return window.matchMedia(PHONE_QUERY).matches
  } catch {
    return false
  }
}

function loadSidebarCollapsed(): boolean {
  if (isPhone()) return true
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function loadWelcomeTourSeen(): boolean {
  try {
    return localStorage.getItem(WELCOME_TOUR_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

export function ProjectShell() {
  const [summaries, setSummaries] = useState<ProjectSummary[]>([])
  const [missionFilter, setMissionFilter] = useState('')
  const [actors, setActors] = useState<ActorSummary[] | null>(null)
  const [actorsError, setActorsError] = useState<string | null>(null)
  const [products, setProducts] = useState<Product[] | null>(null)
  const [productsError, setProductsError] = useState<string | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('diagramme')
  // Panneau « Générer (langage naturel) » ouvert en tête de l'Édition.
  const [generateOpen, setGenerateOpen] = useState(false)
  const [view, setView] = useState<View>('project')
  // Acteur à présélectionner dans ActorView quand on y arrive depuis
  // "Ouvrir cette mission" de l'écran Acteurs (voir handleOpenFromActorMissions).
  const [initialActorId, setInitialActorId] = useState<string | undefined>(undefined)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(loadSidebarCollapsed)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Glossaire (lot C) : ouvert depuis la barre latérale ou un terme
  // souligné du parcours (focus = ce terme).
  const [glossary, setGlossary] = useState<{ focus?: string } | null>(null)
  const openGlossary = useCallback((term?: string) => setGlossary({ focus: term }), [])
  const [loadingExample, setLoadingExample] = useState(false)
  // Lot E1 : la mission ouverte a été enregistrée ailleurs (autre onglet,
  // autre personne) depuis qu'on l'a lue — la sauvegarde automatique est
  // suspendue tant que l'utilisateur n'a pas choisi.
  const [missionConflict, setMissionConflict] = useState<Project | null>(null)
  const missionConflictRef = useRef<Project | null>(null)
  missionConflictRef.current = missionConflict
  const [historyOpen, setHistoryOpen] = useState(false)
  // « Gérer les versions… » du diagramme (versions du produit lié).
  const [versionsOpen, setVersionsOpen] = useState(false)
  // Visite guidée (voir WELCOME_TOUR_SEEN_KEY ci-dessus) : initialisée à
  // l'inverse de "déjà vue" — s'ouvre donc seule au tout premier chargement
  // de l'app sur ce navigateur, sans attendre un effet après montage.
  const [tourOpen, setTourOpen] = useState(() => !loadWelcomeTourSeen())
  const [tourStep, setTourStep] = useState(0)
  // Toujours à jour, contrairement à `tourOpen` capturé par une fermeture —
  // lu depuis refreshProducts ci-dessous, dont la résolution (async) peut
  // survenir bien après le rendu qui l'a déclenchée. Même patron que
  // projectRef.
  const tourOpenRef = useRef(tourOpen)
  tourOpenRef.current = tourOpen
  // Capture l'état réel (projet ouvert, onglet, vue, variante affichée,
  // sidebar repliée ou non, produits) juste avant que la visite guidée ne
  // les remplace le temps de sa durée (voir l'effet ci-dessous) — restauré
  // tel quel à la fermeture. Un ref plutôt qu'un state : lu/écrit
  // uniquement depuis des effets/handlers, jamais depuis le rendu.
  const preTourStateRef = useRef<{
    project: Project | null
    tab: Tab
    view: View
    activeVariant: ActiveVariant
    sidebarCollapsed: boolean
    products: Product[] | null
  } | null>(null)
  // Quel état du diagramme de la mission ouverte est affiché/édité (voir
  // activeVariant.ts) — remis à 'current' à chaque changement de projet
  // ouvert (handleOpen/handleCreate/handleOpenFromActorMissions), comme
  // initialActorId ci-dessous.
  const [activeVariant, setActiveVariant] = useState<ActiveVariant>('current')
  const [creatingTarget, setCreatingTarget] = useState(false)
  // Carte d'une mission dans le parcours (Cartographier) : diagramme ou
  // tableau (choix mémorisé, partagé avec le CONOPS), et comparaison
  // Actuel / Cible affichée sur place plutôt que dans l'écran séparé.
  const [journeyMapView, setJourneyMapView] = useState<MapView>(storedView)
  const [journeyCompare, setJourneyCompare] = useState(false)
  // Panneau « Générer (langage naturel) » de la mission, dans le parcours.
  const [journeyGenerateOpen, setJourneyGenerateOpen] = useState(false)
  // Scénario à montrer sur la carte de la mission ouverte dans le parcours
  // (lien « activité » d'une exigence) — objet stable, consommé par
  // ProcessDiagram (initialScenario).
  const [journeyScenario, setJourneyScenario] = useState<{ missionId: string; scenario: { id: string } } | null>(null)
  // Sauvegarde automatique (remplace les anciens boutons "Sauvegarder" de
  // chaque onglet, voir ProjectEditor/ProcessDiagram/SpecificationsPanel/
  // ActorView) : dirtyRef passe à true à chaque modification remontée par
  // un onglet (handleWorkingChange), remis à false une fois la sauvegarde
  // en cours réussie. savingRef évite deux sauvegardes en vol à la fois ;
  // si une modification arrive pendant l'envoi, elle est reprise juste
  // après (voir le `finally` de runSave) plutôt que perdue.
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const projectRef = useRef<Project | null>(null)
  projectRef.current = project
  // null tant que le premier chargement des paramètres n'a pas répondu :
  // évite d'afficher brièvement la pastille d'alerte à chaque démarrage
  // avant de savoir si un fournisseur LLM est réellement configuré.
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null)
  const [specPipeline, setSpecPipeline] = useState<SpecPipelineStatus | null>(null)
  // Une seule chaîne à la fois (ref plutôt que state : lue/écrite depuis
  // des handlers async, jamais depuis le rendu) — deux chaînes
  // concurrentes sur le même produit numéroteraient leurs SSS/US/tests en
  // parallèle (doublons de codes) à partir de la même version du produit.
  const specPipelineRunningRef = useRef(false)
  // Produit dont une génération est en cours (état, pour griser les
  // boutons de génération partout) ; écouteurs prévenus à chaque résultat
  // enregistré (brouillons ouverts, missions chargées par le produit).
  const [runningProductId, setRunningProductId] = useState<string | null>(null)
  const generationListenersRef = useRef(new Set<(event: GenerationEvent) => void>())
  // Élément du produit à ouvrir — "Voir dans le produit" (bandeau
  // ci-dessus) ou puce SSS/User Story/test cliquée dans la mission map
  // (fiche d'activité, vue par persona) : produit, sous-onglet de
  // "Spécification et VV" et, le cas échéant, élément à montrer. Effacé
  // dès qu'on quitte l'écran Produits, pour ne pas forcer la sélection
  // lors d'une visite ultérieure par la barre latérale.
  const [productFocus, setProductFocus] = useState<{ productId: string; subTab: SpecVVItemKind; itemId?: string } | null>(
    null,
  )
  useEffect(() => {
    if (view !== 'products') {
      setProductFocus(null)
      setConopsFocus(null)
      setProductEntry(null)
    }
  }, [view])
  // Étape du parcours CONOPS sur laquelle ouvrir un produit (accueil,
  // barre latérale, retour depuis une mission) — consommée une fois.
  // missionId / cartoMode : mission (onglet de Cartographier) et sous-onglet
  // à ouvrir — une mission rattachée à un produit s'ouvre dans le parcours.
  const [productEntry, setProductEntry] = useState<{ productId: string; step: JourneyStep; missionId?: string; cartoMode?: CartoMode } | null>(null)
  // Objet stable (ProductsScreen l'applique dans un effet) : recalculé
  // seulement quand l'entrée change.
  const initialCarto = useMemo(
    () =>
      productEntry?.missionId
        ? { productId: productEntry.productId, missionId: productEntry.missionId, mode: productEntry.cartoMode ?? ('map' as CartoMode) }
        : undefined,
    [productEntry],
  )
  // Sur téléphone, le menu en surimpression masquerait l'écran choisi :
  // replié sans toucher à la préférence enregistrée (celle du poste).
  function foldSidebarOnPhone() {
    if (isPhone()) setSidebarCollapsed(true)
  }
  function openProductJourney(productId: string, step: JourneyStep) {
    foldSidebarOnPhone()
    setProductEntry({ productId, step })
    void showProducts()
  }
  // Scénario opérationnel du CONOPS à montrer : dans l'onglet CONOPS du
  // produit (« Ouvrir dans le CONOPS » depuis le diagramme) ou sur le
  // diagramme Cible de la mission (« Voir sur la carte » depuis le
  // CONOPS). Consommés une fois : effacés en quittant l'écran ou l'onglet.
  const [conopsFocus, setConopsFocus] = useState<{ productId: string; scenarioId: string } | null>(null)
  const [diagramScenario, setDiagramScenario] = useState<{ id: string } | null>(null)
  useEffect(() => {
    if (tab !== 'diagramme' || view !== 'project') setDiagramScenario(null)
  }, [tab, view])
  // Un message purement explicatif ("pourquoi rien n'a été généré")
  // concerne la mission ouverte : il disparaît quand on en change. Les
  // bilans d'une génération (qui nomment leur mission) restent visibles.
  useEffect(() => {
    setSpecPipeline((prev) => (prev?.kind === 'info' ? null : prev))
  }, [project?.id])

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // stockage indisponible (navigation privée...) : la préférence ne survivra pas au rechargement
      }
      return next
    })
  }

  // Ouverture de la visite guidée (premier chargement, ou "Revoir la
  // visite guidée") : mémorise l'état réel (une seule fois — un effet qui
  // s'exécuterait à chaque changement d'étape écraserait la sauvegarde
  // avec l'état DÉJÀ modifié par la visite), installe la mission de
  // démonstration (tourDemoProject.ts, jamais persistée) et déplie la
  // barre latérale (les cibles de l'étape 1 — .new-project — y vivent, et
  // une barre repliée les masquerait).
  useEffect(() => {
    if (!tourOpen) return
    if (!preTourStateRef.current) {
      preTourStateRef.current = { project, tab, view, activeVariant, sidebarCollapsed, products }
    }
    setView('products')
    setProject(TOUR_DEMO_PROJECT)
    setActiveVariant('current')
    setSidebarCollapsed(false)
    // Produit fictif associé à TOUR_DEMO_PROJECT (Phase 5 du plan Produit/
    // Vision/KPI) — même bascule que `project` ci-dessus, pour que
    // l'étape "Produits" (view: 'products') ait un vrai arbre de KPI à
    // montrer plutôt que la vraie liste (potentiellement vide) de
    // l'utilisateur.
    setProducts([TOUR_DEMO_PRODUCT])
    // Snapshot volontairement pris une seule fois par ouverture (voir le
    // commentaire ci-dessus) : ne doit PAS se redéclencher sur
    // project/tab/view/activeVariant/sidebarCollapsed/products, seulement
    // sur tourOpen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourOpen])

  // Bascule l'onglet ET la vue affichés à chaque étape (voir
  // TOUR_STEPS[i].tab/view, tourSteps.ts) — l'étape 1 (ni l'un ni l'autre)
  // n'y touche pas, elle pointe un élément de la barre latérale, visible
  // quel que soit l'onglet/la vue actifs. `view` retombe sur 'project' par
  // défaut (le fonctionnement habituel, piloté par `tab`) dès qu'une
  // étape ne la précise pas — sans ce else, une étape sans `view` après
  // l'étape "Produits" (view: 'products') laisserait la vue Produits
  // affichée au lieu de revenir sur le diagramme/l'édition attendus.
  useEffect(() => {
    if (!tourOpen) return
    setView('products')
  }, [tourOpen, tourStep])

  // "Passer" et "Terminer" de la visite guidée (WelcomeTour.tsx) déclenchent
  // tous deux ce même geste : une fois vue (même partiellement), elle ne se
  // rouvre plus seule — seul "Revoir la visite guidée" (sidebar) la
  // rouvre explicitement, sans re-toucher au stockage (déjà à '1').
  // Restaure l'état capturé à l'ouverture (projet réellement ouvert,
  // onglet, vue, variante, sidebar) plutôt que de laisser la mission de
  // démonstration affichée.
  function closeTour() {
    setTourOpen(false)
    setTourStep(0)
    const prev = preTourStateRef.current
    preTourStateRef.current = null
    if (prev) {
      setProject(prev.project)
      setTab(prev.tab)
      setView(prev.view)
      setActiveVariant(prev.activeVariant)
      setSidebarCollapsed(prev.sidebarCollapsed)
      setProducts(prev.products)
    }
    // Aucune mission n'était ouverte avant la visite — cas courant du tout
    // premier chargement : l'effet d'installation de la démo (ci-dessus)
    // se déclenche au montage, avant qu'un clic ait pu ouvrir quoi que ce
    // soit, donc `prev.project` vaut `null` même si des missions existent
    // déjà côté serveur. Sans ce repli, fermer la visite renvoyait
    // l'utilisateur sur l'écran vide "créez votre première mission" alors
    // qu'une mission existe et apparaît juste en dessous dans la barre
    // latérale — ouvre donc automatiquement la plus récemment modifiée.
    if (!prev?.project) {
      api.listProjects().then((list) => {
        if (list.length === 0) return
        const mostRecent = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        void handleOpen(mostRecent.id)
      })
    }
    // Relance systématiquement un chargement réel des produits, même si
    // `prev.products` vient d'être restauré : au tout premier chargement
    // (le seul cas où la visite s'ouvre automatiquement), le snapshot
    // ci-dessus a été pris AVANT que le refreshProducts() du montage
    // n'ait eu le temps de répondre (voir tourOpenRef, refreshProducts) —
    // prev.products vaudrait alors encore `null`, laissant l'écran
    // Produits bloqué sur "Chargement…" jusqu'au prochain rechargement de
    // page. Un second appel ici est un GET idempotent et sans coût
    // perceptible dans le cas contraire (revisite via "Revoir la visite
    // guidée", où prev.products était déjà la vraie liste).
    refreshProducts()
    try {
      localStorage.setItem(WELCOME_TOUR_SEEN_KEY, '1')
    } catch {
      // stockage indisponible (navigation privée...) : la visite guidée réapparaîtra au prochain chargement
    }
  }

  const refreshList = () => api.listProjects().then(setSummaries)
  // Index transverse acteur -> missions (écran Acteurs), tenu à jour au
  // niveau du shell plutôt que chargé paresseusement par
  // ActorMissionsScreen : rafraîchi à chaque sauvegarde de projet
  // (handleSaved ci-dessous), pour que l'écran Acteurs reflète toujours
  // les dernières données sauvegardées sans action manuelle (ADR-046).
  const refreshActors = () =>
    api
      .listActors()
      .then((list) => {
        setActors(list)
        setActorsError(null)
      })
      .catch((e) => setActorsError(String(e)))
  // Index des produits (écran Produits), rafraîchi au montage ET après
  // toute création/sauvegarde/suppression de produit — même patron que
  // refreshActors ci-dessus. Ignore sa propre résolution pendant que la
  // visite guidée est ouverte (tourOpenRef, pas `tourOpen` — cette
  // fermeture ne se recrée pas à chaque rendu, elle capturerait une
  // valeur périmée) : sans cette garde, l'appel déclenché au montage
  // pourrait répondre APRÈS que la visite ait basculé sur le produit de
  // démonstration (voir l'effet d'ouverture ci-dessus) et écraser
  // silencieusement cette démo par la vraie liste (potentiellement vide)
  // pendant que la visite est encore affichée. closeTour() relance un
  // appel non filtré à la fermeture pour rattraper ce chargement ignoré.
  const refreshProducts = () =>
    api
      .listProducts()
      .then((list) => {
        if (tourOpenRef.current) return
        setProducts(list)
        setProductsError(null)
      })
      .catch((e) => {
        if (tourOpenRef.current) return
        setProductsError(String(e))
      })
  // Persiste un produit modifié hors de l'écran Produits (ProcessDiagram.
  // tsx -> ActivityDetailModal.tsx -> PainPointSolutionsModal.tsx, qui y
  // ajoute la SSS/le test générés pour un point de friction résolu — voir
  // api/types.ts, les spécifications/tests vivent désormais sur Product)
  // et ExportImportMenu.tsx (import Excel). Pas de debounce ici,
  // contrairement à l'autosave de ProductsScreen.tsx : un geste ponctuel,
  // pas une frappe continue.
  async function handleProductChange(updated: Product) {
    try {
      await api.saveProduct(updated)
      refreshProducts()
    } catch (e) {
      setProductsError(String(e))
    }
  }

  // Après toute sauvegarde d'un projet (Édition, Diagramme, Vue par
  // persona) : la liste de projets ET l'index d'acteurs peuvent
  // tous deux avoir changé (nom de projet, acteurs ajoutés/renommés...) —
  // un projet peut aussi avoir changé de productId (sélecteur "Produit
  // associé"), d'où le rafraîchissement de la liste de projets ici, dont
  // ProductsScreen se sert pour lister les missions rattachées à un
  // produit.
  const handleSaved = () => {
    refreshList()
    refreshActors()
  }

  // Sauvegarde effective — voir le commentaire sur dirtyRef/savingRef
  // ci-dessus. N'utilise jamais `project` capturé par une fermeture (qui
  // pourrait être périmé au moment où un retentative différée se déclenche),
  // toujours projectRef.current, tenu à jour à chaque rendu.
  async function runSave() {
    const current = projectRef.current
    if (!current || !dirtyRef.current || savingRef.current || missionConflictRef.current) return
    savingRef.current = true
    dirtyRef.current = false
    setSaveStatus('saving')
    setSaveErrorMsg(null)
    try {
      const saved = await api.saveProject(current)
      // Ne remplace l'état local par la réponse du serveur que s'il n'a
      // pas bougé pendant l'envoi : une modification arrivée entre-temps
      // (frappe, ou liens de traçabilité posés par la chaîne SSS → User
      // Stories → tests, voir runAutoSpecPipeline) serait sinon effacée
      // par cette version plus ancienne — elle a remis dirtyRef à true et
      // sera envoyée par la reprise du `finally` ci-dessous.
      setProject((prev) => (prev === current ? saved : prev))
      setSaveStatus('saved')
      setSavedAt(new Date().toLocaleTimeString())
      handleSaved()
    } catch (e) {
      setSaveStatus('error')
      setSaveErrorMsg(String(e))
      if (e instanceof ConflictError) {
        // Pas de nouvel essai : il écraserait l'autre version. L'utilisateur
        // choisit (bandeau) ; sa modification reste à l'écran.
        setMissionConflict(normalizeProject(e.current as Project))
      } else {
        dirtyRef.current = true // à retenter — rien n'a été perdu
      }
    } finally {
      savingRef.current = false
      // Une modification est arrivée pendant l'envoi (dirtyRef remis à
      // true par handleWorkingChange, ou par l'échec ci-dessus) : la
      // reprendre maintenant plutôt qu'attendre un hypothétique prochain
      // changement de `project` qui ne viendrait peut-être jamais.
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
    // doit déclencher cet effet QUE sur un changement de `project`, pas à
    // chaque rendu — même choix que SettingsModal.tsx (tableau de
    // dépendances volontairement incomplet).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project])

  useEffect(() => {
    refreshList()
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false))
    refreshActors()
    refreshProducts()
  }, [])

  useEffect(() => {
    api
      .getSettings()
      .then((s) => setLlmConfigured(s.configured))
      .catch(() => setLlmConfigured(false))
  }, [])

  // Réinitialise l'état de sauvegarde automatique à l'ouverture/création
  // d'un projet : le contenu qui vient d'arriver du serveur n'est jamais
  // "sale" (dirtyRef à false), et l'indicateur ne doit pas continuer à
  // afficher l'état de la mission précédente.
  function resetAutosaveState() {
    dirtyRef.current = false
    setSaveStatus('idle')
    setSaveErrorMsg(null)
    setSavedAt(null)
    setMissionConflict(null)
  }

  // Toute modification est enregistrée automatiquement, sans bouton
  // (demande utilisateur) : une modification encore en attente de son
  // délai (moins d'une seconde) est envoyée tout de suite quand on ouvre
  // une autre mission, plutôt que perdue (resetAutosaveState remet
  // dirtyRef à false pour la mission suivante).
  // Attendue avant de relire une mission : rouvrir la même (lien depuis le
  // produit) ne doit jamais relire une version antérieure à cet envoi.
  async function flushPendingMissionSave() {
    const current = projectRef.current
    if (!current || !dirtyRef.current || tourOpenRef.current) return
    dirtyRef.current = false
    try {
      await api.saveProject(current)
      handleSaved()
    } catch (e) {
      if (e instanceof ConflictError) setMissionConflict(normalizeProject(e.current as Project))
      else setError(String(e))
    }
  }

  // Lot E1 — conflit d'enregistrement de la mission ouverte : recharger la
  // version enregistrée par l'autre (la sienne est abandonnée), ou garder
  // la sienne (elle remplace l'autre).
  function reloadConflictedMission() {
    if (!missionConflict) return
    setProject(missionConflict)
    resetAutosaveState()
    setMissionConflict(null)
    void refreshList()
  }
  async function keepMyMission() {
    const mine = projectRef.current
    if (!mine) return
    try {
      const saved = await api.saveProject(mine, { force: true })
      setProject((prev) => (prev === mine ? saved : prev))
      setMissionConflict(null)
      setSaveStatus('saved')
      setSaveErrorMsg(null)
      setSavedAt(new Date().toLocaleTimeString())
      handleSaved()
    } catch (e) {
      setError(String(e))
    }
  }

  // Écriture du parcours (Exiger : liens de traçabilité ; rattachement,
  // versions…) sur la mission OUVERTE dans l'espace de travail : appliquée
  // à sa version en cours d'édition puis enregistrée aussitôt par la
  // sauvegarde de l'espace de travail. Écrire à côté, sur une copie relue,
  // était défait à la sauvegarde automatique suivante de la mission
  // ouverte (copie plus ancienne envoyée en dernier). false si la mission
  // n'est pas ouverte : l'appelant l'enregistre lui-même.
  async function writeOpenMission(missionId: string, update: (mission: Project) => Project): Promise<boolean> {
    const open = projectRef.current
    if (!open || open.id !== missionId || tourOpenRef.current) return false
    const next = update(open)
    if (next === open) return true
    projectRef.current = next
    dirtyRef.current = true
    setProject(next)
    // Un envoi déjà en cours repartira de lui-même (dirtyRef) à sa fin.
    await runSave()
    return true
  }

  // Écran Produits (dont l'onglet CONOPS, assemblé depuis les missions) :
  // la modification de mission encore en attente est envoyée AVANT, et la
  // liste des produits relue, pour que l'écran parte des dernières
  // informations des missions et du produit (demande utilisateur : le
  // CONOPS doit refléter les mises à jour).
  async function showProducts() {
    await flushPendingMissionSave()
    refreshProducts()
    setView('products')
  }

  // Champ du haut de la barre latérale : crée un PRODUIT et ouvre son
  // parcours (demande utilisateur) — ses missions se créent ensuite à
  // l'étape Cartographier.
  async function handleCreate() {
    if (!newName.trim()) return
    await flushPendingMissionSave()
    try {
      const created = await api.createProduct(newName.trim())
      setNewName('')
      await refreshProducts()
      openProductJourney(created.id, 'cadrer')
    } catch (e) {
      setError(String(e))
    }
  }

  // `target` : ouvre directement la variante Cible sur le diagramme — lien
  // "activité" depuis la vue produit (ProductSpecVVPanel.tsx), où seules
  // les activités Cible sont tracées.
  // scenarioId : scénario du CONOPS à afficher sur le diagramme Cible.
  async function handleOpen(id: string, options?: { target?: boolean; scenarioId?: string }) {
    foldSidebarOnPhone()
    const productId = summaries.find((s) => s.id === id)?.productId
    if (productId && !tourOpen) {
      openMissionInJourney(id, productId, { target: options?.target, scenarioId: options?.scenarioId })
      return
    }
    await flushPendingMissionSave()
    try {
      const opened = await api.getProject(id)
      setProject(opened)
      setInitialActorId(undefined)
      const onTarget = Boolean(options?.target && opened.target)
      setActiveVariant(onTarget ? 'target' : 'current')
      const empty = !onTarget && isEmptyMission(opened)
      setTab(empty ? 'edition' : 'diagramme')
      setGenerateOpen(empty)
      setDiagramScenario(onTarget && options?.scenarioId ? { id: options.scenarioId } : null)
      resetAutosaveState()
      setView('project')
    } catch (e) {
      setError(String(e))
    }
  }

  // "Ouvrir cette mission" depuis l'écran transverse Acteurs : ouvre ce
  // projet comme handleOpen, mais atterrit directement sur l'onglet Vue
  // par acteur avec l'acteur déjà consulté présélectionné, plutôt que de
  // laisser l'utilisateur le rechercher à nouveau.
  // variant 'target' : persona créé dans la Cible seulement — la vue par
  // persona s'ouvre sur la Cible, où il existe.
  async function handleOpenFromActorMissions(projectId: string, actorId: string, variant?: 'target') {
    const productId = summaries.find((s) => s.id === projectId)?.productId
    if (productId && !tourOpen) {
      openMissionInJourney(projectId, productId, { mode: 'personas', target: variant === 'target', actorId })
      return
    }
    await flushPendingMissionSave()
    try {
      const opened = await api.getProject(projectId)
      setProject(opened)
      setInitialActorId(actorId)
      setActiveVariant(variant === 'target' && opened.target ? 'target' : 'current')
      resetAutosaveState()
      setTab('acteur')
      setGenerateOpen(false)
      setView('project')
    } catch (e) {
      setError(String(e))
    }
  }

  // Confirmation requise : suppression irréversible d'une mission entière
  // (personas, phases, activités, interactions, spécifications, tests,
  // cible éventuelle) — même garde-fou que handleDeleteTarget ci-dessous,
  // pour une action à la portée bien plus large.
  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Supprimer définitivement la mission « ${name} » ? Cette action est irréversible.`)) return
    try {
      await api.deleteProject(id)
      if (project?.id === id) setProject(null)
      await refreshList()
      refreshActors()
    } catch (e) {
      setError(String(e))
    }
  }

  // Crée la cible de la mission ouverte (copie indépendante complète de
  // l'état actuel, voir activeVariant.ts) et bascule dessus — jamais un
  // second projet dans le panneau de gauche (remplace CreateVariantModal).
  async function handleCreateTarget() {
    if (!project) return
    setCreatingTarget(true)
    try {
      const updated = await api.saveProject(createTargetFromCurrent(project))
      setProject(updated)
      setActiveVariant('target')
      // Le parcours (Scénariser, Éprouver…) relit les missions quand la
      // liste change : sans ce rafraîchissement, la Cible créée restait
      // invisible hors de la Carte (retour utilisateur : « je viens de
      // créer une cible, c'est toujours pareil »).
      void refreshList()
      if (updated.productId) {
        runMissionSpecJob(updated)
      } else {
        setSpecPipeline({ kind: 'info', message: `Cible créée. Cette mission n'est liée à aucun produit : ${NOT_LINKED_HINT}` })
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setCreatingTarget(false)
    }
  }

  // Lot B de l'audit : Cible d'une mission créée depuis une étape du
  // parcours (Scénariser, Éprouver, fiche d'un scénario) sans passer par
  // Cartographier. Mission ouverte : même chemin que « + Créer la cible » ;
  // sinon relue, copiée de son Actuel, enregistrée — puis même chaîne
  // SSS → User Stories → tests. Une erreur remonte à l'appelant.
  async function createTargetFor(missionId: string) {
    const open = projectRef.current
    if (open?.id === missionId) {
      if (!open.target) await handleCreateTarget()
      return
    }
    const mission = await api.getProject(missionId)
    if (!mission.target) {
      const updated = await api.saveProject(createTargetFromCurrent(mission))
      if (updated.productId) runMissionSpecJob(updated)
    }
    await refreshList()
  }

  // Lot C : second produit d'exemple (centre d'appels d'urgence 112),
  // enregistré comme un produit ordinaire puis ouvert sur son parcours.
  async function handleLoadExample() {
    setLoadingExample(true)
    try {
      await flushPendingMissionSave()
      const productId = await loadEmergencyExample(api)
      await Promise.all([refreshProducts(), refreshList()])
      openProductJourney(productId, 'cadrer')
    } catch (e) {
      setError(String(e))
    } finally {
      setLoadingExample(false)
    }
  }

  // Génération en langage naturel terminée (NlInput.tsx) : bascule sur
  // l'onglet Édition comme avant, puis enchaîne la chaîne SSS → User
  // Stories → tests quand elle a un sens — décision utilisateur
  // ("automatique après la mission"), restreinte à ce qui est traçable :
  // seule la Cible d'une mission liée à un produit participe à la
  // traçabilité (voir api/types.ts, Product.specifications). Dans les
  // autres cas, un message dit pourquoi rien n'a été généré et quoi faire,
  // plutôt qu'un silence qui passerait pour un oubli.
  function handleNlGenerated(updatedWorking: Project) {
    setTab('edition')
    // Le panneau se referme : l'ébauche générée apparaît juste dessous.
    setGenerateOpen(false)
    if (!project || tourOpen) return
    const root = fromWorkingProject(project, updatedWorking, activeVariant)
    if (!root.productId) {
      setSpecPipeline({
        kind: 'info',
        message: `SSS, User Stories et tests non générés : cette mission n'est liée à aucun produit — ${NOT_LINKED_HINT}`,
      })
      return
    }
    if (activeVariant !== 'target' || !root.target) {
      setSpecPipeline({
        kind: 'info',
        message: root.target
          ? "SSS, User Stories et tests non générés : seule la variante Cible est tracée vers le produit, or cette génération portait sur l'état Actuel. Basculez sur « Cible » pour y décrire l'évolution : la chaîne se lancera à la prochaine génération."
          : "SSS, User Stories et tests non générés : seule la variante Cible est tracée vers le produit. Créez-la avec « + Créer la cible » (copie de l'état Actuel) : la chaîne se lancera automatiquement.",
      })
      return
    }
    runMissionSpecJob(root)
  }

  // Toute génération d'exigences (SSS, User Stories, tests ; depuis une
  // mission ou depuis le produit) passe par ici : portée par le shell, elle
  // continue quel que soit l'onglet, la vue ou la mission affichés pendant
  // ce temps (demande utilisateur), et applique son résultat au produit
  // ENREGISTRÉ (relu puis fusionné, voir executeSpecJob) plutôt qu'à l'état
  // d'un écran qui a pu disparaître entre-temps. Une seule à la fois : deux
  // générations concurrentes sur le même produit numéroteraient leurs
  // SSS/US/tests en parallèle à partir de la même version.
  async function runSpecJob(job: SpecJob, label: string) {
    if (tourOpenRef.current) return
    const productId = job.productId
    if (specPipelineRunningRef.current) {
      setSpecPipeline({
        kind: 'warning',
        message: `${label} : non lancée, une autre génération est déjà en cours — relancez-la une fois celle-ci terminée.`,
        productId,
      })
      return
    }
    specPipelineRunningRef.current = true
    setRunningProductId(productId)
    setSpecPipeline({ kind: 'running', message: `${label} : préparation…`, productId })
    try {
      const outcome = await executeSpecJob(job, {
        getProduct: api.getProduct,
        saveProduct: api.saveProduct,
        getProject: api.getProject,
        saveProject: api.saveProject,
        // Mission ouverte : liens AJOUTÉS à sa version la plus récente, dans
        // l'état du shell — sa sauvegarde automatique les enregistre.
        applyLinksToOpenMission: (missionId, links, validSpecIds) => {
          const open = projectRef.current
          if (open?.id !== missionId) return false
          if (withTraceLinks(open, links, validSpecIds) !== open) {
            dirtyRef.current = true
            setProject((prev) => (prev && prev.id === missionId ? withTraceLinks(prev, links, validSpecIds) : prev))
          }
          return true
        },
        onProgress: (message) => setSpecPipeline({ kind: 'running', message: `${label} — ${message}`, productId }),
      })
      if (outcome.before && outcome.after) {
        const event: GenerationEvent = { productId, before: outcome.before, after: outcome.after, links: outcome.links }
        generationListenersRef.current.forEach((listener) => listener(event))
      }
      if (outcome.links.size > 0) refreshList()
      refreshProducts()
      setSpecPipeline({ kind: outcome.kind, message: `${label} : ${outcome.summary}`, productId })
    } finally {
      specPipelineRunningRef.current = false
      setRunningProductId(null)
    }
  }

  const runMissionSpecJob = (mission: Project) => {
    if (!mission.productId) return
    void runSpecJob({ kind: 'mission', productId: mission.productId, mission }, `Cible de « ${mission.name} »`)
  }

  // start/subscribe stables (les écrans s'y abonnent dans des effets) ;
  // start appelle toujours la version courante de runSpecJob.
  const runSpecJobRef = useRef(runSpecJob)
  runSpecJobRef.current = runSpecJob
  const startSpecJob = useCallback((job: SpecJob, label: string) => void runSpecJobRef.current(job, label), [])
  const subscribeToGeneration = useCallback((listener: (event: GenerationEvent) => void) => {
    generationListenersRef.current.add(listener)
    return () => {
      generationListenersRef.current.delete(listener)
    }
  }, [])
  const specGeneration: SpecGenerationApi = useMemo(
    () => ({ runningProductId, start: startSpecJob, subscribe: subscribeToGeneration }),
    [runningProductId, startSpecJob, subscribeToGeneration],
  )

  // Symétrique de handleCreateTarget : retire la cible, sans toucher à
  // l'état Actuel. Confirmation requise (perte du travail propre à la
  // cible, hors historique des versions) — même garde-fou que l'import
  // Excel, seule autre opération destructive de remplacement de cet écran
  // (voir ExportImportMenu.tsx). Rebascule sur Actuel si la cible
  // supprimée était la variante affichée : rester sur 'target' afficherait
  // alors l'état Actuel par défaut de toWorkingProject (project.target
  // absent) sans le signaler, une confusion à éviter (ADR-062, même
  // raison que le bouton radio explicite Actuel/Cible).
  async function handleDeleteTarget() {
    if (!project?.target) return
    if (!window.confirm('Supprimer la cible de cette mission ? L\'état Actuel ne sera pas affecté.')) return
    try {
      const updated = await api.saveProject(removeTargetFromProject(project))
      setProject(updated)
      if (activeVariant === 'target') setActiveVariant('current')
      void refreshList()
    } catch (e) {
      setError(String(e))
    }
  }

  // Projection du projet réel vers la version consommée par les onglets
  // (voir activeVariant.ts) — identité en 'current', recopie de la cible
  // en 'target'. handleWorkingChange fait le trajet inverse à chaque
  // modification remontée par un onglet.
  const workingProject = project ? toWorkingProject(project, activeVariant) : null
  // Produit associé à la mission ouverte (si tel est le cas) — transmis à
  // ExportImportMenu.tsx pour que l'export Excel inclue vision/
  // différenciateurs/piliers/KPI du produit et que l'import résolve les
  // noms de KPI de la colonne "KPI liés" vers leurs ids (voir exportExcel.
  // ts/importExcel.ts). linkedMissionNames : les AUTRES missions
  // rattachées à ce même produit (summaries est déjà tenu à jour par
  // refreshList, aucune requête dédiée) — exportées à titre indicatif,
  // un produit pouvant être lié à plusieurs missions (ADR Phase 1 Produit).
  const currentProduct = products?.find((p) => p.id === workingProject?.productId) ?? null
  const linkedMissionNames = currentProduct
    ? summaries.filter((s) => s.productId === currentProduct.id && s.id !== workingProject?.id).map((s) => s.name)
    : []
  // Filtre de la sidebar (voir MISSION_FILTER_THRESHOLD) — ne filtre que
  // l'AFFICHAGE de la liste, jamais les missions elles-mêmes : même
  // principe que ListFilterInput partout ailleurs dans l'app.
  const missionFilterQuery = missionFilter.trim().toLowerCase()
  const filteredSummaries = missionFilterQuery
    ? summaries.filter((s) => s.name.toLowerCase().includes(missionFilterQuery))
    : summaries
  // Regroupement par produit, dans l'ordre des produits ; les missions sans
  // produit (ou d'un produit inconnu) ferment la liste.
  const missionGroups: { productId: string | null; name: string; missions: ProjectSummary[] }[] = []
  // Tous les produits, même sans mission (la barre latérale est l'entrée
  // des parcours depuis le retrait du bouton « Produits ») — sauf pendant
  // une recherche, qui ne garde que les produits dont une mission répond.
  for (const p of products ?? []) {
    const own = filteredSummaries.filter((s) => s.productId === p.id)
    if (own.length > 0 || !missionFilterQuery) missionGroups.push({ productId: p.id, name: p.name, missions: own })
  }
  const grouped = new Set(missionGroups.flatMap((g) => g.missions.map((m) => m.id)))
  const loose = filteredSummaries.filter((s) => !grouped.has(s.id))
  if (loose.length > 0) missionGroups.push({ productId: null, name: 'Sans produit', missions: loose })
  // Ignore toute modification pendant la visite guidée : le projet affiché
  // est alors TOUR_DEMO_PROJECT (tourDemoProject.ts), jamais persisté —
  // un onglet reste monté et câblé normalement (aucune complexité en plus
  // à gérer dans NlInput/ProcessDiagram/etc.), mais toute interaction
  // avec lui (normalement bloquée par le calque plein écran de
  // WelcomeTour.tsx, sauf pour un raccourci clavier global comme Ctrl+Z
  // du diagramme) reste sans effet plutôt que de tenter une sauvegarde
  // vouée à échouer (projet fictif, absent du serveur).
  function handleWorkingChange(updated: Project) {
    if (!project || tourOpen) return
    dirtyRef.current = true
    setProject(fromWorkingProject(project, updated, activeVariant))
  }

  // Changement remonté depuis la vue de comparaison (VariantComparisonScreen) :
  // celle-ci route déjà chaque modification vers la bonne moitié du projet
  // réel (fromWorkingProject par panneau) avant d'appeler ceci — contrairement
  // à handleWorkingChange ci-dessus, pas de second passage par activeVariant.
  // Puce SSS/User Story/test cliquée dans la mission map : ouvre l'élément
  // dans l'écran Produits (sous-onglet de "Spécification et VV" où il
  // s'édite). La mission reste ouverte et sauvegardée automatiquement.
  const openProductItem: OpenProductItem | undefined =
    project?.productId && !tourOpen
      ? (subTab, itemId) => {
          setProductEntry(null)
          setProductFocus({ productId: project.productId!, subTab, itemId })
          void showProducts()
        }
      : undefined
  // Seule la Cible est tracée vers le produit : en vue Actuel, "aucune
  // spécification" serait trompeur — on dit où regarder à la place.
  const traceHint =
    project && activeVariant === 'current' && project.productId
      ? project.target
        ? 'Spécifications, User Stories et tests sont tracés sur la variante Cible : basculez sur « Cible » pour les voir.'
        : "Spécifications, User Stories et tests sont tracés sur la variante Cible, que cette mission n'a pas encore : « + Créer la cible » lance leur génération."
      : undefined

  // Barre Actuel/Cible + état de la sauvegarde automatique : écran Mission
  // et espace de travail d'une mission dans le parcours CONOPS.
  // onCompare : comparaison sur place (parcours) ; par défaut, l'écran de
  // comparaison de la mission.
  function variantRow(onCompare: () => void = () => setView('compare')) {
    if (!project) return null
    return (
      <div className="variant-toggle-row">
        <VariantToggle
          project={project}
          active={activeVariant}
          onSwitch={setActiveVariant}
          onCreateTarget={handleCreateTarget}
          onDeleteTarget={handleDeleteTarget}
          onCompare={onCompare}
          creating={creatingTarget}
        />
        {/* Sauvegarde automatique (voir runSave ci-dessus) — un seul
            indicateur pour tous les onglets, plus de bouton
            "Sauvegarder" ni de message par onglet. */}
        <span className="autosave-status" aria-live="polite">
          {saveStatus === 'saving' && 'Sauvegarde…'}
          {saveStatus === 'saved' && savedAt && `Sauvegardé à ${savedAt}`}
          {saveStatus === 'error' && (
            <span className="autosave-status-error">
              Échec de la sauvegarde : {saveErrorMsg}
              <button
                type="button"
                onClick={() => {
                  dirtyRef.current = true
                  void runSave()
                }}
              >
                Réessayer
              </button>
            </span>
          )}
        </span>
      </div>
    )
  }

  // Espace de travail d'une mission DANS le parcours CONOPS (étape
  // Cartographier, sous-menus Diagramme et Édition) — demande utilisateur :
  // éditer la carte sans quitter le parcours. Même état que l'écran
  // Mission (projet ouvert, variante, sauvegarde automatique) : chaque
  // enregistrement rafraîchit la liste des missions, donc le parcours.
  async function loadMissionInJourney(id: string) {
    if (projectRef.current?.id === id) return
    await flushPendingMissionSave()
    try {
      const opened = await api.getProject(id)
      setProject(opened)
      // Persona présélectionné : seulement s'il a été demandé pour CETTE
      // mission (« Ouvrir cette mission » de l'écran Personas).
      setInitialActorId((current) => (pendingJourneyActorRef.current?.missionId === id ? current : undefined))
      pendingJourneyActorRef.current = null
      setActiveVariant(opened.target ? 'target' : 'current')
      setDiagramScenario(null)
      setJourneyCompare(false)
      // Mission vide : on vient la décrire — le panneau de génération
      // s'ouvre, comme sur l'écran Mission.
      setJourneyGenerateOpen(isEmptyMission(opened))
      setJourneyScenario((current) => (current?.missionId === id ? current : null))
      resetAutosaveState()
    } catch (e) {
      setError(String(e))
    }
  }

  // Filet de sécurité : si l'écran Mission se retrouve sur une mission
  // rattachée (fermeture de la visite guidée, ouverture automatique de la
  // dernière mission…), elle part dans son parcours.
  useEffect(() => {
    if (view === 'project' && project?.productId && !tourOpen) openMissionInJourney(project.id, project.productId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, project?.id, project?.productId, tourOpen])

  // Ouvre une mission rattachée à un produit dans son parcours : étape
  // Cartographier, onglet de la mission, sous-onglet demandé (Carte par
  // défaut). L'écran Mission ne sert plus qu'aux missions sans produit
  // (et à la visite guidée).
  const pendingJourneyActorRef = useRef<{ missionId: string } | null>(null)
  function openMissionInJourney(
    missionId: string,
    productId: string,
    opts: { mode?: CartoMode; target?: boolean; scenarioId?: string; actorId?: string } = {},
  ) {
    setJourneyScenario(opts.scenarioId ? { missionId, scenario: { id: opts.scenarioId } } : null)
    setInitialActorId(opts.actorId)
    pendingJourneyActorRef.current = opts.actorId ? { missionId } : null
    if (projectRef.current?.id === missionId) {
      // Déjà chargée : seule la variante demandée s'applique.
      if (opts.target && projectRef.current.target) setActiveVariant('target')
      setJourneyCompare(false)
    }
    setProductEntry({ productId, step: 'cartographier', missionId, cartoMode: opts.mode ?? 'map' })
    void showProducts()
  }

  function renderMissionWorkspace(
    mode: MissionWorkspaceMode,
    opts: { onOpenScenario: (scenarioId: string) => void; onOpenProductItem: OpenProductItem },
  ) {
    if (!project || !workingProject) return null
    const productId = project.productId
    const chooseMapView = (next: MapView) => {
      setJourneyMapView(next)
      storeView(next)
    }
    const shown = activeVariant === 'target' && project.target ? 'target' : 'current'
    return (
      <div className="journey-workspace" data-mission={project.id}>
        <div className="journey-workspace-bar">
          {variantRow(() => setJourneyCompare(true))}
          <div className="journey-workspace-actions">
            {/* Les actions de l'ancien écran Mission, rapatriées dans le
                parcours : générer depuis un texte ou un PDF, export /
                import Excel et historique des versions. */}
            <button
              type="button"
              className="tabs-action"
              aria-pressed={journeyGenerateOpen}
              onClick={() => setJourneyGenerateOpen(true)}
            >
              <Sparkles size={15} aria-hidden="true" /> Générer (langage naturel)
            </button>
            <ExportImportMenu
              project={workingProject}
              product={currentProduct}
              onProductChange={handleProductChange}
              linkedMissionNames={linkedMissionNames}
              onChange={handleWorkingChange}
              onShowHistory={() => setHistoryOpen(true)}
            />
          </div>
        </div>
        {journeyGenerateOpen && !journeyCompare && (
          <section className="nl-generate" aria-label="Générer en langage naturel">
            <div className="nl-generate-head">
              <h3>
                <Sparkles size={16} aria-hidden="true" /> Décrire la mission en langage naturel
              </h3>
              <button type="button" onClick={() => setJourneyGenerateOpen(false)}>
                Fermer
              </button>
            </div>
            <NlInput
              key={project.id}
              project={workingProject}
              onChange={handleWorkingChange}
              onGenerated={(updated) => {
                setJourneyGenerateOpen(false)
                handleNlGenerated(updated)
              }}
            />
          </section>
        )}
        {journeyCompare ? (
          <VariantComparisonScreen project={project} onChange={handleComparisonChange} onClose={() => setJourneyCompare(false)} />
        ) : mode === 'edition' ? (
          <ProjectEditor
            key={project.id}
            project={workingProject}
            onChange={handleWorkingChange}
            product={currentProduct}
            showProductVersion={activeVariant === 'target'}
            onCreateProductVersion={productId ? (name) => createProductVersion(productId, name) : undefined}
          />
        ) : mode === 'personas' ? (
          <ActorView
            key={project.id}
            project={workingProject}
            onChange={handleWorkingChange}
            initialActorId={initialActorId}
            products={products}
            onOpenProductItem={productId ? opts.onOpenProductItem : undefined}
            traceHint={traceHint}
          />
        ) : (
          <>
            <div className="carto-view-bar">
              <div className="conops-view-switch" role="radiogroup" aria-label="Affichage de la carte">
                <label>
                  <input type="radio" name="carto-map-view" checked={journeyMapView === 'diagram'} onChange={() => chooseMapView('diagram')} />{' '}
                  Diagramme
                </label>
                <label>
                  <input type="radio" name="carto-map-view" checked={journeyMapView === 'table'} onChange={() => chooseMapView('table')} />{' '}
                  Tableau
                </label>
              </div>
              {currentProduct && <p className="journey-mission-summary">{missionMapSummary(currentProduct, project, shown)}</p>}
            </div>
            {journeyMapView === 'table' && currentProduct ? (
              <MissionMapTable product={currentProduct} mission={project} variant={shown} />
            ) : (
              <DiagramErrorBoundary key={project.id}>
                <ProcessDiagram
                  project={workingProject}
                  onChange={handleWorkingChange}
                  isTargetActive={activeVariant === 'target'}
                  rootProject={project}
                  product={currentProduct ?? undefined}
                  onProductChange={handleProductChange}
                  onOpenProductItem={productId ? opts.onOpenProductItem : undefined}
                  traceHint={traceHint}
                  onManageVersions={() => setVersionsOpen(true)}
                  onCreateProductVersion={productId ? (name) => createProductVersion(productId, name) : undefined}
                  initialScenario={journeyScenario?.missionId === project.id ? journeyScenario.scenario : null}
                  onOpenConops={productId ? opts.onOpenScenario : undefined}
                />
              </DiagramErrorBoundary>
            )}
          </>
        )}
        {versionsOpen && currentProduct && (
          <ProductVersionsModal
            product={currentProduct}
            onSaved={refreshProducts}
            getUsage={(versionId) => linkedMissionsVersionUsage(currentProduct.id, versionId)}
            clearMissions={(versionId) => clearVersionInLinkedMissions(currentProduct.id, versionId)}
            onClose={() => setVersionsOpen(false)}
          />
        )}
      </div>
    )
  }


  // Changement du projet RÉEL (Actuel + Cible), pas de la variante
  // affichée : vue de comparaison et onglet "Spécifications et VV" (liens
  // de la Cible, quelle que soit la variante affichée).
  function handleComparisonChange(updated: Project) {
    if (tourOpen) return
    dirtyRef.current = true
    setProject(updated)
  }

  // Versions du produit gérées depuis le diagramme (« Gérer les
  // versions… ») : la mission ouverte est prise dans l'état du shell (plus
  // récent que le serveur) et nettoyée via sa sauvegarde automatique ; les
  // autres missions liées sont relues puis enregistrées directement.
  function otherLinkedMissionIds(productId: string): string[] {
    return summaries.filter((s) => s.productId === productId && s.id !== projectRef.current?.id).map((s) => s.id)
  }
  async function linkedMissionsVersionUsage(productId: string, versionId: string) {
    const open = projectRef.current?.productId === productId ? [projectRef.current] : []
    return versionUsage([...open, ...(await loadMissions(otherLinkedMissionIds(productId)))], versionId)
  }
  // Version créée depuis la fiche d'activité : ajoutée au produit RELU
  // juste avant (une génération ou l'écran Produits ont pu le modifier
  // depuis le dernier rafraîchissement), pour ne rien écraser.
  async function createProductVersion(productId: string, name: string) {
    const { product: updated, version } = addVersion(await api.getProduct(productId), name)
    await api.saveProduct(updated)
    refreshProducts()
    return version
  }
  async function clearVersionInLinkedMissions(productId: string, versionId: string) {
    const open = projectRef.current
    if (open && open.productId === productId) {
      const cleared = clearVersionFromProject(open, versionId)
      if (cleared !== open) handleComparisonChange(cleared)
    }
    await clearVersionInMissions(otherLinkedMissionIds(productId), versionId)
  }

  // Le fournisseur de génération enveloppe tout le shell sans en
  // réindenter le contenu (diff lisible) : les écrans Produits et l'onglet
  // de mission y lancent leurs générations et en suivent l'état.
  return (
    <SpecGenerationContext.Provider value={specGeneration}>
    <GlossaryProvider open={openGlossary}>
    <div className="shell">
      <aside className={`shell-sidebar${sidebarCollapsed ? ' collapsed' : ''}`}>
        <div className="sidebar-top">
          {!sidebarCollapsed && (
            <h1>
              <Logo size={20} />
              Pulse.ConOps
            </h1>
          )}
          <button
            type="button"
            className="sidebar-toggle"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Déplier le menu' : 'Replier le menu'}
            title={sidebarCollapsed ? 'Déplier le menu' : 'Replier le menu'}
          >
            {sidebarCollapsed ? '»' : '«'}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div className="new-project">
            <input
              placeholder="Nouveau produit…"
              aria-label="Nom du nouveau produit"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
            <button type="button" className="btn-primary" onClick={handleCreate}>
              Créer
            </button>
          </div>
        )}

        {/* Zone de défilement bornée à la SEULE liste de missions (flex:1 +
            min-height:0 côté App.css) — audit UX/UI du menu de gauche :
            .shell-sidebar portait auparavant overflow-y sur toute la
            colonne, et .sidebar-bottom ne restait en bas que grâce à
            margin-top:auto, un mécanisme qui cesse de fonctionner dès que
            la liste déborde (vérifié avec 18 missions : Personas/Produits
            se retrouvaient hors du champ visible, atteignables seulement en
            faisant défiler toute la liste). Personas/Produits restent
            désormais toujours visibles, quel que soit le nombre de
            missions. */}
        {!sidebarCollapsed && (
          <div className="sidebar-missions">
            {loading && <p>Chargement…</p>}
            {error && <p className="error">{error}</p>}

            {summaries.length > MISSION_FILTER_THRESHOLD && (
              <ListFilterInput value={missionFilter} onChange={setMissionFilter} placeholder="Rechercher une mission…" />
            )}

            <ul className="project-list">
              {filteredSummaries.length === 0 && missionFilterQuery && (
                <li className="empty">Aucune mission ne correspond à « {missionFilter} ».</li>
              )}
              {/* Missions regroupées par produit (parcours CONOPS) : l'en-tête
                  d'un groupe ouvre le parcours du produit ; les missions
                  sans produit restent en fin de liste. */}
              {missionGroups.map((g) => (
                <Fragment key={g.productId ?? 'none'}>
                  {/* Catégories mises en valeur (demande utilisateur) : un
                      en-tête par produit — icône, nom, nombre de missions —
                      qui ouvre son parcours, et ses missions en retrait
                      dessous, reliées par un filet. */}
                  {missionGroups.length > 1 || g.productId ? (
                    <li className={`project-group${g.productId ? '' : ' project-group-loose'}${view === 'products' && productEntry?.productId === g.productId ? ' active' : ''}`}>
                      {g.productId ? (
                        <button
                          type="button"
                          className="project-group-title"
                          data-product-id={g.productId}
                          onClick={() => openProductJourney(g.productId!, g.missions.length > 0 ? 'cartographier' : 'cadrer')}
                          title="Ouvrir le parcours CONOPS du produit"
                        >
                          <Package size={15} aria-hidden="true" />
                          {/* Libellés explicites (demande utilisateur) :
                              « Produit xxx », puis ses « Mission yyy ». */}
                          <span className="project-kind">Produit</span>
                          <span className="project-group-name">{g.name}</span>
                          <span className="project-group-count" aria-label={`${g.missions.length} mission(s)`}>
                            {g.missions.length}
                          </span>
                        </button>
                      ) : (
                        <span className="project-group-title">
                          <span className="project-group-name">{g.name}</span>
                          <span className="project-group-count">{g.missions.length}</span>
                        </span>
                      )}
                    </li>
                  ) : null}
                  {g.missions.map((s) => (
                    <li
                      key={s.id}
                      className={`${missionGroups.length > 1 || g.productId ? 'in-group' : ''}${view === 'project' && s.id === project?.id ? ' active' : ''}`.trim()}
                    >
                      <button type="button" onClick={() => handleOpen(s.id)}>
                        <span className="project-kind">Mission</span>
                        <span className="project-name-text">{s.name}</span>
                      </button>
                      <button type="button" className="danger" onClick={() => handleDelete(s.id, s.name)}>
                        supprimer
                      </button>
                    </li>
                  ))}
                </Fragment>
              ))}
              {!loading && summaries.length === 0 && <li className="empty">Aucun produit pour l'instant : nommez-le ci-dessus.</li>}
            </ul>
          </div>
        )}

        <div className="sidebar-bottom">
          {/* Missions et Produits retirés (demande utilisateur) : la liste
              au-dessus y mène déjà — un clic sur une mission l'ouvre, un clic
              sur un produit ouvre son parcours. Reste Personas, la vue
              transverse des personas à travers toutes les missions. */}
          <button
            type="button"
            className={`sidebar-actors${view === 'actors' ? ' active' : ''}`}
            onClick={() => setView('actors')}
            title="Personas — consulter un persona à travers toutes les missions"
          >
            <Users size={16} aria-hidden="true" />
            {!sidebarCollapsed && (
              <>
                <span className="sidebar-nav-label">Personas</span>
                {actors && <span className="sidebar-count-badge">{actors.length}</span>}
              </>
            )}
          </button>
          {/* Lot C : le vocabulaire CONOPS expliqué, à portée de main. */}
          <button type="button" className="sidebar-glossary" onClick={() => openGlossary()} title="Glossaire — les notions du CONOPS expliquées">
            <BookOpen size={16} aria-hidden="true" />
            {!sidebarCollapsed && <span className="sidebar-nav-label">Glossaire</span>}
          </button>
        </div>

        {/* Menu Paramètres/visite guidée, sous Personas — retour utilisateur :
            un menu burger fixe en haut à droite (ancienne implémentation,
            .app-menu) se superposait au burger export/import de la barre
            d'onglets (ExportImportMenu.tsx) dès qu'une mission était ouverte,
            les deux se retrouvant côte à côte dans le même coin de l'écran.
            Rapatrié dans la sidebar : bien différencié du bloc Personas/
            Produits juste au-dessus (pas de fond/coins arrondis, police plus
            petite, simple séparateur — un menu utilitaire secondaire, pas une
            destination de navigation principale). triggerClassName distinct
            de la valeur par défaut de HeaderMenu ('header-menu-trigger') : la
            toute dernière étape de la visite guidée (tourSteps.ts) cible
            spécifiquement le burger export/import via ce même sélecteur par
            défaut — document.querySelector prend le premier match du DOM, un
            nom de classe partagé ferait pointer cette étape ici à la place.
            dropdownClassName distinct aussi : ce déclencheur est tout en bas
            de la colonne, le panneau s'ouvre donc vers le HAUT (voir
            HeaderMenu.tsx) plutôt que de déborder sous le bas de l'écran. */}
        <div className="sidebar-menu">
          <HeaderMenu
            trigger={
              <>
                <Menu size={16} aria-hidden="true" />
                {!sidebarCollapsed && <span className="sidebar-nav-label">Options</span>}
              </>
            }
            triggerClassName="sidebar-menu-trigger"
            dropdownClassName="sidebar-menu-dropdown"
            triggerLabel="Options"
          >
            <button type="button" onClick={() => setSettingsOpen(true)}>
              <Settings size={14} aria-hidden="true" /> Paramètres
              {llmConfigured === false && <span className="settings-alert-dot" aria-label="Aucun fournisseur LLM configuré" />}
            </button>
            <button type="button" onClick={() => setTourOpen(true)}>
              <CircleHelp size={14} aria-hidden="true" /> Revoir la visite guidée
            </button>
            <button type="button" disabled={loadingExample} onClick={() => void handleLoadExample()}>
              <Package size={14} aria-hidden="true" /> {loadingExample ? 'Chargement de l’exemple…' : 'Charger l’exemple 112 (appels d’urgence)'}
            </button>
          </HeaderMenu>
        </div>
      </aside>

      {tourOpen && (
        <WelcomeTour
          step={tourStep}
          onNext={() => setTourStep((s) => Math.min(s + 1, TOUR_STEPS.length - 1))}
          onPrev={() => setTourStep((s) => Math.max(s - 1, 0))}
          onClose={closeTour}
        />
      )}

      {settingsOpen && (
        <SettingsModal onClose={() => setSettingsOpen(false)} onSettingsChange={setLlmConfigured} />
      )}

      {historyOpen && project && (
        <VersionHistoryModal
          project={project}
          onClose={() => setHistoryOpen(false)}
          onRestored={(restored) => {
            setProject(restored)
            handleSaved()
          }}
        />
      )}

      <main className="shell-main">
        {missionConflict && project?.id === missionConflict.id && (
          <div className="conflict-banner" role="alert">
            <span>
              <strong>Mission « {missionConflict.name} » modifiée ailleurs</strong> (un autre onglet ou une autre personne) depuis que vous l’avez
              ouverte : vos dernières modifications ne sont pas enregistrées.
            </span>
            <button type="button" onClick={reloadConflictedMission}>
              Recharger la version enregistrée
            </button>
            <button type="button" className="danger" onClick={() => void keepMyMission()}>
              Garder ma version
            </button>
          </div>
        )}
        {/* Bandeau des générations d'exigences (runSpecJob) : au niveau du
            shell, visible dans toutes les vues — une génération continue
            quand on change d'onglet, de vue ou de mission. */}
        {specPipeline && (
          <div className="spec-pipeline-status" data-kind={specPipeline.kind} role="status" aria-live="polite">
            {specPipeline.kind === 'running' && <Spinner />}
            <span className="spec-pipeline-message">{specPipeline.message}</span>
            {specPipeline.productId && specPipeline.kind !== 'running' && specPipeline.kind !== 'info' && (
              <button
                type="button"
                onClick={() => {
                  // L'élément visé l'emporte sur une entrée Cartographier en
                  // cours (mission ouverte dans le parcours).
                  setProductEntry(null)
                  if (specPipeline.productId) setProductFocus({ productId: specPipeline.productId, subTab: 'stories' })
                  void showProducts()
                }}
              >
                Voir dans le produit
              </button>
            )}
            {specPipeline.kind !== 'running' && (
              <button type="button" className="spec-pipeline-dismiss" aria-label="Fermer" onClick={() => setSpecPipeline(null)}>
                ×
              </button>
            )}
          </div>
        )}
        {view === 'actors' ? (
          <ActorMissionsScreen
            actors={actors}
            error={actorsError}
            onOpenProject={handleOpenFromActorMissions}
            products={products}
          />
        ) : view === 'products' ? (
          <ProductsScreen
            products={products}
            error={productsError}
            onProductsChanged={refreshProducts}
            missions={summaries}
            onOpenMission={handleOpen}
            onMissionsChanged={refreshList}
            initialTab={
              tourOpen ? TOUR_STEPS[tourStep].productTab : (productEntry?.step ?? (conopsFocus ? 'scenariser' : productFocus ? 'exiger' : undefined))
            }
            initialSpecSubTab={tourOpen ? TOUR_STEPS[tourStep].specSubTab : productFocus?.subTab}
            focusProductId={tourOpen ? undefined : (productEntry?.productId ?? conopsFocus?.productId ?? productFocus?.productId)}
            initialConopsScenarioId={tourOpen ? undefined : conopsFocus?.scenarioId}
            initialCarto={tourOpen ? undefined : initialCarto}
            initialSpecFocusId={tourOpen ? undefined : productFocus?.itemId}
            demoMissionProjects={tourOpen ? [TOUR_DEMO_PROJECT] : undefined}
            missionWorkspace={
              tourOpen
                ? undefined
                : {
                    loadedId: project?.id ?? null,
                    live: project,
                    writeOpen: writeOpenMission,
                    createTarget: createTargetFor,
                    load: loadMissionInJourney,
                    render: renderMissionWorkspace,
                  }
            }
          />
        ) : view === 'compare' && project ? (
          <VariantComparisonScreen project={project} onChange={handleComparisonChange} onClose={() => setView('project')} />
        ) : project && workingProject ? (
          <>
            {/* Nom de la mission : titre de l'écran ET seul champ de
                renommage ici (l'Édition ne le répète pas, showName). */}
            <input
              className="project-name mission-title"
              aria-label="Nom de la mission"
              value={workingProject.name}
              onChange={(e) => handleWorkingChange({ ...workingProject, name: e.target.value })}
            />
            <div className="tabs-bar">
              <nav className="tabs">
                <button type="button" className={tab === 'edition' ? 'active' : ''} onClick={() => setTab('edition')}>
                  Édition
                </button>
                <button
                  type="button"
                  className={tab === 'diagramme' ? 'active' : ''}
                  onClick={() => setTab('diagramme')}
                >
                  Diagramme
                </button>
                <button type="button" className={tab === 'acteur' ? 'active' : ''} onClick={() => setTab('acteur')}>
                  Vue par persona
                </button>
              </nav>
              {/* Générer = une action (décrire en texte ou PDF), pas un
                  espace : elle ouvre le panneau en tête de l'Édition, où
                  l'ébauche générée se relit. */}
              <button
                type="button"
                className="tabs-action"
                aria-pressed={tab === 'edition' && generateOpen}
                onClick={() => {
                  setTab('edition')
                  setGenerateOpen(true)
                }}
              >
                <Sparkles size={15} aria-hidden="true" /> Générer (langage naturel)
              </button>
              {/* Menu export/import au niveau de la barre d'onglets (pas
                  dans l'en-tête d'un seul onglet) : disponible depuis
                  n'importe quel onglet du projet ouvert (ADR-046). */}
              <ExportImportMenu
                project={workingProject}
                product={currentProduct}
                onProductChange={handleProductChange}
                linkedMissionNames={linkedMissionNames}
                onChange={handleWorkingChange}
                onShowHistory={() => setHistoryOpen(true)}
              />
            </div>
            {variantRow()}
            {/* Écran Mission = missions sans produit : il dit où la mission
                prendra sa place (le parcours CONOPS d'un produit). */}
            {!project.productId && !tourOpen && (
              <p className="mission-unlinked-hint">
                Mission sans produit. Rattachez-la à un produit (son parcours › Cartographier › « + Ajouter une mission » › « Mission existante ») pour la
                retrouver dans son parcours CONOPS, avec ses scénarios et ses exigences.{' '}
                <button type="button" onClick={() => void showProducts()}>
                  Aller aux produits
                </button>
              </p>
            )}
            {/* key={project.id} sur chaque onglet (PAS sur activeVariant :
                basculer Actuel/Cible ne fait que changer les données
                affichées par les mêmes composants contrôlés, aucune raison
                de les démonter) : sans lui, passer d'un projet à un autre
                en restant sur le même onglet ne démonte/remonte pas le
                composant (seule sa prop `project` change), donc son état
                local (texte de la demande en langage naturel, message
                "Sauvegardé à...", erreur de génération...) restait affiché
                tel quel — décrivant encore le projet précédent alors que
                l'écran affiche déjà le nouveau. Remonter le composant à
                chaque changement de projet réinitialise tout son état
                local d'un coup, plutôt que de traquer et réinitialiser
                chaque state individuellement (voir ADR-048). */}
            {tab === 'edition' && generateOpen && (
              <section className="nl-generate" aria-label="Générer en langage naturel">
                <div className="nl-generate-head">
                  <h3>
                    <Sparkles size={16} aria-hidden="true" /> Décrire la mission en langage naturel
                  </h3>
                  <button type="button" onClick={() => setGenerateOpen(false)}>
                    Fermer
                  </button>
                </div>
                <NlInput key={project.id} project={workingProject} onChange={handleWorkingChange} onGenerated={handleNlGenerated} />
              </section>
            )}
            {tab === 'edition' && (
              <ProjectEditor
                key={project.id}
                project={workingProject}
                onChange={handleWorkingChange}
                product={currentProduct}
                showProductVersion={activeVariant === 'target'}
                onCreateProductVersion={
                  tourOpen || !project.productId ? undefined : (name) => createProductVersion(project.productId!, name)
                }
                showName={false}
              />
            )}
            {tab === 'diagramme' && (
              <DiagramErrorBoundary key={project.id}>
                <ProcessDiagram
                  project={workingProject}
                  onChange={handleWorkingChange}
                  isTargetActive={activeVariant === 'target'}
                  rootProject={project}
                  product={products?.find((p) => p.id === project.productId)}
                  onProductChange={handleProductChange}
                  onOpenProductItem={openProductItem}
                  traceHint={traceHint}
                  onManageVersions={tourOpen ? undefined : () => setVersionsOpen(true)}
                  onCreateProductVersion={
                    tourOpen || !project.productId ? undefined : (name) => createProductVersion(project.productId!, name)
                  }
                  initialScenario={diagramScenario}
                  onOpenConops={
                    tourOpen || !project.productId
                      ? undefined
                      : (scenarioId) => {
                          setConopsFocus({ productId: project.productId!, scenarioId })
                          void showProducts()
                        }
                  }
                />
              </DiagramErrorBoundary>
            )}
            {versionsOpen && currentProduct && (
              <ProductVersionsModal
                product={currentProduct}
                onSaved={refreshProducts}
                getUsage={(versionId) => linkedMissionsVersionUsage(currentProduct.id, versionId)}
                clearMissions={(versionId) => clearVersionInLinkedMissions(currentProduct.id, versionId)}
                onClose={() => setVersionsOpen(false)}
              />
            )}
            {tab === 'acteur' && (
              <ActorView
                key={project.id}
                project={workingProject}
                onChange={handleWorkingChange}
                initialActorId={initialActorId}
                products={products}
                onOpenProductItem={openProductItem}
                traceHint={traceHint}
              />
            )}
          </>
        ) : (
          // Premier écran vu par un nouvel utilisateur (aucun projet créé
          // ni ouvert) : une simple phrase perdue au milieu d'un grand
          // espace vide ne donnait aucune première impression ni indice
          // d'action (trouvé lors de l'audit UX/UI, ADR-068) — remplacé
          // par un repère visuel (icône, titre, ce que fait l'outil) qui
          // pointe explicitement vers le SEUL vrai point d'entrée de cet
          // écran, le champ "Nouveau produit" de la barre latérale.
          <div className="empty-state">
            <Map size={44} aria-hidden="true" />
            <h2>Bienvenue dans Pulse.ConOps</h2>
            {/* Accueil centré produit : chaque produit ouvre son parcours
                CONOPS (Cadrer → … → Exiger et essayer). */}
            {products && products.length > 0 && (
              <div className="home-products">
                <p>De la carte des missions au CONOPS, en {JOURNEY_STEPS.length} étapes :</p>
                <ol className="home-journey">
                  {JOURNEY_STEPS.map((st) => (
                    <li key={st.id}>{st.label}</li>
                  ))}
                </ol>
                <ul className="home-product-list">
                  {products.map((p) => {
                    const count = summaries.filter((m) => m.productId === p.id).length
                    return (
                      <li key={p.id}>
                        <span>
                          <strong>{p.name}</strong> — {count} mission{count > 1 ? 's' : ''}
                        </span>
                        <button type="button" className="btn-primary" onClick={() => openProductJourney(p.id, 'cadrer')}>
                          Ouvrir le parcours
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            <p>
              Cartographiez un processus métier — personas, étapes, échanges — en langage naturel ou à la main, avec
              traçabilité vers vos exigences et vos tests.
            </p>
            <p className="empty-state-hint">
              Nommez votre premier produit dans la barre latérale, puis cliquez sur « Créer » : ses missions se
              cartographient ensuite à l'étape 2, Cartographier.
            </p>
            {/* Lot C : un CONOPS déjà avancé, à explorer et modifier. */}
            <p className="empty-state-hint">
              Ou partez d’un exemple complet :{' '}
              <button type="button" className="empty-state-example" disabled={loadingExample} onClick={() => void handleLoadExample()}>
                {loadingExample ? 'Chargement…' : 'charger l’exemple « Centre d’appels d’urgence 112 »'}
              </button>
            </p>
          </div>
        )}
      </main>
    </div>
    {glossary && <GlossaryPanel focus={glossary.focus} onClose={() => setGlossary(null)} />}
    </GlossaryProvider>
    </SpecGenerationContext.Provider>
  )
}
