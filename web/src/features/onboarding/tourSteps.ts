import {
  ChartNoAxesColumn,
  ClipboardCheck,
  Download,
  FlaskConical,
  GitCompareArrows,
  Map,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import type { SubTab } from '../products/ProductSpecVVPanel'
import type { ProductTab } from '../products/ProductsScreen'
import type { Tab, View } from '../project-shell/ProjectShell'

export interface TourStep {
  icon: LucideIcon
  title: string
  body: string
  // Sélecteur CSS de l'élément réel à mettre en surbrillance pour cette
  // étape (voir WelcomeTour.tsx) — toujours un élément déjà présent une
  // fois TOUR_DEMO_PROJECT installé et le bon onglet (et sous-onglet,
  // specSubTab ci-dessous) actifs (aucun ne dépend d'une interaction
  // préalable, comme ouvrir une modale).
  target: string
  // Vue de la zone principale à activer pour cette étape (View,
  // ProjectShell.tsx) — absente = 'project' (le fonctionnement habituel,
  // piloté par `tab` ci-dessous), Phase 5 du plan Produit/Vision/KPI :
  // seule l'étape "Produits" s'en sert (view: 'products', un écran
  // transverse indépendant de tout projet ouvert, comme 'tab').
  view?: View
  // Onglet à activer pour cette étape — absent pour l'étape 1, qui pointe
  // un élément de la barre latérale (visible quel que soit l'onglet).
  tab?: Tab
  // Onglet à activer au sein de l'écran Produits (Stratégie/Spécification
  // et VV, ProductsScreen.tsx) — sans effet pour une étape dont `view`
  // n'est pas 'products'. Spécifications/tests ayant été déplacés depuis
  // l'onglet mission "Spécifications" vers l'écran Produits, les étapes
  // qui les ciblent y pointent désormais (view: 'products', productTab:
  // 'specs') plutôt que vers la mission.
  productTab?: ProductTab
  // Sous-onglet à activer au sein de "Spécification et VV"
  // (SSS/V&V/matrice, ProductSpecVVPanel.tsx) — sans quoi une étape
  // ciblant les scénarios de test se retrouverait à chercher .spec-card
  // dans le sous-onglet Spécifications (SSS) resté actif par défaut. Sans
  // effet pour un `productTab` différent de 'specs'.
  specSubTab?: SubTab
}

export const TOUR_STEPS: TourStep[] = [
  {
    icon: Map,
    title: 'Bienvenue dans Pulse.ConOps',
    body: "Cartographiez un processus métier — personas, étapes, échanges — avec traçabilité vers vos exigences et vos tests. Tout commence ici : donnez un nom à votre produit ; ses missions se cartographient ensuite à l’étape 2, Cartographier.",
    target: '.new-project',
  },
  {
    icon: ChartNoAxesColumn,
    title: 'Une vision produit, reliée à des KPI',
    body: "Avant même une mission, définissez la vision de votre produit et un arbre de KPI (indicateurs et sous-indicateurs) pour mesurer les progrès — l'IA peut vous aider à les affiner ou à les suggérer.",
    target: '.product-kpi-table',
    view: 'products',
    // Explicite (plutôt que laisser productTab absent) : une étape
    // ultérieure de la visite (Spécifications/Tests V&V) bascule sur
    // 'specs' — sans valeur explicite ici, revenir en arrière ("Précédent")
    // depuis l'une d'elles laisserait ProductsScreen sur 'specs' au lieu de
    // 'strategie' (l'effet de bascule ne réagit qu'à un productTab défini,
    // voir ProjectShell.tsx).
    productTab: 'cadrer',
  },
  {
    icon: Sparkles,
    title: 'Décrivez, l’IA cartographie',
    body: 'Décrivez votre mission en langage naturel ici : personas, phases, activités et interactions sont proposés automatiquement, prêts à ajuster.',
    target: '.nl-input',
    // Panneau de génération en tête de l'Édition (ouvert par la visite :
    // voir generateOpen dans ProjectShell).
    tab: 'edition',
  },
  {
    icon: Workflow,
    title: 'Un diagramme qui se manipule',
    body: 'Glissez-déposez les activités entre personas et phases, reliez-les pour créer des interactions, annulez/rétablissez (Ctrl+Z), ou générez un sketch illustré.',
    target: '.activity-card',
    tab: 'diagramme',
  },
  {
    icon: ChartNoAxesColumn,
    title: 'Liez vos activités et phases à vos KPI',
    body: "Cliquez une carte d'activité ou l'en-tête d'une phase pour la relier à un ou plusieurs KPI de votre produit : le badge sur le diagramme rappelle en un coup d'œil ce qui est mesuré.",
    target: '.phase-header-kpi-badge',
    tab: 'diagramme',
  },
  {
    icon: Users,
    title: 'Personas partagés & points de friction',
    body: 'Chaque persona (à propos, bio, objectifs) est partagé par nom entre toutes vos missions. Un point de friction relevé peut être résolu en un clic : spécification et scénario de test générés automatiquement.',
    target: '.actor-select-row',
    tab: 'acteur',
  },
  {
    icon: GitCompareArrows,
    title: 'Comparez Actuel et Cible',
    body: 'Créez une version « Cible » de votre mission et comparez-la côte à côte avec l’état « Actuel » pour visualiser précisément ce qui change.',
    target: '.variant-toggle-row',
    tab: 'diagramme',
  },
  {
    icon: ClipboardCheck,
    title: 'Spécifications, tracées à vos activités',
    body: 'Depuis la fiche produit (onglet « Spécification et VV »), chaque activité Cible de vos missions peut se relier à une ou plusieurs spécifications (SSS) : la traçabilité vers vos exigences reste visible d’un coup d’œil, ici comme sur la matrice dédiée — sur toutes les missions de ce produit à la fois.',
    target: '.spec-card',
    view: 'products',
    productTab: 'exiger',
    specSubTab: 'specifications',
  },
  {
    icon: FlaskConical,
    title: 'Scénarios de test (V&V)',
    body: 'Chaque spécification peut être vérifiée par un ou plusieurs scénarios de test, avec leurs étapes détaillées — la vérification et validation, au même endroit que le reste.',
    target: '.spec-card',
    view: 'products',
    productTab: 'exiger',
    specSubTab: 'tests',
  },
  {
    icon: Download,
    title: 'Exportez et personnalisez',
    body: 'Exportez l’ensemble en Excel ou en PNG depuis ce menu, et personnalisez les prompts de génération depuis Paramètres.',
    target: '.header-menu-trigger',
    tab: 'edition',
  },
]
