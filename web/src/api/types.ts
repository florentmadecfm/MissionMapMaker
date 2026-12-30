export interface Actor {
  id: string
  name: string
  color: string
  description: string
  // Nombre de sous-lignes réservées pour cet acteur (0/1 = une seule
  // ligne). Voir layout.ts (computeLayout) pour l'algorithme de
  // placement ; symétrique de Phase.subColumns sur l'axe vertical.
  subLanes: number
  // Fiche persona de cet acteur (ActorProfileModal.tsx, ADR-055) : about
  // (résumé court) et bio (texte plus long) libres, goals et painPoints
  // en listes d'entrées indépendantes. painPoints ici décrit les
  // irritants du MÉTIER de la personne en général, distincts de
  // Activity.painPoints (une activité précise du diagramme, ADR-052).
  about: string
  bio: string
  goals: ActorGoal[]
  painPoints: ActorPainPoint[]
  // Place cet acteur derrière la ligne de visibilité (service blueprint) :
  // false/absent (front-stage, visible du client) par défaut — true =
  // back-stage (support interne). Voir layout.ts (computeLayout) pour le
  // regroupement des lignes et la ligne de séparation, ADR-064.
  backstage?: boolean
  // « system » : un système (logiciel, équipement, service externe), pas
  // une personne — CONOPS du produit (acteurs vs systèmes voisins).
  kind?: 'system'
  // Portrait/sketch de ce persona généré par IA (ADR-073), en data URL
  // ("data:image/png;base64,...") — vide tant qu'aucun n'a été généré
  // depuis la fiche persona (ActorProfileModal.tsx).
  portraitImage?: string
}

export interface ActorGoal {
  id: string
  text: string
}

export interface ActorPainPoint {
  id: string
  text: string
}

// Criticité d'une phase/activité pour le succès de la mission — mêmes 3
// valeurs pour les deux (voir Phase.criticality/Activity.criticality
// ci-dessous), '' = non renseigné.
export type Criticality = '' | 'fort' | 'moyen' | 'faible'

export interface Phase {
  id: string
  name: string
  order: number
  // Nombre de sous-colonnes réservées pour cette phase (0/1 = une seule
  // colonne), en plus de la répartition automatique portée par
  // Activity.column. Voir layout.ts (computeLayout).
  subColumns: number
  // Emoji illustrant concrètement cette phase, affiché en grand au-dessus
  // de son nom dans l'en-tête du diagramme (mode storyboard, ADR-059) —
  // vide par défaut, aucun repli visuel forcé.
  icon: string
  // Durée typique de cette étape, texte libre (ex. "15 min") — absente
  // par défaut. Voir SatisfactionRowNode (ADR-065).
  duration?: string
  // Ressenti client typique à cette étape, de 1 (très insatisfait) à 5
  // (très satisfait) — 0/absent = non renseigné, distinct d'un score
  // neutre (3) : n'apparaît alors pas dans la courbe de satisfaction
  // (ADR-065).
  satisfactionScore?: number
  // Importance de cette étape pour le succès de la mission — absente/''
  // par défaut (non renseignée, aucun badge dans le diagramme).
  criticality?: Criticality
  // KPI (Product.kpis[].id, produit associé via Project.productId) que
  // cette phase permet de mesurer (Phase 3 du plan Produit/Vision/KPI) —
  // voir KpiLinksSection.tsx/PhaseDetailModal.tsx.
  kpiLinks: string[]
}

export interface UserStory {
  id: string
  title: string
  priority: 'must' | 'should' | 'could' | 'wont'
  release: string
  status: 'todo' | 'in_progress' | 'done'
}

export interface Activity {
  id: string
  name: string
  actorId: string
  phaseId: string
  order: number
  // Sous-colonne explicitement choisie (glisser-déposer sur le
  // diagramme) au sein de la cellule (actorId, phaseId) ; 0 = pas de
  // choix explicite, empilement automatique par `order` comme avant.
  // Voir layout.ts (computeLayout) pour l'algorithme de placement.
  column: number
  // Sous-ligne explicitement choisie (glisser-déposer sur le diagramme)
  // au sein de la ligne de cet acteur ; 0 = ligne principale. Symétrique
  // de `column` mais sur l'axe vertical, partagée par toutes les phases
  // de cet acteur (voir Actor.subLanes).
  subRow: number
  // Décalage fin (pixels internes du canevas) à l'intérieur de la case
  // ci-dessus — 0 = position par défaut, comme avant. Ne change jamais
  // actorId/phaseId/subRow/column : borné à l'espace encore libre dans
  // la case pour ne jamais chevaucher une case voisine (voir
  // MAX_OFFSET_X/Y, layout.ts, ADR-051).
  offsetX: number
  offsetY: number
  description: string
  sourceText?: string
  // Durée/satisfaction/criticité au niveau de l'activité — mêmes champs
  // que Phase ci-dessus, à un grain plus fin (une activité précise d'une
  // phase peut être bien plus critique/longue/insatisfaisante que les
  // autres de la même phase). Absents/0/'' par défaut.
  duration?: string
  satisfactionScore?: number
  criticality?: Criticality
  userStories: UserStory[]
  traceLinks: string[]
  // Points de friction constatés pour cette activité (texte libre,
  // indépendants les uns des autres) — distinct de `description` (résumé
  // de l'activité elle-même). Ajoutés/retirés depuis le diagramme
  // (ActivityDetailModal.tsx).
  painPoints: PainPoint[]
  // KPI (Product.kpis[].id, produit associé via Project.productId) que
  // cette activité permet de mesurer (Phase 3 du plan Produit/Vision/
  // KPI) — voir KpiLinksSection.tsx.
  kpiLinks: string[]
  // Place de l'activité dans le CONOPS du produit associé (Cible) : id
  // d'une Product.versions[] à partir de laquelle le produit la prend en
  // charge, OUT_OF_PRODUCT (« Hors produit ») ou absent (non précisée) —
  // voir productVersions.ts. Par id : renommer ou réordonner une version
  // se répercute partout.
  productVersionId?: string
}

export interface PainPoint {
  id: string
  text: string
  // Référence la spécification (SSS) créée quand une solution proposée
  // par le LLM pour CE point de friction a été choisie (ADR-066) — absent
  // tant qu'aucune solution n'a été retenue.
  resolvedBySpecId?: string
}

// ChangeType d'une DraftPainPointSolution — sert uniquement à choisir une
// icône/étiquette d'affichage (voir PainPointSolutionsModal.tsx), jamais à
// appliquer automatiquement un changement au diagramme (ADR-066).
export type PainPointChangeType =
  | 'add_interaction'
  | 'remove_interaction'
  | 'add_activity'
  | 'remove_activity'
  | 'merge_activities'

export interface DraftPainPointSolution {
  description: string
  changeType: PainPointChangeType
}

export interface PainPointContext {
  activityName: string
  actorName: string
  phaseName: string
  painPointText: string
  activities: ActivityRef[]
  interactions: DraftInteraction[]
}

// DraftPainPointDiagramChange décrit le changement structurel concret à
// appliquer au diagramme CIBLE pour la solution choisie (jamais à l'état
// actuel) — seuls les champs pertinents pour le changeType de la solution
// sont renseignés par le LLM, toujours par NOM (activité/acteur/phase),
// jamais par ID : ces noms sont résolus au sein des collections de la
// cible (mergePainPointResolution.ts), best-effort — si un nom ne
// correspond à rien, le changement structurel est simplement ignoré (la
// SSS/le test, eux, sont toujours ajoutés).
export interface DraftPainPointDiagramChange {
  newActivityName?: string
  newActivityActorName?: string
  newActivityPhaseName?: string
  newActivityDescription?: string
  removeActivityName?: string
  mergeActivityNames?: string[]
  mergedActivityName?: string
  interactionFromActivityName?: string
  interactionToActivityName?: string
  interactionInformation?: string
  removeInteractionFromActivityName?: string
  removeInteractionToActivityName?: string
}

export interface PainPointResolution {
  specificationText: string
  specificationRationale?: string
  testTitle: string
  testPreconditions?: string
  testSteps: DraftTestStep[]
  diagramChange: DraftPainPointDiagramChange
}

export interface Interaction {
  id: string
  fromActivityId: string
  toActivityId: string
  information: string
  description?: string
  // Quand renseignée, cette interaction devient un embranchement : elle ne
  // se produit que si cette condition est vraie (ex. "paiement refusé"),
  // au lieu de toujours suivre l'activité de départ (ADR-060).
  condition?: string
  // Preuve(s) physique(s) perceptibles par le client lors de cet échange
  // (ex. "reçu papier", "email de confirmation") — service blueprint,
  // texte libre (ADR-071).
  physicalEvidence?: string
}

export type SpecificationType =
  | 'StakeholderNeed'
  | 'SystemRequirement'
  | 'SubsystemRequirement'
  | 'VerificationCriterion'

export interface Specification {
  id: string
  code: string
  type: SpecificationType
  text: string
  rationale?: string
  parentId?: string
  status: 'draft' | 'approved' | 'deprecated'
  priority: string
}

export interface TestStep {
  action: string
  expectedResult: string
}

export interface TestScenario {
  id: string
  code: string
  title: string
  specificationId: string
  // Optionnel : restreint ce test à UNE User Story Gherkin de la
  // spécification (Product.userStories) — absent/vide pour un test de la
  // spécification dans son ensemble.
  userStoryId?: string
  preconditions?: string
  steps: TestStep[]
  // Conditions de succès du test (une par entrée), en plus des résultats
  // attendus étape par étape.
  acceptanceCriteria: string[]
  status: 'draft' | 'approved' | 'deprecated'
}

// Scénario Gherkin d'une User Story (Étant donné / Quand / Alors) : chaque
// liste porte une ou plusieurs étapes, SANS leur mot-clé (ajouté à
// l'affichage, voir gherkin.ts — les suivantes s'écrivent "Et ...").
// edgeCase distingue un cas limite (tag @cas-limite) du scénario nominal.
export interface GherkinScenario {
  title: string
  edgeCase?: boolean
  given: string[]
  when: string[]
  then: string[]
}

// User Story au format Gherkin dérivée d'une spécification du produit :
// récit (asA/iWant/soThat, sans les mots-clés "En tant que"/"je veux"/
// "afin de"), scénario nominal + cas limites, critères d'acceptation.
// DISTINCTE de UserStory ci-dessus (élément de backlog d'une activité de
// mission, sans Gherkin) : celle-ci qualifie le PRODUIT, comme
// TestScenario, et ne vit donc jamais sur une mission.
export interface GherkinUserStory {
  id: string
  code: string
  specificationId: string
  title: string
  asA: string
  iWant: string
  soThat: string
  scenarios: GherkinScenario[]
  acceptanceCriteria: string[]
  status: 'draft' | 'approved' | 'deprecated'
}

export interface Project {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  actors: Actor[]
  phases: Phase[]
  activities: Activity[]
  interactions: Interaction[]
  // Second état ("cible"/to-be) du diagramme de CETTE mission, distinct de
  // l'état "actuel" ci-dessus (une copie indépendante complète : ses
  // propres acteurs/phases/activités/interactions) — jamais une mission
  // séparée dans le panneau de gauche. Absent tant qu'aucune cible n'a été
  // créée (bouton Actuel/Cible, ou automatiquement à la première
  // résolution de point de friction, voir mergePainPointResolution.ts).
  // Specifications/testScenarios ne font PLUS partie de ces 4 collections
  // (voir Product.specifications/testScenarios ci-dessous) : une exigence
  // qualifie le produit, pas une mission — seule la variante CIBLE d'une
  // mission porte encore des liens de traçabilité (Activity.traceLinks)
  // vers ces spécifications.
  target?: ProjectVariant
  // Produit (vision, différenciateurs, piliers, KPI) auquel cette mission
  // est rattachée — absent tant qu'aucun produit n'a été choisi (écran
  // Produits, ProductsScreen.tsx : "Lier une mission…"). Référence par id
  // vers un Product (voir api/client.ts, listProducts) — jamais dupliqué
  // ici.
  productId?: string
}

// ProjectVariant est le contenu de la cible d'un projet — mêmes 4
// collections qu'un Project, plus un label affiché dans le sélecteur
// Actuel/Cible (ex. "Cible", éditable).
export interface ProjectVariant {
  label: string
  actors: Actor[]
  phases: Phase[]
  activities: Activity[]
  interactions: Interaction[]
}

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: string
  productId?: string
}

// Une sauvegarde horodatée passée du projet (voir Repository.backupExisting
// côté backend, exposée pour consultation par ADR-070) — id est le
// fragment d'horodatage du nom de fichier, opaque côté frontend, à
// repasser tel quel à getVersion/restoreVersion.
export interface ProjectVersion {
  id: string
  savedAt: string
}

// ActorProjectRef identifie une mission (projet) où un acteur d'un nom
// donné apparaît (voir ActorSummary) — couleur/description propres à
// cette mission, un même nom d'acteur pouvant être décrit différemment
// d'une mission à l'autre.
interface ActorProjectRef {
  projectId: string
  projectName: string
  actorId: string
  color: string
  description: string
  updatedAt: string
  // 'target' : persona créé dans la Cible seulement (actorId désigne un
  // acteur de target.actors).
  variant?: 'target'
}

// ActorSummary regroupe par NOM (insensible à la casse) les acteurs de
// toutes les missions — voir ADR-041. Pas d'identifiant partagé : deux
// acteurs de projets différents portant le même nom sont donc considérés
// comme "le même acteur" pour cette vue transverse.
export interface ActorSummary {
  name: string
  projects: ActorProjectRef[]
}

// Product représente le produit lui-même (vision, différenciateurs,
// piliers stratégiques, KPI) — distinct d'une mission (Project, un
// parcours/story map précis) : un même Produit peut justifier plusieurs
// missions dans le temps. Une mission s'y rattache via Project.productId
// (référence par id, jamais fusionné/dupliqué dans le projet).
export interface Product {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  // Formulation de la vision produit (ex. format Product Vision Board :
  // cible/besoin/catégorie/bénéfice clé) — texte libre, rédigée à la main
  // ou affinée depuis un brouillon informel par l'IA (voir
  // VisionRefinementModal.tsx), toujours relue/éditée avant enregistrement.
  visionStatement?: string
  differentiators: string[]
  // Piliers stratégiques (3-5 typiquement) — texte libre, pas d'entité
  // séparée avec son propre id : référencés PAR NOM depuis
  // ProductKpi.pillar ci-dessous.
  pillars: string[]
  kpis: ProductKpi[]
  // Spécifications/scénarios de test V&V du produit (onglet "Spécification
  // et VV", ProductsScreen.tsx) — déplacés ici depuis Project/
  // ProjectVariant (où ils vivaient par mission, dupliqués par variante
  // Actuel/Cible) : une exigence qualifie le PRODUIT, pas une mission, et
  // doit pouvoir tracer des activités réparties sur plusieurs missions
  // rattachées au même produit. Seule la variante CIBLE de chaque mission
  // participe à la traçabilité (Activity.traceLinks, inchangé) : un
  // produit vise l'état futur du processus.
  specifications: Specification[]
  testScenarios: TestScenario[]
  // User Stories Gherkin dérivées des spécifications (une ou plusieurs par
  // spécification, voir GherkinUserStory) — portées par le produit comme
  // les spécifications/tests.
  userStories: GherkinUserStory[]
  // Missions récemment liées à ce produit (ProductsScreen.handleLinkMission)
  // dont l'impact sur les spécifications/tests existants n'a pas encore été
  // évalué — fait apparaître un bandeau dans ProductSpecVVPanel.tsx invitant
  // à relancer la génération SSS/VV en tenant compte de ces missions. Vidé
  // dès que l'analyse est lancée (ou explicitement ignorée).
  pendingImpactReviewMissionIds: string[]
  // Id (pas des noms — voir ci-dessous) des missions récemment DÉLIÉES de
  // ce produit (ProductsScreen.handleUnlinkMission) — symétrique de
  // pendingImpactReviewMissionIds ci-dessus, mais pour un périmètre qui
  // RÉTRÉCIT : fait apparaître un bandeau invitant à revoir les
  // spécifications existantes dans ProductSpecVVPanel.tsx. Des id plutôt
  // que des noms : le Project de la mission déliée n'est PAS supprimé
  // (seul son productId est retiré), le frontend le recharge par id pour
  // calculer précisément quelles activités (acteur + phase + nom, voir
  // activityDelta.ts) elle apportait et qui ne sont plus couvertes par
  // aucune mission encore liée. Vide, sans jamais être peuplé, si plus
  // aucune mission ne reste liée après le retrait : dans ce cas toutes
  // les spécifications sont supprimées directement (rien à analyser).
  pendingScopeReviewMissionIds: string[]
  // Dossier du projet Robot Framework, sur la machine qui exécute le
  // serveur : le bouton « Envoyer vers le projet Robot Framework » y écrit
  // les suites générées (internal/robot). Absent tant qu'aucun dossier n'a
  // été choisi.
  robotFrameworkDir?: string
  // Versions du produit, dans l'ordre de livraison (créées par
  // l'utilisateur) : référencées par id depuis Activity.productVersionId.
  versions: ProductVersion[]
  // Contexte saisi du CONOPS (OpsCon) du produit ; le reste du document est
  // assemblé depuis les missions liées (features/products/conops.ts).
  conops: ProductConops
}

export interface ConopsSource {
  id: string
  kind: 'brief' | 'interview'
  title?: string
  text: string
  addedAt?: string
}

export interface ProductConops {
  problem?: string
  exclusions?: string
  places?: string
  regulations?: string
  safety?: string
  deployment?: string
  training?: string
  maintenance?: string
  retirement?: string
  // Lot F (IEEE 1362 §7) : impacts sur l'organisation et pendant la
  // transition (§8).
  organizationalImpacts?: string
  transitionImpacts?: string
  // Lot G1 : propositions de l'IA pas encore relues (« field:problem »…).
  aiPending?: string[]
  // Lot H4 : briefs et comptes rendus d'entretien conservés comme sources ;
  // pour une proposition tirée d'un brief, la phrase qui la fonde.
  sources?: ConopsSource[]
  aiEvidence?: Record<string, string>
  // Anciennes hypothèses en texte libre : reprises dans `hypotheses` à la
  // lecture (client.ts) ; conservé pour les versions figées.
  assumptions: string[]
  // Hypothèses qualifiées (étape 1 — Cadrer).
  hypotheses: ConopsHypothesis[]
  // Objections de la revue contradictoire (étape 4 — Éprouver).
  challenges: ConopsChallenge[]
  // Ce que le concept subit ou s'interdit (réglementation, budget…).
  limitations?: string
  // Risques hors hypothèses (§8), qualifiés depuis le lot K5 ; un risque
  // d'avant (simple chaîne) est relu en risque à compléter (client.ts).
  risks: ConopsRisk[]
  decisions: ConopsDecision[]
  // Scénarios opérationnels (§6) — codes SCN-001… stables.
  scenarios: ConopsScenario[]
  // CONOPS figé à chaque validation, pour une version du produit.
  snapshots: ConopsSnapshot[]
  validatedBy?: string
  validatedAt?: string
  // Lot D (conformité IEEE 1362 / ISO/IEC/IEEE 29148). Justification du
  // changement (§4 de l'IEEE 1362) : saisie à l'étape Cadrer, au §2.
  changeReasons?: string
  changePriorities?: string
  changesNotRetained?: string
  // Modes de fonctionnement, illustrés par des scénarios (§5).
  modes?: ConopsMode[]
  // Lot I3 : vue d'ensemble du concept proposé (§5).
  conceptOverview?: string
  // Analyse du système proposé (§8 de l'IEEE 1362, §10 du document).
  advantages?: string
  disadvantages?: string
  alternatives?: string
  // Annexes : termes propres au produit (« Terme : définition ») et
  // documents de référence.
  glossary?: string[]
  references?: string[]
  // Lot E1 (travail à plusieurs, sans comptes) : commentaires par section
  // et circuit de relecture.
  comments?: ConopsComment[]
  review?: ConopsReview
}

// Commentaire de relecture sur une section du document (sectionId : id de
// la section, ex. « concept »). author : nom saisi (pas de comptes).
export interface ConopsComment {
  id: string
  sectionId: string
  author?: string
  text?: string
  createdAt?: string
  resolved?: boolean
}

export type ReviewRole = 'exploitant' | 'moa' | 'moe'
export type ReviewDecision = 'pending' | 'approved' | 'changes'
type ReviewStatus = 'draft' | 'in_review' | 'validated'

export interface ConopsReviewer {
  role: ReviewRole
  name?: string
  decision?: ReviewDecision
  comment?: string
  at?: string
}

// Circuit de relecture : brouillon → en relecture → validé.
export interface ConopsReview {
  status?: ReviewStatus
  submittedAt?: string
  reviewers: ConopsReviewer[]
}

// Mode de fonctionnement (normal, dégradé, maintenance…) et les scénarios
// qui l'illustrent (liens tolérants).
export interface ConopsMode {
  id: string
  name?: string
  description?: string
  scenarioIds: string[]
}

// « Peu d'hypothèses, chacune liée à un risque et à une variante » (état
// de l'art CONOPS) : énoncé, risque si elle est fausse, moyen de la
// vérifier, état, scénario de rechange. Une hypothèse « tombée » signale
// que le CONOPS est à réviser.
export type HypothesisStatus = 'to_check' | 'verified' | 'fallen'

// Lot K5 du 2e audit qualité : un risque dit ce qui peut arriver (text),
// sa conséquence s'il survient (effect) et la parade (mitigation).
// Codes RSQ-001… stables.
export interface ConopsRisk {
  id: string
  code: string
  text?: string
  effect?: string
  mitigation?: string
}

export interface ConopsHypothesis {
  id: string
  code: string
  text?: string
  risk?: string
  verification?: string
  status?: HypothesisStatus
  scenarioId?: string
}

// Objection de la revue contradictoire (« équipe rouge »), tranchée par
// l'équipe : retenue (prise en compte), acceptée comme risque, écartée.
export type ChallengeCategory = 'failure' | 'gap' | 'assumption' | 'decision' | 'sync'
export type ChallengeStatus = 'open' | 'retained' | 'risk' | 'discarded'

export interface ConopsChallenge {
  id: string
  code: string
  title?: string
  text?: string
  // Code SCN-xxx ou HYP-xxx visé ; vide = le concept entier.
  target?: string
  category?: ChallengeCategory
  suggestion?: string
  status?: ChallengeStatus
  reason?: string
}

export interface ConopsDecision {
  id: string
  date?: string
  subject?: string
  decision?: string
  reason?: string
}

// Version validée du CONOPS : le document assemblé (ConopsDocument de
// conops.ts, opaque pour le serveur) et le contexte saisi, figés tels
// qu'ils étaient au moment de la validation.
export interface ConopsSnapshot {
  id: string
  versionId?: string
  versionName?: string
  validatedBy?: string
  validatedAt?: string
  frozenAt: string
  document: unknown
  context: Omit<ProductConops, 'snapshots'>
}

// Familles d'un CONOPS système (état de l'art) : nominal, charge,
// exception, panne (mode dégradé), maintenance. Les anciennes valeurs
// degraded/exceptional sont relues en exception (client.ts).
export type ConopsScenarioKind = 'nominal' | 'load' | 'exception' | 'failure' | 'maintenance'
type ConopsScenarioStatus = 'retained' | 'discarded'

export interface ConopsDecisionPoint {
  who?: string
  // Lot K4 (2e audit qualité) : ce qui est tranché — « d’engager les
  // moyens », « s’il faut regrouper les appels ».
  what?: string
  when?: string
  information?: string
}

// Besoin révélé par un scénario ; specificationId = la SSS qui en est née.
export interface ConopsNeed {
  id: string
  text?: string
  specificationId?: string
}
// Qui décide à cette étape : une personne, le système seul, ou le système
// propose et une personne valide. Vide = déduit du type de l'acteur.
export type ConopsDecisionShare = 'human' | 'system' | 'shared'

// Liens tolérants (voir domain.ConopsScenario) : une mission, activité ou
// SSS disparue laisse un lien mort que l'affichage ignore.
export interface ConopsScenario {
  id: string
  code: string
  title?: string
  kind?: ConopsScenarioKind
  missionId?: string
  // Pourquoi ce scénario mérite d'être joué.
  rationale?: string
  trigger?: string
  steps: ConopsScenarioStep[]
  decisionPoint?: ConopsDecisionPoint
  outcome?: string
  successCriterion?: string
  needs?: ConopsNeed[]
  specificationIds: string[]
  // Vide = retenu ; « discarded » = option écartée, gardée avec sa raison.
  status?: ConopsScenarioStatus
  discardReason?: string
}

export interface ConopsScenarioStep {
  id: string
  activityId?: string
  actor?: string
  action?: string
  decision?: ConopsDecisionShare
}

// Contexte envoyé à l'IA pour proposer des scénarios (llm.ConopsScenarioContext).
export interface ConopsScenarioContext {
  productName: string
  vision?: string
  problem?: string
  missions: {
    name: string
    activities: { ref: string; phase: string; name: string; actor: string; actorIsSystem?: boolean; version?: string }[]
    alternatives: string[]
    painPoints: string[]
  }[]
  existingScenarios: string[]
  hypotheses?: { code: string; text: string; risk?: string; status?: string }[]
  // Une case de la grille de couverture : mission (nom) × famille.
  focus?: { mission: string; kind: ConopsScenarioKind }
}

// Contexte de la revue contradictoire (llm.ConopsReviewContext).
export interface ConopsReviewContext {
  productName: string
  problem?: string
  limitations?: string
  hypotheses?: { code: string; text: string; risk?: string; status?: string }[]
  missions: ConopsScenarioContext['missions']
  scenarios: {
    code: string
    title: string
    kind: string
    mission?: string
    trigger?: string
    steps: string[]
    decisionPoint?: string
    outcome?: string
    successCriterion?: string
  }[]
  existingChallenges: string[]
}

// Lot F : relecture du document par l'IA (llm.ConopsProofreadContext) —
// le texte du Word, section par section.
export interface ConopsProofreadContext {
  productName: string
  sections: { id: string; number: string; title: string; text: string }[]
}

// Lot G1 : premier jet des champs rédigés (llm.ConopsDraftContext).
export interface ConopsDraftContext {
  productName: string
  document: ConopsProofreadContext['sections']
  fields: { key: string; label: string; hint?: string; current?: string; list?: boolean }[]
}

export interface DraftConopsField {
  key: string
  text?: string
  items?: string[]
}

// Lot G2 : Cible d'une mission proposée par l'IA (llm.TargetProposalContext).
export interface TargetProposalContext {
  productName: string
  problem?: string
  vision?: string
  differentiators?: string[]
  exclusions?: string
  limitations?: string
  versions: string[]
  mission: {
    name: string
    actors: { name: string; kind?: string; about?: string }[]
    phases: string[]
    activities: { ref: string; name: string; actor: string; phase: string; painPoints?: string[] }[]
    interactions?: { from: string; to: string; information?: string; condition?: string }[]
  }
}

export interface DraftTarget {
  activities: { name: string; actor: string; phase: string; from?: string; version?: string; description?: string }[]
  interactions: { from: string; fromActor?: string; to: string; toActor?: string; information?: string; condition?: string }[]
  newActors?: { name: string; kind?: string; about?: string }[]
  summary?: string
}

// Lot G3 : du brief au CONOPS (llm.ConopsBriefContext / llm.DraftBrief).
export interface ConopsBriefContext {
  productName: string
  brief: string
  existingMissions?: string[]
}

export interface DraftBrief {
  problem?: string
  exclusions?: string
  limitations?: string
  changeReasons?: string
  changePriorities?: string
  hypotheses: { text: string; risk?: string; verification?: string; evidence?: string }[]
  missions: { name: string; description: string; painPoints?: { activity: string; text: string }[] }[]
  // Lot H4 : pour chaque champ du cadrage, la phrase du brief qui le fonde.
  evidence?: { field: string; quote: string }[]
}

export type RemarkCategory = 'clarity' | 'jargon' | 'consistency' | 'vague' | 'missing'

export interface DraftConopsRemark {
  section: string
  category: RemarkCategory
  excerpt?: string
  remark: string
  suggestion?: string
}

export interface DraftConopsChallenge {
  title: string
  challenge: string
  target?: string
  category: string
  suggestion?: string
}

export interface DraftConopsScenario {
  title: string
  kind: string
  mission: string
  rationale?: string
  trigger?: string
  steps: { activityRef?: string; actor?: string; action: string; decision?: string }[]
  decisionPoint?: ConopsDecisionPoint
  outcome?: string
  successCriterion?: string
  needs?: string[]
}

export interface ProductVersion {
  id: string
  name: string
}

// Compte rendu d'un envoi vers le projet Robot Framework (robot.SyncReport).
export interface RobotSyncReport {
  dir: string
  createdDir: boolean
  created: string[] | null
  updated: string[] | null
  unchanged: string[] | null
  deleted: string[] | null
  skipped: { path: string; reason: string }[] | null
  resource: string
  keywordsAdded: string[] | null
  keywordsTotal: number
  emptySpecs: string[] | null
}

export interface ProductKpi {
  id: string
  name: string
  definition?: string
  unit?: string
  // Texte libre plutôt qu'un type numérique imposé (même philosophie que
  // Phase.duration) : un KPI peut être qualitatif.
  baseline?: string
  target?: string
  // Référence Product.pillars PAR NOM (pas un id) — un nom qui ne
  // correspond plus à aucun pilier reste un simple libellé orphelin sans
  // conséquence (pas de lookup cassé).
  pillar?: string
  // Référence un autre ProductKpi.id du MÊME produit (Phase 3 du plan
  // Produit/Vision/KPI) — absent/vide = KPI de premier niveau. L'arbre
  // n'est jamais stocké imbriqué, dérivé à l'affichage par kpiTree.ts.
  parentId?: string
  // Lot K5 : la version du produit qui doit tenir la cible (lien tolérant
  // vers Product.versions) et quand (« 6 mois après la mise en service »).
  versionId?: string
  horizon?: string
}

// ProductVisionContext fournit à l'IA le brouillon actuel de la vision
// produit (voir buildProductContext.ts) — utilisé à la fois pour l'affiner
// (generateVisionRefinement) et pour en dériver des suggestions de KPI
// (generateKpiSuggestions), Phase 2 du plan Produit/Vision/KPI.
export interface ProductVisionContext {
  productName: string
  visionStatement: string
  differentiators: string[]
  pillars: string[]
  // Lot H3 : le cadrage du CONOPS, quand les KPI demandés sont ses mesures
  // d'efficacité (internal/llm/draft.go, KpiConopsContext).
  conops?: { problem?: string; limitations?: string; changeReasons?: string; missions?: string[]; successCriteria?: string[] }
}

// DraftVisionRefinement est la vision affinée proposée par l'IA à partir
// d'un ProductVisionContext — une proposition à relire dans
// VisionRefinementModal.tsx, jamais appliquée automatiquement au produit.
export interface DraftVisionRefinement {
  visionStatement: string
  differentiators: string[]
  pillars: string[]
}

// DraftKpiSuggestion est un KPI proposé par l'IA à partir de la vision et
// des piliers du produit — même forme que ProductKpi sans id ni parentId
// (attribués à l'acceptation, voir VisionRefinementModal.tsx).
export interface DraftKpiSuggestion {
  name: string
  definition?: string
  unit?: string
  baseline?: string
  target?: string
  pillar?: string
  horizon?: string
}

interface DraftActor {
  name: string
  description?: string
}

interface DraftPhase {
  name: string
  order: number
  icon?: string
}

interface DraftActivity {
  name: string
  actorName: string
  phaseName: string
  description?: string
}

interface DraftInteraction {
  fromActivityName: string
  fromActorName: string
  toActivityName: string
  toActorName: string
  information: string
  condition?: string
  physicalEvidence?: string
}

export type Provider = 'anthropic' | 'mistral'

export interface Settings {
  configured: boolean
  provider: Provider | ''
  model: string
  baseUrl: string
  // Génération d'image (ADR-073/ADR-075, portrait de persona / sketch de
  // diagramme) — connexion (fournisseur/clé/modèle/URL de base)
  // INDÉPENDANTE de celle utilisée ci-dessus pour la génération de texte,
  // voir SettingsModal.tsx. "mistral" est le seul fournisseur valide
  // aujourd'hui.
  imageGenerationConfigured: boolean
  imageGenerationProvider: Provider | ''
  imageGenerationModel: string
  imageGenerationBaseUrl: string
}

// Deux couches distinctes par capacité de génération assistée, concaténées
// côté serveur au moment de l'appel (voir GenerateService.Prompts/
// ImageService.Prompts, internal/service/generate_service.go et
// image_service.go) :
// - process/specification/testScenario/painPointSolutions/imageGeneration :
//   le "skill" (onglet Skills), la méthode détaillée (étapes, règles de
//   rédaction, format de sortie — pour imageGeneration, les règles de
//   STYLE de l'illustration générée).
// - *Context : le "prompt" (onglet Prompts), le contexte et l'objectif de
//   la tâche — voir PromptEditor.tsx (partagé par SkillsPanel.tsx et
//   PromptsPanel.tsx) / internal/llm/prompts.go + image_prompts.go côté
//   serveur.
// painPointSolutions* couvre uniquement la 1re étape (proposer des
// solutions) de la résolution d'un point de friction (ADR-066/ADR-067) —
// la 2e étape (formaliser la solution choisie en SSS + test) reste fixe,
// pas de champs correspondants ici. imageGeneration* (ADR-073/ADR-074)
// régit le style COMMUN aux deux usages de la génération d'image (portrait
// de persona, sketch de diagramme) — les données propres à chaque usage
// restent générées côté serveur, jamais personnalisables.
export interface PromptSettings {
  process: string
  processContext: string
  specification: string
  specificationContext: string
  testScenario: string
  testScenarioContext: string
  painPointSolutions: string
  painPointSolutionsContext: string
  imageGeneration: string
  imageGenerationContext: string
  // visionRefinement/kpiSuggestions (Phase 2 du plan Produit/Vision/KPI) :
  // 6e et 7e paires personnalisables, même patron que les précédentes.
  visionRefinement: string
  visionRefinementContext: string
  kpiSuggestions: string
  kpiSuggestionsContext: string
  // userStory : 8e paire — traduction des SSS en User Stories Gherkin.
  userStory: string
  userStoryContext: string
  // conopsScenarios : 9e paire — scénarios opérationnels du CONOPS.
  conopsScenarios: string
  conopsScenariosContext: string
  // conopsReview : 10e paire — revue contradictoire du CONOPS.
  conopsReview: string
  conopsReviewContext: string
  // conopsProofread : 11e paire — relecture du document CONOPS (lot F).
  conopsProofread: string
  conopsProofreadContext: string
  // conopsDraft : 12e paire — premier jet des champs rédigés (lot G1).
  conopsDraft: string
  conopsDraftContext: string
  // conopsTarget : 13e paire — Cible d'une mission proposée (lot G2).
  conopsTarget: string
  conopsTargetContext: string
  // conopsBrief : 14e paire — du brief au CONOPS (lot G3).
  conopsBrief: string
  conopsBriefContext: string
}

export interface PromptSettingsResponse extends PromptSettings {
  customized: {
    process: boolean
    processContext: boolean
    specification: boolean
    specificationContext: boolean
    testScenario: boolean
    testScenarioContext: boolean
    painPointSolutions: boolean
    painPointSolutionsContext: boolean
    imageGeneration: boolean
    imageGenerationContext: boolean
    visionRefinement: boolean
    visionRefinementContext: boolean
    kpiSuggestions: boolean
    kpiSuggestionsContext: boolean
    userStory: boolean
    userStoryContext: boolean
    conopsScenarios: boolean
    conopsScenariosContext: boolean
    conopsReview: boolean
    conopsReviewContext: boolean
    conopsProofread: boolean
    conopsProofreadContext: boolean
    conopsDraft: boolean
    conopsDraftContext: boolean
    conopsTarget: boolean
    conopsTargetContext: boolean
    conopsBrief: boolean
    conopsBriefContext: boolean
  }
  defaults: PromptSettings
}

// DraftActivityChange cible une activité déjà existante par son nom et son
// acteur ACTUELS (activityName/actorName), pour lui appliquer une
// modification (renommage, nouvelle description, réaffectation d'acteur/de
// phase) plutôt que d'en créer une nouvelle — utilisé quand le texte envoyé
// au LLM contenait le processus déjà existant en contexte (mise à jour
// incrémentale, voir mergeDraft.ts).
interface DraftActivityChange {
  activityName: string
  actorName: string
  newName?: string
  newDescription?: string
  newActorName?: string
  newPhaseName?: string
}

export interface DraftProcess {
  actors: DraftActor[]
  phases: DraftPhase[]
  activities: DraftActivity[]
  interactions: DraftInteraction[]
  activityChanges?: DraftActivityChange[]
}

export interface ActivityRef {
  name: string
  actorName: string
  // Scénarios opérationnels du CONOPS où l'activité intervient (contexte
  // de la génération des SSS, voir scenarioHints).
  scenarios?: string[]
}

export interface DraftSpecification {
  activityName: string
  actorName: string
  text: string
  rationale?: string
  // Non vide : cette proposition RÉVISE la spécification existante portant
  // ce code (ex. "SSS-001") plutôt que d'en créer une nouvelle — voir
  // mergeSpecDraftsAcrossMissions.ts, qui applique la révision en
  // conservant l'id existant et repasse son statut en brouillon.
  revisesCode?: string
}

export interface SpecRef {
  code: string
  text: string
}

interface DraftTestStep {
  action: string
  expectedResult: string
}

export interface DraftTestScenario {
  specificationCode: string
  // Non vide : ce test cible la User Story portant ce code (fourni en
  // entrée, voir UserStoryRef) plutôt que la spécification entière.
  userStoryCode?: string
  title: string
  preconditions?: string
  steps: DraftTestStep[]
  acceptanceCriteria: string[]
}

// Spécification à traduire en User Stories : son code, son texte, et les
// activités/acteurs qui la tracent (pour le rôle "En tant que…").
export interface UserStorySpecRef {
  code: string
  text: string
  activities: ActivityRef[]
}

interface DraftGherkinScenario {
  title: string
  edgeCase: boolean
  given: string[]
  when: string[]
  then: string[]
}

export interface DraftUserStory {
  specificationCode: string
  title: string
  asA: string
  iWant: string
  soThat: string
  scenarios: DraftGherkinScenario[]
  acceptanceCriteria: string[]
}

// User Story déjà rédigée, transmise au LLM pour proposer des tests qui la
// ciblent : texte Gherkin complet (formatUserStoryGherkin, gherkin.ts).
export interface UserStoryRef {
  code: string
  specificationCode: string
  title: string
  gherkin: string
  acceptanceCriteria: string[]
}

// Import d'un dossier data d'une version précédente (POST /api/import/legacy,
// internal/service/legacy_import.go) : le contenu brut des fichiers, ce
// qu'on en reprend, et le produit qui le reçoit (existant ou nouveau).
export interface LegacyImportRequest {
  productsJson: string
  projects: string[]
  sourceProductId: string
  missionIds: string[]
  targetProductId?: string
  newProductName?: string
}

interface LegacyImportMission {
  id: string
  name: string
  reason?: string
}

export interface LegacyImportResult {
  product: Product
  imported: LegacyImportMission[]
  skipped: LegacyImportMission[]
  added: Record<string, number>
  filled: string[]
  dropped: string[]
}
