package domain

import (
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"strings"
	"time"
)

// Product représente le produit lui-même (vision, différenciateurs,
// piliers stratégiques, KPI) — distinct d'une mission (Project, un
// parcours/story map précis) : un même Produit peut justifier plusieurs
// missions dans le temps. Persisté séparément (storage.ProductStore, un
// seul fichier partagé, pas un par produit) et référencé par une mission
// via Project.ProductID — jamais fusionné/dupliqué dans un fichier
// projet, contrairement à la fiche persona partagée (ADR-056).
type Product struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`

	// VisionStatement est la formulation de la vision produit (ex. format
	// Product Vision Board : cible/besoin/catégorie/bénéfice clé), texte
	// libre — rédigée à la main ou affinée depuis un brouillon informel
	// par l'IA (voir GenerateService.GenerateVisionRefinement), toujours
	// relue/éditée avant enregistrement, comme le reste des ébauches
	// générées dans l'app.
	VisionStatement string `json:"visionStatement,omitempty"`
	// Differentiators liste ce qui distingue ce produit des alternatives
	// (texte libre par entrée, pas de structure imposée).
	Differentiators []string `json:"differentiators"`
	// Pillars liste les quelques axes stratégiques du produit (3-5
	// typiquement) — texte libre, pas d'entité séparée avec son propre
	// id : légers par nature, référencés PAR NOM depuis ProductKpi.Pillar
	// ci-dessous plutôt que par id (même philosophie que
	// DraftActivity.ActorName, llm/draft.go : une référence texte pour
	// une entité qui n'a pas besoin d'identité propre).
	Pillars []string     `json:"pillars"`
	Kpis    []ProductKpi `json:"kpis"`

	// Specifications/TestScenarios portent les exigences et tests V&V du
	// produit — déplacés ici depuis Project/ProjectVariant (où ils
	// vivaient par mission, avec une copie indépendante par variante
	// Actuel/Cible) : une exigence qualifie le PRODUIT dans son ensemble,
	// pas une mission précise, et doit pouvoir tracer des activités
	// réparties sur PLUSIEURS missions rattachées au même produit — ce
	// qu'un stockage par mission ne permettait pas. Seule la variante
	// CIBLE de chaque mission participe désormais à la traçabilité
	// (Activity.TraceLinks, inchangé) : un produit vise l'état futur du
	// processus, pas son état actuel. Pas de copie par variante ici :
	// une seule liste, partagée par toutes les missions du produit.
	Specifications []Specification `json:"specifications"`
	TestScenarios  []TestScenario  `json:"testScenarios"`
	// UserStories traduit chaque spécification en User Stories au format
	// Gherkin (récit + scénario nominal + cas limites + critères
	// d'acceptation, voir GherkinUserStory) — portées par le produit pour
	// la même raison que Specifications/TestScenarios ci-dessus. Un
	// TestScenario peut cibler l'une d'elles (TestScenario.UserStoryID).
	UserStories []GherkinUserStory `json:"userStories"`

	// PendingImpactReviewMissionIDs liste les missions récemment liées à ce
	// produit (ProductsScreen.handleLinkMission, frontend) dont l'impact sur
	// les spécifications/tests déjà existants n'a pas encore été évalué —
	// un bandeau dans l'onglet "Spécification et VV" (ProductSpecVVPanel.tsx)
	// invite alors à relancer la génération SSS/VV en tenant compte de CES
	// missions (voir GenerateSpecifications, existingSpecifications).
	// Vidé dès que l'analyse est lancée (ou explicitement ignorée) — jamais
	// revalidé après coup (un identifiant de mission supprimée/déliée y
	// reste jusqu'à la prochaine analyse ou liaison, sans conséquence :
	// seul le libellé affiché au frontend exploite cette liste, aucune
	// logique serveur n'en dépend). Référence des Project.id, jamais
	// contrôlée ici (même précédent que Activity.TraceLinks/KpiLinks :
	// structurellement inatteignable depuis ce package, voir project.go).
	PendingImpactReviewMissionIDs []string `json:"pendingImpactReviewMissionIds"`

	// PendingScopeReviewMissionIDs liste les id des missions récemment
	// DÉLIÉES de ce produit (ProductsScreen.handleUnlinkMission) —
	// symétrique de PendingImpactReviewMissionIDs ci-dessus, mais pour un
	// périmètre qui RÉTRÉCIT plutôt que s'étend. Des ID, pas des noms
	// (contrairement à la version initiale de ce champ) : le Project de la
	// mission n'est PAS supprimé par une déliaison (seul son productId est
	// retiré), reste donc consultable — le frontend s'en sert pour
	// recharger cette mission et calculer PRÉCISÉMENT quelles activités
	// (acteur + phase + nom, voir activityDelta.ts) qu'elle apportait ne
	// sont plus couvertes par aucune mission encore liée, affiché dans le
	// bandeau de ProductSpecVVPanel.tsx — jamais un nouvel appel LLM (rien
	// de nouveau à générer quand le périmètre rétrécit), une revue humaine
	// aidée d'un signalement déterministe. Vidé dès que la revue est
	// ouverte (ou explicitement ignorée) — ou jamais peuplé du tout si plus
	// aucune mission ne reste liée après ce retrait : voir
	// ProductsScreen.handleUnlinkMission, qui supprime alors directement
	// Specifications/TestScenarios (aucune mission restante pour justifier
	// une quelconque analyse).
	PendingScopeReviewMissionIDs []string `json:"pendingScopeReviewMissionIds"`

	// RobotFrameworkDir est le dossier du projet Robot Framework de ce
	// produit, sur la machine qui exécute le serveur : le connecteur
	// (internal/robot, POST /api/products/{id}/robot-sync) y écrit les
	// suites générées. Pas validé à l'enregistrement — un chemin qui
	// n'existe pas encore ou hors des racines autorisées est signalé au
	// moment de l'envoi, avec un message qui dit quoi faire, plutôt que de
	// bloquer la sauvegarde automatique de tout le produit.
	RobotFrameworkDir string `json:"robotFrameworkDir,omitempty"`

	// Versions du produit, dans l'ordre de livraison (V1, V2… ou des noms
	// choisis par l'utilisateur) : chaque activité Cible d'une mission
	// liée indique à partir de laquelle le produit la prend en charge
	// (Activity.ProductVersionID), ce qui donne la vue CONOPS « à
	// l'instant t » du diagramme. Des objets avec un id, pas une liste de
	// noms : renommer, réordonner ou enrichir une version (date, statut…)
	// ne casse aucune référence.
	Versions []ProductVersion `json:"versions"`

	// Conops : ce que le CONOPS (OpsCon, ISO/IEC/IEEE 29148) du produit ne
	// peut pas déduire des missions — le reste (situation actuelle,
	// acteurs, concept, impacts, mesures d'efficacité) est assemblé à
	// l'affichage depuis les mission maps liées (frontend, conops.ts).
	Conops ProductConops `json:"conops"`
}

// ProductConops : contexte saisi du CONOPS du produit (textes libres,
// listes, journal des décisions, validation par l'exploitant).
// ConopsSource : un document dont le CONOPS est tiré (brief, compte rendu
// d'entretien), tel qu'il a été lu.
type ConopsSource struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	Title   string `json:"title,omitempty"`
	Text    string `json:"text"`
	AddedAt string `json:"addedAt,omitempty"`
}

type ProductConops struct {
	Problem     string `json:"problem,omitempty"`
	Exclusions  string `json:"exclusions,omitempty"`
	Places      string `json:"places,omitempty"`
	Regulations string `json:"regulations,omitempty"`
	Safety      string `json:"safety,omitempty"`
	Deployment  string `json:"deployment,omitempty"`
	Training    string `json:"training,omitempty"`
	Maintenance string `json:"maintenance,omitempty"`
	Retirement  string `json:"retirement,omitempty"`
	// Lot F (IEEE 1362 §7) : impacts sur l'organisation (effectifs,
	// compétences, horaires, procédures) et pendant la transition (double
	// fonctionnement, reprise de données, formation).
	OrganizationalImpacts string `json:"organizationalImpacts,omitempty"`
	// Lot G1 : propositions de l'IA pas encore relues (« field:problem »,
	// « target:<mission> »…) — retirées dès que l'utilisateur les modifie
	// ou les valide ; « prêt à valider » exige une liste vide.
	AIPending []string `json:"aiPending,omitempty"`
	// Lot H4 : les briefs et comptes rendus d'entretien dont le CONOPS est
	// tiré, conservés comme sources ; et, pour chaque proposition tirée
	// d'un brief, le passage qui la fonde, recopié mot pour mot.
	Sources           []ConopsSource    `json:"sources,omitempty"`
	AIEvidence        map[string]string `json:"aiEvidence,omitempty"`
	TransitionImpacts string            `json:"transitionImpacts,omitempty"`
	// Assumptions : anciennes hypothèses en texte libre, reprises par le
	// frontend dans Hypotheses (conservé pour les données existantes).
	Assumptions []string `json:"assumptions"`
	// Hypotheses : hypothèses qualifiées (énoncé, risque si elle est
	// fausse, moyen de vérification, état, scénario de rechange) — « peu
	// d'hypothèses, chacune liée à un risque et à une variante ».
	Hypotheses []ConopsHypothesis `json:"hypotheses"`
	// Challenges : objections de la revue contradictoire (étape 4 —
	// Éprouver), chacune tranchée par l'équipe.
	Challenges []ConopsChallenge `json:"challenges"`
	// Limitations : ce que le CONOPS s'interdit (contraintes, cadre).
	Limitations string `json:"limitations,omitempty"`
	// Risks : risques du concept hors hypothèses (§8), qualifiés depuis le
	// lot K5 (conséquence, parade) — un risque d'avant, simple ligne de
	// texte, est relu par ConopsRisk.UnmarshalJSON.
	Risks     []ConopsRisk     `json:"risks"`
	Decisions []ConopsDecision `json:"decisions"`
	// Scenarios : scénarios opérationnels (§6) — récits courts, chacun
	// rattaché à une mission et dont les étapes pointent les activités de
	// sa Cible. Codes SCN-001… stables (repris en tag dans l'export Robot).
	Scenarios []ConopsScenario `json:"scenarios"`
	// Snapshots : le CONOPS figé à sa validation par l'exploitant, pour une
	// version du produit — le document vivant continue d'évoluer, la
	// version validée reste consultable et exportable telle quelle.
	Snapshots   []ConopsSnapshot `json:"snapshots"`
	ValidatedBy string           `json:"validatedBy,omitempty"`
	ValidatedAt string           `json:"validatedAt,omitempty"`

	// Lot D de l'audit (conformité IEEE 1362 / ISO/IEC/IEEE 29148).
	// Justification du changement (IEEE 1362 §4) : pourquoi changer,
	// priorités entre les changements, changements envisagés mais non
	// retenus — saisis à l'étape Cadrer, repris au §2 du document.
	ChangeReasons      string `json:"changeReasons,omitempty"`
	ChangePriorities   string `json:"changePriorities,omitempty"`
	ChangesNotRetained string `json:"changesNotRetained,omitempty"`
	// Modes de fonctionnement (normal, dégradé, maintenance…), chacun
	// illustré par des scénarios (liens tolérants) — §5.
	Modes []ConopsMode `json:"modes,omitempty"`
	// Lot I3 de l'audit qualité : vue d'ensemble du concept proposé (§5),
	// en quelques phrases — comment les missions se déroulent avec le
	// produit, qui fait quoi, ce qui change par rapport à aujourd'hui.
	ConceptOverview string `json:"conceptOverview,omitempty"`
	// Analyse du système proposé (IEEE 1362 §8) : avantages, inconvénients
	// et limites, alternatives au niveau du concept et compromis — §10.
	Advantages    string `json:"advantages,omitempty"`
	Disadvantages string `json:"disadvantages,omitempty"`
	Alternatives  string `json:"alternatives,omitempty"`
	// Annexes : termes propres au produit (« Terme : définition ») et
	// documents de référence.
	Glossary   []string `json:"glossary,omitempty"`
	References []string `json:"references,omitempty"`

	// Lot E1 (travail à plusieurs, sans comptes) : commentaires de
	// relecture par section du document, et circuit de relecture
	// (brouillon → en relecture → validé, un relecteur par rôle).
	Comments []ConopsComment `json:"comments,omitempty"`
	Review   *ConopsReview   `json:"review,omitempty"`
}

// ConopsComment : commentaire de relecture sur une section du document
// (SectionID : mission, current, …, glossary). Author : nom saisi par la
// personne (pas de comptes) ; Resolved : traité.
type ConopsComment struct {
	ID        string `json:"id"`
	SectionID string `json:"sectionId"`
	Author    string `json:"author,omitempty"`
	Text      string `json:"text,omitempty"`
	CreatedAt string `json:"createdAt,omitempty"`
	Resolved  bool   `json:"resolved,omitempty"`
}

// ConopsReview : circuit de relecture du CONOPS. Status : "draft",
// "in_review" ou "validated".
type ConopsReview struct {
	Status      string           `json:"status,omitempty"`
	SubmittedAt string           `json:"submittedAt,omitempty"`
	Reviewers   []ConopsReviewer `json:"reviewers"`
}

// ConopsReviewer : un relecteur par rôle (Role : "exploitant", "moa",
// "moe") et son avis (Decision : "pending", "approved", "changes").
type ConopsReviewer struct {
	Role     string `json:"role"`
	Name     string `json:"name,omitempty"`
	Decision string `json:"decision,omitempty"`
	Comment  string `json:"comment,omitempty"`
	At       string `json:"at,omitempty"`
}

// ConopsMode : un mode de fonctionnement du produit et les scénarios qui
// l'illustrent (ScenarioIDs : liens tolérants, comme ceux des scénarios).
type ConopsMode struct {
	ID          string   `json:"id"`
	Name        string   `json:"name,omitempty"`
	Description string   `json:"description,omitempty"`
	ScenarioIDs []string `json:"scenarioIds"`
}

// ConopsDecision : une entrée du journal des décisions (démarche CONOPS :
// « arbitrer et tracer les désaccords, les décisions et leurs raisons »).
type ConopsDecision struct {
	ID       string `json:"id"`
	Date     string `json:"date,omitempty"`
	Subject  string `json:"subject,omitempty"`
	Decision string `json:"decision,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

// ConopsHypothesis : Status vaut "to_check" (à vérifier), "verified" ou
// "fallen" (tombée : le CONOPS est à réviser) ; ScenarioID désigne le
// scénario de rechange (lien tolérant, comme ceux des scénarios).
type ConopsHypothesis struct {
	ID           string `json:"id"`
	Code         string `json:"code"`
	Text         string `json:"text,omitempty"`
	Risk         string `json:"risk,omitempty"`
	Verification string `json:"verification,omitempty"`
	Status       string `json:"status,omitempty"`
	ScenarioID   string `json:"scenarioId,omitempty"`
}

// ConopsRisk : risque du concept (§8). Lot K5 du 2e audit qualité : « un
// risque d'une ligne, sans conséquence ni parade, ne se gère pas » — Text
// dit ce qui peut arriver, Effect sa conséquence s'il survient, Mitigation
// la parade (prévention ou repli). Code RSQ-001… stable (cité en revue).
type ConopsRisk struct {
	ID         string `json:"id"`
	Code       string `json:"code"`
	Text       string `json:"text,omitempty"`
	Effect     string `json:"effect,omitempty"`
	Mitigation string `json:"mitigation,omitempty"`
}

// UnmarshalJSON relit aussi un risque enregistré avant le lot K5 : une
// simple chaîne, le texte du risque — sans quoi aucun produit d'avant ne
// se chargerait plus. Normalize lui donne ensuite son id et son code.
func (r *ConopsRisk) UnmarshalJSON(data []byte) error {
	var text string
	if err := json.Unmarshal(data, &text); err == nil {
		*r = ConopsRisk{Text: strings.TrimSpace(text)}
		return nil
	}
	type plain ConopsRisk
	var v plain
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	*r = ConopsRisk(v)
	return nil
}

// normalizeRisks donne un id et un code aux risques qui n'en ont pas (lus
// d'avant le lot K5). L'id dérive du texte : deux lectures avant
// enregistrement donnent le même, et un import d'ancien dossier reconnaît
// un risque déjà présent dans le produit cible (même texte, même id) au
// lieu de le dupliquer.
func normalizeRisks(risks []ConopsRisk) {
	ids := map[string]bool{}
	codes := map[string]bool{}
	for _, r := range risks {
		ids[r.ID] = r.ID != ""
		codes[r.Code] = r.Code != ""
	}
	next := 1
	for i := range risks {
		r := &risks[i]
		if r.ID == "" {
			h := fnv.New32a()
			_, _ = h.Write([]byte(strings.ToLower(strings.TrimSpace(r.Text))))
			base := fmt.Sprintf("risk_%08x", h.Sum32())
			id := base
			for n := 2; ids[id]; n++ {
				id = fmt.Sprintf("%s_%d", base, n)
			}
			r.ID = id
			ids[id] = true
		}
		if r.Code == "" {
			for codes[fmt.Sprintf("RSQ-%03d", next)] {
				next++
			}
			r.Code = fmt.Sprintf("RSQ-%03d", next)
			codes[r.Code] = true
		}
	}
}

// ConopsChallenge : objection de la revue contradictoire. Category :
// failure | gap | assumption | decision | sync. Status : "open" (à
// trancher), "retained" (prise en compte), "risk" (acceptée comme
// risque), "discarded" (écartée) — Reason dit pourquoi. Target : code
// SCN-xxx ou HYP-xxx visé (texte libre, lien tolérant).
type ConopsChallenge struct {
	ID         string `json:"id"`
	Code       string `json:"code"`
	Title      string `json:"title,omitempty"`
	Text       string `json:"text,omitempty"`
	Target     string `json:"target,omitempty"`
	Category   string `json:"category,omitempty"`
	Suggestion string `json:"suggestion,omitempty"`
	Status     string `json:"status,omitempty"`
	Reason     string `json:"reason,omitempty"`
}

// ConopsSnapshot : Document (le ConopsDocument assemblé, sections
// résolues) et Context (le contexte saisi à ce moment, sans les versions
// figées) sont opaques pour le serveur — stockés et rendus tels quels,
// pour que la version validée ne dépende plus des missions qui changent.
type ConopsSnapshot struct {
	ID          string          `json:"id"`
	VersionID   string          `json:"versionId,omitempty"`
	VersionName string          `json:"versionName,omitempty"`
	ValidatedBy string          `json:"validatedBy,omitempty"`
	ValidatedAt string          `json:"validatedAt,omitempty"`
	FrozenAt    string          `json:"frozenAt"`
	Document    json.RawMessage `json:"document,omitempty"`
	Context     json.RawMessage `json:"context,omitempty"`
}

// ConopsScenario est un scénario opérationnel du CONOPS. Les liens
// (MissionID, ActivityID des étapes, SpecificationIDs) sont tolérants :
// une mission déliée, une activité ou une SSS supprimée laissent un lien
// mort que l'affichage ignore, plutôt que de faire échouer la sauvegarde
// automatique (contrairement aux références SSS ↔ US ↔ tests, validées).
type ConopsScenario struct {
	ID    string `json:"id"`
	Code  string `json:"code"`
	Title string `json:"title,omitempty"`
	// Kind : famille du scénario — nominal | load (charge) | exception |
	// failure (panne) | maintenance. Les anciennes valeurs degraded et
	// exceptional sont relues en exception par le frontend.
	Kind      string `json:"kind,omitempty"`
	MissionID string `json:"missionId,omitempty"`
	// Rationale : pourquoi ce scénario mérite d'être joué (fréquent,
	// critique, risque, hypothèse mise à l'épreuve).
	Rationale string               `json:"rationale,omitempty"`
	Trigger   string               `json:"trigger,omitempty"`
	Steps     []ConopsScenarioStep `json:"steps"`
	// DecisionPoint : le moment clé — qui décide, quand, sur quelle
	// information.
	DecisionPoint    *ConopsDecisionPoint `json:"decisionPoint,omitempty"`
	Outcome          string               `json:"outcome,omitempty"`
	SuccessCriterion string               `json:"successCriterion,omitempty"`
	// Needs : besoins révélés par le scénario (ce dont les acteurs ont
	// besoin pour réussir) ; SpecificationID = la SSS qui en est née.
	Needs            []ConopsNeed `json:"needs,omitempty"`
	SpecificationIDs []string     `json:"specificationIds"`
	// Status : vide ou "retained" (retenu), "discarded" (option écartée,
	// gardée avec sa raison — DiscardReason — pour la traçabilité).
	Status        string `json:"status,omitempty"`
	DiscardReason string `json:"discardReason,omitempty"`
}

type ConopsDecisionPoint struct {
	Who string `json:"who,omitempty"`
	// What : ce qui est tranché (lot K4 du 2e audit qualité — « le chef de
	// salle décide, au 5e appel… » ne disait pas quoi).
	What        string `json:"what,omitempty"`
	When        string `json:"when,omitempty"`
	Information string `json:"information,omitempty"`
}

type ConopsNeed struct {
	ID              string `json:"id"`
	Text            string `json:"text,omitempty"`
	SpecificationID string `json:"specificationId,omitempty"`
}

// ConopsScenarioStep : une étape du récit. Decision vide = déduite du type
// de l'acteur (système → le système décide, sinon l'humain).
type ConopsScenarioStep struct {
	ID         string `json:"id"`
	ActivityID string `json:"activityId,omitempty"`
	Actor      string `json:"actor,omitempty"`
	Action     string `json:"action,omitempty"`
	Decision   string `json:"decision,omitempty"` // human | system | shared
}

// ProductVersion est une version (incrément) du produit.
type ProductVersion struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ProductKpi est un indicateur cible du produit — rattaché ou non à un
// pilier stratégique (Pillar, référence texte vers Product.Pillars).
// Baseline/Target restent du texte libre plutôt qu'un type numérique
// imposé (même philosophie que Phase.Duration, ADR-065) : un KPI peut
// être qualitatif ou porter une unité/échelle qui ne se prête pas à un
// simple nombre.
type ProductKpi struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Definition string `json:"definition,omitempty"`
	Unit       string `json:"unit,omitempty"`
	Baseline   string `json:"baseline,omitempty"`
	Target     string `json:"target,omitempty"`
	Pillar     string `json:"pillar,omitempty"`
	// ParentID référence un autre ProductKpi.ID du MÊME produit (Phase 3 du
	// plan Produit/Vision/KPI) — vide (la valeur par défaut, y compris pour
	// les KPI enregistrés avant l'introduction de ce champ) signifie un KPI
	// de premier niveau. L'arbre n'est jamais stocké imbriqué, seulement
	// dérivé à l'affichage par regroupement (voir kpiTree.ts côté
	// frontend) — Kpis reste une liste plate patchable par id, comme en
	// Phase 1. Validé par Product.Validate() ci-dessous (existence +
	// absence de cycle).
	ParentID string `json:"parentId,omitempty"`
	// Lot K5 du 2e audit qualité : « 25 → 10 s », mais pour quand et avec
	// quelle version ? VersionID référence Product.Versions (lien tolérant,
	// comme Activity.ProductVersionID) ; Horizon dit quand la cible doit
	// être atteinte (« 6 mois après la mise en service »), en texte libre.
	VersionID string `json:"versionId,omitempty"`
	Horizon   string `json:"horizon,omitempty"`
}

// Normalize garantit qu'aucune liste n'est nil après chargement depuis le
// disque ou une requête PUT incomplète — même raison que
// Project.Normalize (normalize.go) : encoding/json sérialise un slice nil
// en `null`, jamais `[]`, ce qui ferait planter le frontend.
func (p *Product) Normalize() {
	if p.Differentiators == nil {
		p.Differentiators = []string{}
	}
	if p.Pillars == nil {
		p.Pillars = []string{}
	}
	if p.Kpis == nil {
		p.Kpis = []ProductKpi{}
	}
	if p.Specifications == nil {
		p.Specifications = []Specification{}
	}
	if p.TestScenarios == nil {
		p.TestScenarios = []TestScenario{}
	}
	if p.PendingImpactReviewMissionIDs == nil {
		p.PendingImpactReviewMissionIDs = []string{}
	}
	if p.PendingScopeReviewMissionIDs == nil {
		p.PendingScopeReviewMissionIDs = []string{}
	}
	if p.UserStories == nil {
		p.UserStories = []GherkinUserStory{}
	}
	if p.Versions == nil {
		p.Versions = []ProductVersion{}
	}
	if p.Conops.Assumptions == nil {
		p.Conops.Assumptions = []string{}
	}
	if p.Conops.Risks == nil {
		p.Conops.Risks = []ConopsRisk{}
	}
	normalizeRisks(p.Conops.Risks)
	if p.Conops.Decisions == nil {
		p.Conops.Decisions = []ConopsDecision{}
	}
	if p.Conops.Scenarios == nil {
		p.Conops.Scenarios = []ConopsScenario{}
	}
	if p.Conops.Snapshots == nil {
		p.Conops.Snapshots = []ConopsSnapshot{}
	}
	if p.Conops.Hypotheses == nil {
		p.Conops.Hypotheses = []ConopsHypothesis{}
	}
	if p.Conops.Challenges == nil {
		p.Conops.Challenges = []ConopsChallenge{}
	}
	for i := range p.Conops.Scenarios {
		sc := &p.Conops.Scenarios[i]
		if sc.Steps == nil {
			sc.Steps = []ConopsScenarioStep{}
		}
		if sc.SpecificationIDs == nil {
			sc.SpecificationIDs = []string{}
		}
	}
	for i := range p.TestScenarios {
		if p.TestScenarios[i].Steps == nil {
			p.TestScenarios[i].Steps = []TestStep{}
		}
		if p.TestScenarios[i].AcceptanceCriteria == nil {
			p.TestScenarios[i].AcceptanceCriteria = []string{}
		}
	}
	for i := range p.UserStories {
		us := &p.UserStories[i]
		if us.Scenarios == nil {
			us.Scenarios = []GherkinScenario{}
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
}

var ErrInvalidProduct = errors.New("invalid product")

// Validate vérifie l'intégrité référentielle de ProductKpi.ParentID (Phase
// 3 du plan Produit/Vision/KPI) : un parent doit exister parmi les KPI du
// MÊME produit, et la chaîne de parenté ne doit jamais revenir sur le
// nœud de départ (cycle). Mirroring Project.Validate (validate.go) —
// même précédent que Specification.ParentID (référence intra-liste de
// même forme), qui valide déjà l'existence mais pas l'absence de cycle :
// un angle mort déjà présent en production sur les spécifications,
// corrigé ici plutôt que reproduit à l'identique. Le sélecteur "Sous-KPI
// de" (frontend, excludeSelfAndDescendants) empêche déjà ce cas en usage
// normal ; cette vérification serveur reste la ligne de défense qui ne
// dépend pas de l'UI (ex. appel direct à l'API).
func (p *Product) Validate() error {
	if strings.TrimSpace(p.Name) == "" {
		return fmt.Errorf("%w: name is required", ErrInvalidProduct)
	}

	// Intégrité référentielle des spécifications/tests — même contrôle que
	// l'ancien validateCollections (project.go/validate.go) avant leur
	// déplacement ici : un parent de spécification doit exister parmi les
	// spécifications du MÊME produit, un scénario de test doit référencer
	// une spécification existante. Contrairement à ProductKpi.ParentID
	// ci-dessous, pas de détection de cycle sur Specification.ParentID :
	// angle mort déjà présent avant ce déplacement (non corrigé ici, hors
	// périmètre de ce changement).
	specIDs := make(map[string]bool, len(p.Specifications))
	for _, s := range p.Specifications {
		specIDs[s.ID] = true
	}
	for _, s := range p.Specifications {
		if s.ParentID != "" && !specIDs[s.ParentID] {
			return fmt.Errorf("%w: specification %q references unknown parent %q", ErrInvalidProduct, s.ID, s.ParentID)
		}
	}
	// Une User Story Gherkin dérive toujours d'une spécification existante ;
	// un test qui cible une User Story (UserStoryID, optionnel) doit
	// référencer une User Story existante du MÊME produit. La cohérence
	// "la US du test appartient à la spécification du test" n'est pas
	// imposée ici : l'UI la maintient (TestScenariosPanel.tsx retire le
	// lien quand la spécification change), sans faire échouer une
	// sauvegarde automatique pour un état transitoire.
	storyIDs := make(map[string]bool, len(p.UserStories))
	for _, us := range p.UserStories {
		if !specIDs[us.SpecificationID] {
			return fmt.Errorf("%w: user story %q references unknown specification %q", ErrInvalidProduct, us.ID, us.SpecificationID)
		}
		storyIDs[us.ID] = true
	}
	for _, ts := range p.TestScenarios {
		if !specIDs[ts.SpecificationID] {
			return fmt.Errorf("%w: test scenario %q references unknown specification %q", ErrInvalidProduct, ts.ID, ts.SpecificationID)
		}
		if ts.UserStoryID != "" && !storyIDs[ts.UserStoryID] {
			return fmt.Errorf("%w: test scenario %q references unknown user story %q", ErrInvalidProduct, ts.ID, ts.UserStoryID)
		}
	}

	// Versions : id présent, unique, distinct de la valeur réservée « hors
	// produit » — les activités des missions y renvoient par id. Le nom
	// n'est pas contrôlé : un nom vide en cours de saisie ne doit pas
	// bloquer la sauvegarde automatique (affiché « (sans nom) »).
	versionIDs := make(map[string]bool, len(p.Versions))
	for _, v := range p.Versions {
		if v.ID == "" || v.ID == OutOfProductVersionID || versionIDs[v.ID] {
			return fmt.Errorf("%w: invalid or duplicate version id %q", ErrInvalidProduct, v.ID)
		}
		versionIDs[v.ID] = true
	}

	kpiIDs := make(map[string]bool, len(p.Kpis))
	for _, k := range p.Kpis {
		kpiIDs[k.ID] = true
	}

	for _, k := range p.Kpis {
		if k.ParentID == "" {
			continue
		}
		if !kpiIDs[k.ParentID] {
			return fmt.Errorf("%w: kpi %q references unknown parent %q", ErrInvalidProduct, k.ID, k.ParentID)
		}
		if err := checkKpiCycle(p.Kpis, k.ID); err != nil {
			return err
		}
	}

	return nil
}

// checkKpiCycle remonte la chaîne de parenté de startID (via ParentID) et
// échoue si elle revient sur startID lui-même — une boucle for bornée par
// len(kpis) plutôt qu'un ensemble de nœuds visités suffit : toute chaîne
// plus longue que le nombre de KPI existants contient nécessairement déjà
// un cycle.
func checkKpiCycle(kpis []ProductKpi, startID string) error {
	byID := make(map[string]ProductKpi, len(kpis))
	for _, k := range kpis {
		byID[k.ID] = k
	}

	current := startID
	for range kpis {
		k, ok := byID[current]
		if !ok || k.ParentID == "" {
			return nil
		}
		if k.ParentID == startID {
			return fmt.Errorf("%w: kpi %q parentage forms a cycle", ErrInvalidProduct, startID)
		}
		current = k.ParentID
	}
	return fmt.Errorf("%w: kpi %q parentage forms a cycle", ErrInvalidProduct, startID)
}
