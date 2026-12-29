// Package llm appelle l'API Claude pour extraire une ébauche de processus
// (acteurs, phases, activités, interactions) à partir d'une description en
// langage naturel. Le résultat est toujours une proposition : c'est à
// l'utilisateur de la relire et de l'éditer avant sauvegarde (voir
// docs/decisions-log.md, ADR-002).
package llm

import "strings"

// DraftProcess est la structure extraite du texte libre, référencée par nom
// (et non par ID) puisqu'elle ne connaît pas encore le projet cible : c'est
// au frontend de la fusionner avec le projet ouvert.
type DraftProcess struct {
	Actors       []DraftActor       `json:"actors"`
	Phases       []DraftPhase       `json:"phases"`
	Activities   []DraftActivity    `json:"activities"`
	Interactions []DraftInteraction `json:"interactions"`
	// ActivityChanges décrit des modifications d'activités DÉJÀ existantes
	// (renommage, nouvelle description, réaffectation d'acteur/de phase),
	// utilisé quand le texte d'entrée fournissait le processus déjà
	// existant en contexte (voir DefaultProcessPrompt) — jamais rempli lors
	// d'une génération initiale sur un projet vide, puisqu'il n'y a alors
	// rien d'existant à modifier.
	ActivityChanges []DraftActivityChange `json:"activityChanges,omitempty"`
}

// normalize garantit des tranches non nulles : un tableau racine omis par le
// modèle (malgré le schéma "required", pas toujours strictement respecté
// selon le fournisseur) désérialise en nil, qui se sérialise en JSON "null"
// — imposs. à itérer côté frontend (`for (const x of draft.actors)`, voir
// ADR-047). ActivityChanges reste éventuellement nil : il est légitimement
// absent hors mise à jour incrémentale (`omitempty` côté Go).
func (d *DraftProcess) normalize() {
	if d.Actors == nil {
		d.Actors = []DraftActor{}
	}
	if d.Phases == nil {
		d.Phases = []DraftPhase{}
	}
	if d.Activities == nil {
		d.Activities = []DraftActivity{}
	}
	if d.Interactions == nil {
		d.Interactions = []DraftInteraction{}
	}
}

// DraftActivityChange cible une activité déjà existante par son nom et son
// acteur ACTUELS (ActivityName/ActorName), puis ne porte que les champs
// NewXxx qui changent réellement (les autres restent vides). Comme
// DraftActivity, c'est une proposition à relire avant sauvegarde (ADR-002) —
// la fusion côté frontend (mergeDraft.ts) n'applique un changement que si
// l'activité ciblée est retrouvée telle quelle dans le projet, jamais de
// suppression.
type DraftActivityChange struct {
	ActivityName   string `json:"activityName"`
	ActorName      string `json:"actorName"`
	NewName        string `json:"newName,omitempty"`
	NewDescription string `json:"newDescription,omitempty"`
	NewActorName   string `json:"newActorName,omitempty"`
	NewPhaseName   string `json:"newPhaseName,omitempty"`
}

type DraftActor struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type DraftPhase struct {
	Name  string `json:"name"`
	Order int    `json:"order"`
	// Icon est un emoji unique proposé pour illustrer concrètement cette
	// phase (ADR-059) — optionnel, une phase déjà existante n'en reçoit
	// jamais un via mergeDraft.ts (seules les phases nouvellement créées en
	// sont dotées, voir ADR-040 sur le comportement additif de la fusion).
	Icon string `json:"icon,omitempty"`
}

type DraftActivity struct {
	Name        string `json:"name"`
	ActorName   string `json:"actorName"`
	PhaseName   string `json:"phaseName"`
	Description string `json:"description,omitempty"`
}

// FromActorName/ToActorName lèvent l'ambiguïté quand deux acteurs
// différents ont une activité de même nom (ex. "Payer" pour le client et
// pour le serveur) : sans eux, la fusion côté frontend (mergeDraft.ts) ne
// pourrait retrouver l'activité que par son nom seul, et relierait
// l'interaction à la mauvaise activité si plusieurs partagent ce nom.
type DraftInteraction struct {
	FromActivityName string `json:"fromActivityName"`
	FromActorName    string `json:"fromActorName"`
	ToActivityName   string `json:"toActivityName"`
	ToActorName      string `json:"toActorName"`
	Information      string `json:"information"`
	// Condition, optionnelle, fait de cette interaction un embranchement :
	// vide pour un flux normal (voir Interaction.Condition, ADR-060).
	Condition string `json:"condition,omitempty"`
	// PhysicalEvidence, optionnelle, reprend le même champ que
	// Interaction.PhysicalEvidence (ADR-071) — à la différence de Condition,
	// ce champ était jusqu'ici volontairement absent de la génération LLM
	// (manuel uniquement) ; désormais proposé aussi par le LLM quand le
	// texte décrit ou laisse deviner une preuve physique perceptible par le
	// client (reçu, email, étiquette...), sans jamais en inventer une par
	// défaut pour un échange purement interne.
	PhysicalEvidence string `json:"physicalEvidence,omitempty"`
}

// ActivityRef identifie une activité par son nom et celui de son acteur,
// tel qu'affichés dans le projet ouvert (pas d'ID : le LLM ne connaît que
// le texte du processus).
type ActivityRef struct {
	Name      string `json:"name"`
	ActorName string `json:"actorName"`
	// Scenarios : scénarios opérationnels du CONOPS où l'activité intervient
	// (code, type, titre, étape, qui décide) — contexte pour la génération
	// des SSS, qui fait remonter les besoins des modes dégradés et du
	// partage des décisions. Vide pour les autres usages d'ActivityRef.
	Scenarios []string `json:"scenarios,omitempty"`
}

// specificationsRequest est le message utilisateur envoyé au LLM par
// GenerateSpecifications (anthropic.go/mistral.go) — les activités à
// couvrir, et les spécifications déjà rédigées du produit (pour que le
// modèle puisse proposer une révision plutôt qu'un doublon, voir
// DraftSpecification.RevisesCode). ExistingSpecifications omis (pas vide)
// quand aucune n'existe encore, pour ne pas alourdir le prompt sans raison.
type specificationsRequest struct {
	Activities             []ActivityRef `json:"activities"`
	ExistingSpecifications []SpecRef     `json:"existingSpecifications,omitempty"`
}

// DraftSpecification est un besoin partie prenante (SSS) proposé pour une
// activité donnée, au format d'exigence habituel (une phrase atomique,
// vérifiable, "le système doit ..."). Comme DraftProcess, c'est une
// proposition à relire avant sauvegarde (ADR-002).
type DraftSpecification struct {
	ActivityName string `json:"activityName"`
	ActorName    string `json:"actorName"`
	Text         string `json:"text"`
	Rationale    string `json:"rationale,omitempty"`
	// RevisesCode, quand non vide, signale que cette proposition RÉVISE une
	// spécification déjà existante (son code, ex. "SSS-001", fourni en
	// entrée via existingSpecifications) plutôt que d'en créer une
	// nouvelle — l'impact d'une activité qui recoupe un besoin déjà
	// couvert, mais dont la formulation actuelle ne l'englobe pas encore
	// (ex. nouvelle mission liée au produit). Le frontend
	// (mergeSpecDraftsAcrossMissions.ts) applique alors la révision en
	// conservant l'id existant — jamais une suppression/recréation — et
	// repasse son statut en brouillon pour re-validation.
	RevisesCode string `json:"revisesCode,omitempty"`
}

// SpecRef identifie une spécification par son code (ex. "SSS-001"), tel
// qu'affiché dans le projet ouvert : comme ActivityRef pour les
// activités, le LLM ne connaît pas les ID internes, seulement le texte
// du projet.
type SpecRef struct {
	Code string `json:"code"`
	Text string `json:"text"`
}

// DraftTestStep est une étape d'un scénario de test V&V proposé : une
// action et le résultat attendu, au format Polarion habituel.
type DraftTestStep struct {
	Action         string `json:"action"`
	ExpectedResult string `json:"expectedResult"`
}

// DraftTestScenario est un scénario de test de vérification/validation
// proposé pour une spécification donnée (identifiée par son code, voir
// SpecRef). Comme DraftSpecification, c'est une proposition à relire
// avant sauvegarde (ADR-002).
type DraftTestScenario struct {
	SpecificationCode string `json:"specificationCode"`
	// UserStoryCode, quand non vide, restreint ce test à une User Story
	// précise de la spécification (code fourni en entrée, voir
	// UserStoryRef) — vide pour un test de la spécification dans son
	// ensemble.
	UserStoryCode      string          `json:"userStoryCode,omitempty"`
	Title              string          `json:"title"`
	Preconditions      string          `json:"preconditions,omitempty"`
	Steps              []DraftTestStep `json:"steps"`
	AcceptanceCriteria []string        `json:"acceptanceCriteria"`
}

// testScenariosRequest est le message utilisateur envoyé au LLM par
// GenerateTestScenarios : les spécifications à vérifier et, si elles
// existent, leurs User Stories Gherkin (pour des tests ciblant chacune
// d'elles en plus des tests de la spécification).
type testScenariosRequest struct {
	Specifications []SpecRef      `json:"specifications"`
	UserStories    []UserStoryRef `json:"userStories,omitempty"`
}

// UserStorySpecRef est une spécification à traduire en User Stories : son
// code et son texte, plus les activités (et leurs acteurs) qui la tracent
// — de quoi choisir le bon rôle pour le récit "En tant que…" plutôt que de
// le deviner depuis le seul texte de l'exigence.
type UserStorySpecRef struct {
	Code       string        `json:"code"`
	Text       string        `json:"text"`
	Activities []ActivityRef `json:"activities,omitempty"`
}

// userStoriesRequest est le message utilisateur envoyé au LLM par
// GenerateUserStories.
type userStoriesRequest struct {
	Specifications []UserStorySpecRef `json:"specifications"`
}

// DraftGherkinScenario est un scénario Gherkin proposé (Étant donné /
// Quand / Alors) — EdgeCase distingue un cas limite du scénario nominal.
type DraftGherkinScenario struct {
	Title    string   `json:"title"`
	EdgeCase bool     `json:"edgeCase,omitempty"`
	Given    []string `json:"given"`
	When     []string `json:"when"`
	Then     []string `json:"then"`
}

// DraftUserStory est une User Story proposée pour une spécification
// (identifiée par son code) : récit (AsA/IWant/SoThat, sans les mots-clés
// "En tant que"/"je veux"/"afin de", ajoutés à l'affichage), scénarios
// Gherkin (un nominal + des cas limites) et critères d'acceptation. Comme
// les autres drafts, une proposition à relire avant sauvegarde (ADR-002).
type DraftUserStory struct {
	SpecificationCode  string                 `json:"specificationCode"`
	Title              string                 `json:"title"`
	AsA                string                 `json:"asA"`
	IWant              string                 `json:"iWant"`
	SoThat             string                 `json:"soThat"`
	Scenarios          []DraftGherkinScenario `json:"scenarios"`
	AcceptanceCriteria []string               `json:"acceptanceCriteria"`
}

// normalizeUserStories garantit des tranches non nulles dans chaque story
// (même raison que DraftProcess.normalize, ADR-047) — un tableau omis par
// le fournisseur se sérialiserait en `null`, non itérable côté frontend.
func normalizeUserStories(stories []DraftUserStory) []DraftUserStory {
	if stories == nil {
		return []DraftUserStory{}
	}
	for i := range stories {
		us := &stories[i]
		if us.Scenarios == nil {
			us.Scenarios = []DraftGherkinScenario{}
		}
		if us.AcceptanceCriteria == nil {
			us.AcceptanceCriteria = []string{}
		}
		for j := range us.Scenarios {
			sc := &us.Scenarios[j]
			if sc.Given == nil {
				sc.Given = []string{}
			}
			if sc.When == nil {
				sc.When = []string{}
			}
			if sc.Then == nil {
				sc.Then = []string{}
			}
		}
	}
	return stories
}

// UserStoryRef identifie une User Story déjà rédigée, transmise au LLM
// pour proposer des tests qui la ciblent : son code, la spécification
// qu'elle couvre, son titre et son texte Gherkin complet (récit +
// scénarios, déjà mis en forme par l'appelant), plus ses critères
// d'acceptation.
type UserStoryRef struct {
	Code               string   `json:"code"`
	SpecificationCode  string   `json:"specificationCode"`
	Title              string   `json:"title"`
	Gherkin            string   `json:"gherkin"`
	AcceptanceCriteria []string `json:"acceptanceCriteria,omitempty"`
}

// normalizeTestScenarios garantit Steps/AcceptanceCriteria non nuls.
func normalizeTestScenarios(scenarios []DraftTestScenario) []DraftTestScenario {
	if scenarios == nil {
		return []DraftTestScenario{}
	}
	for i := range scenarios {
		if scenarios[i].Steps == nil {
			scenarios[i].Steps = []DraftTestStep{}
		}
		if scenarios[i].AcceptanceCriteria == nil {
			scenarios[i].AcceptanceCriteria = []string{}
		}
	}
	return scenarios
}

// PainPointContext décrit le point de friction à résoudre ainsi que le
// contexte nécessaire pour proposer des solutions réalistes — l'activité,
// l'acteur et la phase concernés, et un résumé du reste du processus
// (activités et interactions déjà existantes) pour ancrer les
// propositions d'ajout/suppression/fusion dans ce qui existe déjà plutôt
// que d'inventer des éléments hors contexte (ADR-066).
type PainPointContext struct {
	ActivityName  string             `json:"activityName"`
	ActorName     string             `json:"actorName"`
	PhaseName     string             `json:"phaseName"`
	PainPointText string             `json:"painPointText"`
	Activities    []ActivityRef      `json:"activities"`
	Interactions  []DraftInteraction `json:"interactions"`
}

// DraftPainPointSolution est une proposition de résolution STRUCTURELLE
// d'un point de friction — délibérément pas une SSS directement (ADR-066,
// à la demande explicite de l'utilisateur) : décrit un changement concret
// au diagramme (ajout/suppression d'interaction, ajout/suppression/fusion
// d'activités), à choisir par l'utilisateur avant de générer la
// spécification correspondante.
type DraftPainPointSolution struct {
	Description string `json:"description"`
	// ChangeType classe la solution parmi : add_interaction,
	// remove_interaction, add_activity, remove_activity, merge_activities
	// — sert à la fois à l'affichage (icône/étiquette côté frontend) et à
	// savoir quels champs de PainPointResolution.DiagramChange remplir une
	// fois cette solution choisie.
	ChangeType string `json:"changeType"`
}

// DraftPainPointDiagramChange décrit, une fois une DraftPainPointSolution
// choisie, le changement structurel concret à appliquer au diagramme
// CIBLE (jamais à l'état actuel) — seuls les champs pertinents pour le
// ChangeType de la solution choisie sont renseignés, les autres restent
// vides. Toujours par NOM (activité/acteur/phase), jamais par ID : ces
// noms sont résolus côté frontend au sein des collections de la cible
// (mergePainPointResolution.ts), best-effort — si un nom ne correspond à
// rien, le changement structurel est simplement ignoré (la SSS/le test,
// eux, sont toujours ajoutés).
type DraftPainPointDiagramChange struct {
	// add_activity : nouvelle activité à ajouter.
	NewActivityName        string `json:"newActivityName,omitempty"`
	NewActivityActorName   string `json:"newActivityActorName,omitempty"`
	NewActivityPhaseName   string `json:"newActivityPhaseName,omitempty"`
	NewActivityDescription string `json:"newActivityDescription,omitempty"`

	// remove_activity : activité existante à retirer (souvent l'activité
	// porteuse du point de friction lui-même).
	RemoveActivityName string `json:"removeActivityName,omitempty"`

	// merge_activities : activités existantes à fusionner en une seule.
	MergeActivityNames []string `json:"mergeActivityNames,omitempty"`
	MergedActivityName string   `json:"mergedActivityName,omitempty"`

	// add_interaction : nouvel échange entre deux activités existantes.
	InteractionFromActivityName string `json:"interactionFromActivityName,omitempty"`
	InteractionToActivityName   string `json:"interactionToActivityName,omitempty"`
	InteractionInformation      string `json:"interactionInformation,omitempty"`

	// remove_interaction : échange existant à retirer, identifié par ses
	// deux activités.
	RemoveInteractionFromActivityName string `json:"removeInteractionFromActivityName,omitempty"`
	RemoveInteractionToActivityName   string `json:"removeInteractionToActivityName,omitempty"`
}

// PainPointResolution est la SSS + le scénario de test + le changement
// structurel générés une fois qu'une DraftPainPointSolution a été choisie
// (ADR-066). Champs à plat plutôt que DraftSpecification/DraftTestScenario
// imbriqués : pas d'ActivityName/ActorName/SpecificationCode à faire
// correspondre ensuite (contrairement à une génération en lot, celle-ci
// vise une seule activité et une seule spécification, déjà connues de
// l'appelant).
type PainPointResolution struct {
	SpecificationText      string                      `json:"specificationText"`
	SpecificationRationale string                      `json:"specificationRationale,omitempty"`
	TestTitle              string                      `json:"testTitle"`
	TestPreconditions      string                      `json:"testPreconditions,omitempty"`
	TestSteps              []DraftTestStep             `json:"testSteps"`
	DiagramChange          DraftPainPointDiagramChange `json:"diagramChange"`
}

// ProductVisionContext fournit à l'IA le brouillon actuel de la vision
// produit (souvent informel/incomplet, saisi à la main dans
// ProductsScreen.tsx) — utilisé à la fois pour l'affiner
// (GenerateVisionRefinement) et pour en dériver des suggestions de KPI
// (GenerateKpiSuggestions), Phase 2 du plan Produit/Vision/KPI.
type ProductVisionContext struct {
	ProductName     string   `json:"productName"`
	VisionStatement string   `json:"visionStatement"`
	Differentiators []string `json:"differentiators"`
	Pillars         []string `json:"pillars"`
	// Conops : le cadrage du CONOPS, quand les KPI demandés sont ses
	// mesures d'efficacité (lot H3 de l'audit « mission CONOPS ») — la
	// valeur de départ vient alors du cadrage s'il la donne.
	Conops *KpiConopsContext `json:"conops,omitempty"`
}

// KpiConopsContext : ce que le CONOPS établit déjà — problème, situation
// actuelle, raisons du changement, missions, critères de succès des
// scénarios — pour en tirer des mesures d'efficacité.
type KpiConopsContext struct {
	Problem         string   `json:"problem,omitempty"`
	Limitations     string   `json:"limitations,omitempty"`
	ChangeReasons   string   `json:"changeReasons,omitempty"`
	Missions        []string `json:"missions,omitempty"`
	SuccessCriteria []string `json:"successCriteria,omitempty"`
}

func (c *KpiConopsContext) empty() bool {
	return c == nil || (strings.TrimSpace(c.Problem) == "" && strings.TrimSpace(c.Limitations) == "" && strings.TrimSpace(c.ChangeReasons) == "" && len(c.Missions) == 0)
}

// HasContent : la vision, ou à défaut le cadrage du CONOPS, donne de quoi
// proposer des KPI.
func (c ProductVisionContext) HasContent() bool {
	return strings.TrimSpace(c.VisionStatement) != "" || len(c.Differentiators) > 0 || len(c.Pillars) > 0 || !c.Conops.empty()
}

// DraftVisionRefinement est la vision affinée proposée par l'IA à partir
// d'un ProductVisionContext — comme tout autre draft de l'app (ADR-002),
// une proposition à relire et éditer avant application (jamais enregistrée
// automatiquement : VisionRefinementModal.tsx met seulement à jour le
// brouillon local de ProductsScreen.tsx, "Enregistrer" reste un geste
// explicite séparé).
type DraftVisionRefinement struct {
	VisionStatement string   `json:"visionStatement"`
	Differentiators []string `json:"differentiators"`
	Pillars         []string `json:"pillars"`
}

func (d *DraftVisionRefinement) normalize() {
	if d.Differentiators == nil {
		d.Differentiators = []string{}
	}
	if d.Pillars == nil {
		d.Pillars = []string{}
	}
}

// DraftKpiSuggestion est un KPI proposé par l'IA à partir de la vision et
// des piliers du produit (ProductVisionContext) — même forme que
// domain.ProductKpi sans l'ID ni le ParentID (attribués côté frontend à
// l'acceptation, un KPI suggéré est toujours de premier niveau : rattacher
// une suggestion à un KPI parent existant reste un geste manuel ultérieur).
type DraftKpiSuggestion struct {
	Name       string `json:"name"`
	Definition string `json:"definition,omitempty"`
	Unit       string `json:"unit,omitempty"`
	Baseline   string `json:"baseline,omitempty"`
	Target     string `json:"target,omitempty"`
	Pillar     string `json:"pillar,omitempty"`
	// Lot K5 : quand la cible doit être atteinte, si le cadrage le dit.
	Horizon string `json:"horizon,omitempty"`
}

// ConopsScenarioContext : ce que l'IA reçoit pour proposer les scénarios
// opérationnels du CONOPS d'un produit — les missions liées (activités de
// la Cible dans l'ordre, alternatives conditionnelles, irritants de
// l'Actuel) et les scénarios déjà rédigés (à ne pas reproposer).
type ConopsScenarioContext struct {
	ProductName       string                  `json:"productName"`
	Vision            string                  `json:"vision,omitempty"`
	Problem           string                  `json:"problem,omitempty"`
	Missions          []ConopsScenarioMission `json:"missions"`
	ExistingScenarios []string                `json:"existingScenarios"`
	// Hypotheses : hypothèses du cadrage (code, énoncé, risque, état) —
	// une hypothèse à vérifier ou tombée appelle un scénario où elle est
	// fausse.
	Hypotheses []ConopsScenarioHypothesis `json:"hypotheses,omitempty"`
	// Focus : une case de la grille de couverture (mission × famille) —
	// l'IA ne propose alors que pour elle.
	Focus *ConopsScenarioFocus `json:"focus,omitempty"`
}

type ConopsScenarioHypothesis struct {
	Code   string `json:"code"`
	Text   string `json:"text"`
	Risk   string `json:"risk,omitempty"`
	Status string `json:"status,omitempty"`
}

type ConopsScenarioFocus struct {
	Mission string `json:"mission"`
	Kind    string `json:"kind"`
}

type ConopsScenarioMission struct {
	Name         string                   `json:"name"`
	Activities   []ConopsScenarioActivity `json:"activities"`
	Alternatives []string                 `json:"alternatives"`
	PainPoints   []string                 `json:"painPoints"`
}

type ConopsScenarioActivity struct {
	Ref           string `json:"ref"`
	Phase         string `json:"phase"`
	Name          string `json:"name"`
	Actor         string `json:"actor"`
	ActorIsSystem bool   `json:"actorIsSystem,omitempty"`
	Version       string `json:"version,omitempty"`
}

// DraftConopsScenario : scénario proposé par l'IA, à relire et éditer
// (ADR-002) — l'ID, le code SCN-xxx et la résolution de Mission/ActivityRef
// vers des identifiants sont faits côté frontend à l'acceptation.
type DraftConopsScenario struct {
	Title            string                    `json:"title"`
	Kind             string                    `json:"kind"`
	Mission          string                    `json:"mission"`
	Rationale        string                    `json:"rationale,omitempty"`
	Trigger          string                    `json:"trigger,omitempty"`
	Steps            []DraftConopsScenarioStep `json:"steps"`
	DecisionPoint    *DraftDecisionPoint       `json:"decisionPoint,omitempty"`
	Outcome          string                    `json:"outcome,omitempty"`
	SuccessCriterion string                    `json:"successCriterion,omitempty"`
	Needs            []string                  `json:"needs,omitempty"`
}

type DraftDecisionPoint struct {
	Who         string `json:"who,omitempty"`
	What        string `json:"what,omitempty"`
	When        string `json:"when,omitempty"`
	Information string `json:"information,omitempty"`
}

type DraftConopsScenarioStep struct {
	ActivityRef string `json:"activityRef,omitempty"`
	Actor       string `json:"actor,omitempty"`
	Action      string `json:"action"`
	Decision    string `json:"decision,omitempty"`
}

func normalizeConopsScenarios(list []DraftConopsScenario) []DraftConopsScenario {
	if list == nil {
		return []DraftConopsScenario{}
	}
	for i := range list {
		if list[i].Steps == nil {
			list[i].Steps = []DraftConopsScenarioStep{}
		}
	}
	return list
}

// ConopsReviewContext : ce que l'IA reçoit pour la revue contradictoire
// (« équipe rouge ») du CONOPS d'un produit — le cadrage (problème,
// limitations, hypothèses), les missions (Cible) et les scénarios retenus,
// plus les objections déjà relevées (à ne pas répéter).
type ConopsReviewContext struct {
	ProductName        string                     `json:"productName"`
	Problem            string                     `json:"problem,omitempty"`
	Limitations        string                     `json:"limitations,omitempty"`
	Hypotheses         []ConopsScenarioHypothesis `json:"hypotheses,omitempty"`
	Missions           []ConopsScenarioMission    `json:"missions"`
	Scenarios          []ConopsReviewScenario     `json:"scenarios"`
	ExistingChallenges []string                   `json:"existingChallenges"`
}

type ConopsReviewScenario struct {
	Code             string   `json:"code"`
	Title            string   `json:"title"`
	Kind             string   `json:"kind"`
	Mission          string   `json:"mission,omitempty"`
	Trigger          string   `json:"trigger,omitempty"`
	Steps            []string `json:"steps"`
	DecisionPoint    string   `json:"decisionPoint,omitempty"`
	Outcome          string   `json:"outcome,omitempty"`
	SuccessCriterion string   `json:"successCriterion,omitempty"`
}

// DraftConopsChallenge : objection de la revue contradictoire, à trancher
// par l'équipe (retenue, acceptée comme risque, écartée).
type DraftConopsChallenge struct {
	Title      string `json:"title"`
	Challenge  string `json:"challenge"`
	Target     string `json:"target,omitempty"`
	Category   string `json:"category"`
	Suggestion string `json:"suggestion,omitempty"`
}

// ConopsProofreadContext : le document CONOPS tel que l'exploitant le
// lira (texte du Word, section par section), pour une relecture de
// rédaction — lot F de l'audit contradictoire.
type ConopsProofreadContext struct {
	ProductName string                   `json:"productName"`
	Sections    []ConopsProofreadSection `json:"sections"`
}

type ConopsProofreadSection struct {
	ID     string `json:"id"`
	Number string `json:"number"`
	Title  string `json:"title"`
	Text   string `json:"text"`
}

// DraftConopsRemark : remarque de relecture sur une section du document
// (Section = ConopsProofreadSection.ID), déposée comme commentaire.
type DraftConopsRemark struct {
	Section    string `json:"section"`
	Category   string `json:"category"`
	Excerpt    string `json:"excerpt,omitempty"`
	Remark     string `json:"remark"`
	Suggestion string `json:"suggestion,omitempty"`
}

// ConopsDraftContext : les champs du CONOPS à rédiger (clé, libellé,
// consigne, texte actuel, liste ou non) et le document tel qu'il est,
// section par section — la matière dont l'IA doit partir (lot G1).
type ConopsDraftContext struct {
	ProductName string                   `json:"productName"`
	Document    []ConopsProofreadSection `json:"document"`
	Fields      []ConopsDraftFieldSpec   `json:"fields"`
}

type ConopsDraftFieldSpec struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Hint    string `json:"hint,omitempty"`
	Current string `json:"current,omitempty"`
	List    bool   `json:"list,omitempty"`
}

// DraftConopsField : premier jet d'un champ — Text pour un champ rédigé,
// Items pour une liste (un élément par ligne).
type DraftConopsField struct {
	Key   string   `json:"key"`
	Text  string   `json:"text,omitempty"`
	Items []string `json:"items,omitempty"`
}

// TargetProposalContext : ce que l'IA reçoit pour proposer la Cible d'une
// mission (lot G2) — le cadrage du produit, ses versions, et la mission
// dans son état Actuel (activités avec leur ref et leurs irritants).
type TargetProposalContext struct {
	ProductName     string        `json:"productName"`
	Problem         string        `json:"problem,omitempty"`
	Vision          string        `json:"vision,omitempty"`
	Differentiators []string      `json:"differentiators,omitempty"`
	Exclusions      string        `json:"exclusions,omitempty"`
	Limitations     string        `json:"limitations,omitempty"`
	Versions        []string      `json:"versions"`
	Mission         TargetMission `json:"mission"`
}

type TargetMission struct {
	Name         string                  `json:"name"`
	Actors       []TargetActor           `json:"actors"`
	Phases       []string                `json:"phases"`
	Activities   []TargetCurrentActivity `json:"activities"`
	Interactions []TargetInteraction     `json:"interactions,omitempty"`
}

type TargetActor struct {
	Name  string `json:"name"`
	Kind  string `json:"kind,omitempty"`
	About string `json:"about,omitempty"`
}

type TargetCurrentActivity struct {
	Ref        string   `json:"ref"`
	Name       string   `json:"name"`
	Actor      string   `json:"actor"`
	Phase      string   `json:"phase"`
	PainPoints []string `json:"painPoints,omitempty"`
}

type TargetInteraction struct {
	From        string `json:"from"`
	To          string `json:"to"`
	Information string `json:"information,omitempty"`
	Condition   string `json:"condition,omitempty"`
}

// DraftTarget : la Cible proposée. Une activité reprend (From = ref) ou
// transforme une activité de l'Actuel, ou est nouvelle (From vide) ; une
// activité de l'Actuel absente est retirée. Version : nom d'une version
// du produit, ou « hors produit ».
type DraftTarget struct {
	Activities   []DraftTargetActivity    `json:"activities"`
	Interactions []DraftTargetInteraction `json:"interactions"`
	NewActors    []TargetActor            `json:"newActors,omitempty"`
	Summary      string                   `json:"summary,omitempty"`
}

type DraftTargetActivity struct {
	Name        string `json:"name"`
	Actor       string `json:"actor"`
	Phase       string `json:"phase"`
	From        string `json:"from,omitempty"`
	Version     string `json:"version,omitempty"`
	Description string `json:"description,omitempty"`
}

type DraftTargetInteraction struct {
	From        string `json:"from"`
	FromActor   string `json:"fromActor,omitempty"`
	To          string `json:"to"`
	ToActor     string `json:"toActor,omitempty"`
	Information string `json:"information,omitempty"`
	Condition   string `json:"condition,omitempty"`
}

// ConopsBriefContext : un brief collé ou importé (note, compte rendu
// d'entretien, cahier des charges), dont on tire le cadrage et les
// missions du CONOPS (lot G3).
type ConopsBriefContext struct {
	ProductName      string   `json:"productName"`
	Brief            string   `json:"brief"`
	ExistingMissions []string `json:"existingMissions,omitempty"`
}

// DraftBrief : le cadrage tiré du brief et les missions à cartographier —
// Description raconte l'état ACTUEL de la mission (qui fait quoi, dans
// quel ordre), assez pour en générer la carte ; PainPoints rattache les
// irritants aux activités qu'elle nomme.
type DraftBrief struct {
	Problem          string                 `json:"problem,omitempty"`
	Exclusions       string                 `json:"exclusions,omitempty"`
	Limitations      string                 `json:"limitations,omitempty"`
	ChangeReasons    string                 `json:"changeReasons,omitempty"`
	ChangePriorities string                 `json:"changePriorities,omitempty"`
	Hypotheses       []DraftBriefHypothesis `json:"hypotheses"`
	Missions         []DraftBriefMission    `json:"missions"`
	Evidence         []DraftBriefEvidence   `json:"evidence"`
}

type DraftBriefHypothesis struct {
	Text         string `json:"text"`
	Risk         string `json:"risk,omitempty"`
	Verification string `json:"verification,omitempty"`
	// Evidence : la phrase du brief qui fonde l'hypothèse, mot pour mot.
	Evidence string `json:"evidence,omitempty"`
}

// DraftBriefEvidence : pour un champ du cadrage, la phrase du brief qui le
// fonde, recopiée mot pour mot (lot H4) — l'application vérifie qu'elle
// figure bien dans le brief.
type DraftBriefEvidence struct {
	Field string `json:"field"`
	Quote string `json:"quote"`
}

type DraftBriefMission struct {
	Name        string                `json:"name"`
	Description string                `json:"description"`
	PainPoints  []DraftBriefPainPoint `json:"painPoints,omitempty"`
}

type DraftBriefPainPoint struct {
	Activity string `json:"activity"`
	Text     string `json:"text"`
}

func normalizeDraftBrief(d *DraftBrief) *DraftBrief {
	if d == nil {
		d = &DraftBrief{}
	}
	if d.Hypotheses == nil {
		d.Hypotheses = []DraftBriefHypothesis{}
	}
	if d.Missions == nil {
		d.Missions = []DraftBriefMission{}
	}
	if d.Evidence == nil {
		d.Evidence = []DraftBriefEvidence{}
	}
	return d
}

func normalizeDraftTarget(d *DraftTarget) *DraftTarget {
	if d == nil {
		d = &DraftTarget{}
	}
	if d.Activities == nil {
		d.Activities = []DraftTargetActivity{}
	}
	if d.Interactions == nil {
		d.Interactions = []DraftTargetInteraction{}
	}
	if d.NewActors == nil {
		d.NewActors = []TargetActor{}
	}
	return d
}

func normalizeConopsFields(list []DraftConopsField) []DraftConopsField {
	if list == nil {
		return []DraftConopsField{}
	}
	return list
}

func normalizeConopsRemarks(list []DraftConopsRemark) []DraftConopsRemark {
	if list == nil {
		return []DraftConopsRemark{}
	}
	return list
}

func normalizeConopsChallenges(list []DraftConopsChallenge) []DraftConopsChallenge {
	if list == nil {
		return []DraftConopsChallenge{}
	}
	return list
}
