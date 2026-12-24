import {
  BookOpen,
  ClipboardCheck,
  FileText,
  GitCommitHorizontal,
  Map,
  Route,
  ShieldAlert,
  Target,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import type { SubTab } from '../products/ProductSpecVVPanel'
import type { ProductTab } from '../products/ProductsScreen'

// Visite guidée (lot C de l'audit) : réécrite sur le parcours CONOPS en 6
// étapes — l'ancienne (11 étapes) passait par l'écran Mission (onglets
// Édition, Diagramme, Vue par persona), qui n'est plus le cœur de l'outil.
// Toutes les étapes se déroulent sur le parcours du produit de
// démonstration (tourDemoProject.ts, jamais enregistré).
export interface TourStep {
  icon: LucideIcon
  title: string
  body: string
  // Sélecteur CSS de l'élément réel mis en surbrillance (WelcomeTour.tsx)
  // — toujours présent une fois le produit de démonstration installé et
  // l'étape du parcours (productTab) affichée.
  target: string
  // Étape du parcours à afficher (ProductsScreen.tsx).
  productTab: ProductTab
  // Sous-onglet d'Exiger (SSS, User Stories, tests).
  specSubTab?: SubTab
}

export const TOUR_STEPS: TourStep[] = [
  {
    icon: Map,
    title: 'Bienvenue dans Pulse.ConOps',
    body: 'Pulse.ConOps vous guide pour écrire le CONOPS d’un produit — comment il sera employé, vu par ceux qui l’utiliseront — puis en tirer les exigences et les tests. Tout commence ici : donnez un nom à votre produit.',
    target: '.new-project',
    productTab: 'cadrer',
  },
  {
    icon: Route,
    title: 'Un parcours en 6 étapes',
    body: 'Cadrer, Cartographier, Scénariser, Éprouver, Rédiger, Exiger : chaque étape a une question à trancher et un seul endroit de saisie. Sous chaque étape, ce qui est fait (✓ ou n/m) ; rien n’est bloquant, on avance dans l’ordre qu’on veut.',
    target: '.journey-nav',
    productTab: 'cadrer',
  },
  {
    icon: Target,
    title: '1. Cadrer : le problème et les hypothèses',
    body: 'Le problème, vu par l’exploitant et sans solution technique ; ce que le concept tient pour vrai (hypothèses, avec leur risque et leur vérification) et ce qu’il s’interdit. La stratégie produit (vision, versions, KPI) est dans le second sous-onglet.',
    target: '.cadrage-block',
    productTab: 'cadrer',
  },
  {
    icon: Workflow,
    title: '2. Cartographier : Actuel puis Cible',
    body: 'Chaque mission en carte : personas en couloirs, phases en colonnes, activités au croisement. L’Actuel montre les irritants d’aujourd’hui, la Cible le déroulé avec le produit. L’IA peut dessiner une première carte depuis un texte ou un PDF.',
    target: '.journey-step-body.carto',
    productTab: 'cartographier',
  },
  {
    icon: GitCommitHorizontal,
    title: '3. Scénariser : ce qui peut se passer',
    body: '5 à 10 scénarios sur la Cible — nominal, charge, exception, panne, maintenance — chacun avec son déclencheur, ses étapes, son point de décision et son critère de succès. La grille de couverture montre les familles qui manquent.',
    target: '.conops-scenarios',
    productTab: 'scenariser',
  },
  {
    icon: ShieldAlert,
    title: '4. Éprouver : attaquer le concept',
    body: 'Un concept qui n’a pas été attaqué n’a pas été testé : l’IA joue l’équipe rouge, chaque objection se tranche — retenue, acceptée comme risque, ou écartée avec sa raison.',
    target: '.conops-review',
    productTab: 'eprouver',
  },
  {
    icon: FileText,
    title: '5. Rédiger : le document, prêt à valider',
    body: 'Le CONOPS s’assemble tout seul depuis les étapes précédentes. Les bonnes pratiques disent ce qui reste à faire ; on exporte en Word, on fait valider par l’exploitant, et chaque validation fige une version.',
    target: '.conops-checklist',
    productTab: 'rediger',
  },
  {
    icon: ClipboardCheck,
    title: '6. Exiger et essayer : du besoin au test',
    body: 'Les besoins révélés par les scénarios deviennent des exigences (SSS), tracées aux activités de la Cible, puis des User Stories Gherkin et des tests V&V — exportables en Excel et vers Robot Framework.',
    target: '.spec-card',
    productTab: 'exiger',
    specSubTab: 'specifications',
  },
  {
    icon: BookOpen,
    title: 'Un mot inconnu ? Le glossaire',
    body: 'Cible, SSS, V&V, famille de scénario… chaque notion est expliquée ici ; les termes soulignés en pointillé l’ouvrent aussi. Chaque étape a son encart « À quoi sert cette étape ? ». Pour un exemple complet, Options › « Charger l’exemple 112 ».',
    target: '.sidebar-glossary',
    productTab: 'cadrer',
  },
]
