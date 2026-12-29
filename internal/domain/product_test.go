package domain

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestProductValidate_AcceptsEmptyParent(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{{ID: "a", Name: "A"}}}
	if err := p.Validate(); err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
}

func TestProductValidate_AcceptsValidParent(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{
		{ID: "parent", Name: "Parent"},
		{ID: "child", Name: "Child", ParentID: "parent"},
	}}
	if err := p.Validate(); err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
}

func TestProductValidate_RejectsUnknownParent(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{{ID: "a", Name: "A", ParentID: "inconnu"}}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct, got %v", err)
	}
}

func TestProductValidate_RejectsSelfParent(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{{ID: "a", Name: "A", ParentID: "a"}}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (self-cycle), got %v", err)
	}
}

// Reproduit un cycle indirect (a -> b -> a), au-delà d'un simple
// auto-parentage — la vérification doit détecter le cycle depuis
// N'IMPORTE LEQUEL de ses membres, pas seulement depuis le nœud modifié en
// dernier.
func TestProductValidate_RejectsIndirectCycle(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{
		{ID: "a", Name: "A", ParentID: "b"},
		{ID: "b", Name: "B", ParentID: "a"},
	}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (indirect cycle), got %v", err)
	}
}

func TestProductValidate_AcceptsMultiLevelTree(t *testing.T) {
	p := &Product{Name: "Produit", Kpis: []ProductKpi{
		{ID: "root", Name: "Root"},
		{ID: "mid", Name: "Mid", ParentID: "root"},
		{ID: "leaf", Name: "Leaf", ParentID: "mid"},
	}}
	if err := p.Validate(); err != nil {
		t.Fatalf("expected no error for a valid 3-level tree, got %v", err)
	}
}

func TestProductValidate_RejectsEmptyName(t *testing.T) {
	p := &Product{Kpis: []ProductKpi{{ID: "a", Name: "A"}}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (empty name), got %v", err)
	}
}

func TestProductValidate_RejectsBlankName(t *testing.T) {
	p := &Product{Name: "   ", Kpis: []ProductKpi{{ID: "a", Name: "A"}}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (blank name), got %v", err)
	}
}

func productWithStory() *Product {
	return &Product{
		Name:           "Produit",
		Specifications: []Specification{{ID: "spec1", Code: "SSS-001"}},
		UserStories:    []GherkinUserStory{{ID: "us1", Code: "US-001", SpecificationID: "spec1"}},
		TestScenarios: []TestScenario{
			{ID: "t1", Code: "TC-001", SpecificationID: "spec1"},
			{ID: "t2", Code: "TC-002", SpecificationID: "spec1", UserStoryID: "us1"},
		},
	}
}

func TestProductValidate_AcceptsUserStoriesAndLinkedTests(t *testing.T) {
	if err := productWithStory().Validate(); err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
}

func TestProductValidate_RejectsUserStoryWithUnknownSpecification(t *testing.T) {
	p := productWithStory()
	p.UserStories[0].SpecificationID = "inconnue"
	p.TestScenarios = p.TestScenarios[:1]
	if err := p.Validate(); !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (user story -> unknown spec), got %v", err)
	}
}

func TestProductValidate_RejectsTestWithUnknownUserStory(t *testing.T) {
	p := productWithStory()
	p.TestScenarios[1].UserStoryID = "inconnue"
	if err := p.Validate(); !errors.Is(err, ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct (test -> unknown user story), got %v", err)
	}
}

// Données enregistrées avant l'introduction des User Stories Gherkin et
// des critères d'acceptation : aucune de ces listes n'existe en JSON, elles
// doivent ressortir vides (jamais nil, sérialisé en `null` côté frontend).
func TestProductNormalize_DefaultsUserStoriesAndCriteria(t *testing.T) {
	p := &Product{
		Name:           "Produit",
		Specifications: []Specification{{ID: "spec1"}},
		TestScenarios:  []TestScenario{{ID: "t1", SpecificationID: "spec1"}},
		UserStories: []GherkinUserStory{{
			ID: "us1", SpecificationID: "spec1",
			Scenarios: []GherkinScenario{{Title: "Nominal"}},
		}},
	}
	p.Normalize()
	if p.TestScenarios[0].AcceptanceCriteria == nil {
		t.Error("TestScenario.AcceptanceCriteria is nil, want empty slice")
	}
	us := p.UserStories[0]
	if us.AcceptanceCriteria == nil {
		t.Error("UserStory.AcceptanceCriteria is nil, want empty slice")
	}
	if sc := us.Scenarios[0]; sc.Given == nil || sc.When == nil || sc.Then == nil {
		t.Errorf("scenario steps must be empty slices, got %+v", sc)
	}

	empty := &Product{Name: "Vide"}
	empty.Normalize()
	if empty.UserStories == nil {
		t.Error("Product.UserStories is nil, want empty slice")
	}
}

// Versions du produit (vue CONOPS) : id obligatoire, unique, distinct de la
// valeur réservée « hors produit » ; nom libre (vide accepté pendant la
// saisie, la sauvegarde automatique ne doit pas échouer).
func TestProductValidate_Versions(t *testing.T) {
	ok := &Product{Name: "Produit", Versions: []ProductVersion{{ID: "ver_1", Name: "V1"}, {ID: "ver_2", Name: ""}}}
	if err := ok.Validate(); err != nil {
		t.Fatalf("versions valides refusées : %v", err)
	}
	for name, versions := range map[string][]ProductVersion{
		"id vide":      {{ID: "", Name: "V1"}},
		"id en double": {{ID: "ver_1", Name: "V1"}, {ID: "ver_1", Name: "V2"}},
		"id réservé":   {{ID: OutOfProductVersionID, Name: "Hors"}},
	} {
		p := &Product{Name: "Produit", Versions: versions}
		if err := p.Validate(); !errors.Is(err, ErrInvalidProduct) {
			t.Errorf("%s : erreur attendue, obtenu %v", name, err)
		}
	}
	empty := &Product{Name: "Produit"}
	empty.Normalize()
	if empty.Versions == nil {
		t.Error("Product.Versions is nil, want empty slice")
	}
}

// Lot 2 de la refonte CONOPS : hypothèses qualifiées et limitations
// enregistrées telles quelles ; une liste absente devient vide (le
// frontend suppose toujours un tableau).
func TestProductConops_HypothesesRoundTrip(t *testing.T) {
	raw := []byte(`{"name":"P","conops":{"limitations":"Pas de travaux","hypotheses":[{"id":"h1","code":"HYP-001","text":"Le Wi-Fi couvre la salle","risk":"Commandes perdues","verification":"Relevé","status":"fallen","scenarioId":"scn1"}]}}`)
	var p Product
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	p.Normalize()
	h := p.Conops.Hypotheses
	if len(h) != 1 || h[0].Status != "fallen" || h[0].ScenarioID != "scn1" || h[0].Verification != "Relevé" || p.Conops.Limitations != "Pas de travaux" {
		t.Fatalf("hypothèses mal relues : %+v / %q", h, p.Conops.Limitations)
	}
	var empty Product
	empty.Normalize()
	if empty.Conops.Hypotheses == nil {
		t.Fatal("Hypotheses doit être une liste vide, pas nil")
	}
}

// Lot D de l'audit (conformité IEEE 1362) : justification du changement,
// modes de fonctionnement, analyse du système proposé, glossaire et
// documents de référence enregistrés tels quels — sans ces champs, le
// serveur les perdait à la première sauvegarde.
func TestProductConops_NormSectionsRoundTrip(t *testing.T) {
	raw := []byte(`{"name":"P","conops":{"changeReasons":"Transferts multiples","changePriorities":"Localisation d'abord","changesNotRetained":"Visio",` +
		`"modes":[{"id":"m1","name":"Dégradé","description":"Sans localisation","scenarioIds":["scn3"]}],` +
		`"advantages":"Plus rapide","disadvantages":"Dépend du réseau","alternatives":"Un numéro par service",` +
		`"glossary":["AML : localisation mobile avancée"],"references":["Directive 2018/1972"],` +
		`"organizationalImpacts":"Un seul plateau","transitionImpacts":"Double numérotation pendant 3 mois","aiPending":["field:training"],` +
		`"conceptOverview":"Un seul plateau reçoit tous les appels",` +
		`"scenarios":[{"id":"s1","code":"SCN-001","steps":[],"specificationIds":[],"decisionPoint":{"who":"Chef de salle","what":"d'engager les moyens"}}]}}`)
	var p Product
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	out, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var back Product
	if err := json.Unmarshal(out, &back); err != nil {
		t.Fatal(err)
	}
	c := back.Conops
	if c.ChangeReasons != "Transferts multiples" || c.ChangePriorities == "" || c.ChangesNotRetained != "Visio" {
		t.Fatalf("justification perdue : %+v", c)
	}
	if len(c.Modes) != 1 || c.Modes[0].Name != "Dégradé" || len(c.Modes[0].ScenarioIDs) != 1 || c.Modes[0].ScenarioIDs[0] != "scn3" {
		t.Fatalf("modes perdus : %+v", c.Modes)
	}
	if c.Advantages != "Plus rapide" || c.Disadvantages != "Dépend du réseau" || c.Alternatives != "Un numéro par service" {
		t.Fatalf("analyse perdue : %+v", c)
	}
	if c.ConceptOverview != "Un seul plateau reçoit tous les appels" {
		t.Fatalf("vue d'ensemble du concept perdue : %q", c.ConceptOverview)
	}
	// Lot K4 : ce qui est décidé au point de décision.
	if len(c.Scenarios) != 1 || c.Scenarios[0].DecisionPoint == nil || c.Scenarios[0].DecisionPoint.What != "d'engager les moyens" {
		t.Fatalf("« ce qui est décidé » perdu : %+v", c.Scenarios)
	}
	if c.OrganizationalImpacts != "Un seul plateau" || c.TransitionImpacts != "Double numérotation pendant 3 mois" {
		t.Fatalf("impacts perdus : %+v", c)
	}
	if len(c.AIPending) != 1 || c.AIPending[0] != "field:training" {
		t.Fatalf("propositions IA perdues : %+v", c.AIPending)
	}
	if len(c.Glossary) != 1 || len(c.References) != 1 {
		t.Fatalf("annexes perdues : %+v / %+v", c.Glossary, c.References)
	}
}

// Lot E1 : commentaires et circuit de relecture enregistrés tels quels.
func TestProductConops_CommentsAndReviewRoundTrip(t *testing.T) {
	raw := []byte(`{"name":"P","conops":{"comments":[{"id":"c1","sectionId":"concept","author":"Alex","text":"Et la nuit ?","createdAt":"2026-12-24T10:00:00Z","resolved":true}],` +
		`"review":{"status":"in_review","submittedAt":"2026-12-24","reviewers":[{"role":"exploitant","name":"Chef de salle","decision":"approved","comment":"OK","at":"2026-12-24"}]}}}`)
	var p Product
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	out, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var back Product
	if err := json.Unmarshal(out, &back); err != nil {
		t.Fatal(err)
	}
	c := back.Conops
	if len(c.Comments) != 1 || c.Comments[0].SectionID != "concept" || !c.Comments[0].Resolved || c.Comments[0].Author != "Alex" {
		t.Fatalf("commentaires perdus : %+v", c.Comments)
	}
	if c.Review == nil || c.Review.Status != "in_review" || len(c.Review.Reviewers) != 1 || c.Review.Reviewers[0].Decision != "approved" {
		t.Fatalf("relecture perdue : %+v", c.Review)
	}
}

// Lot K5 : un risque d'avant (une ligne de texte) se relit, reçoit un id
// stable (le même à chaque lecture, tiré du texte) et le premier code
// libre ; un risque qualifié et l'échéance d'un KPI font l'aller-retour.
func TestProductConops_QualifiedRisksAndKpiHorizon(t *testing.T) {
	raw := []byte(`{"name":"P","kpis":[{"id":"k1","name":"Délai","target":"10 s","versionId":"v1","horizon":"6 mois après la mise en service"}],` +
		`"conops":{"risks":["Refus du personnel",{"id":"r9","code":"RSQ-001","text":"Panne réseau","effect":"Appels perdus","mitigation":"Lien de secours"},"Refus du personnel"]}}`)
	read := func() Product {
		var p Product
		if err := json.Unmarshal(raw, &p); err != nil {
			t.Fatal(err)
		}
		p.Normalize()
		return p
	}
	p := read()
	r := p.Conops.Risks
	if len(r) != 3 || r[0].Text != "Refus du personnel" || r[0].Code != "RSQ-002" || r[1].Code != "RSQ-001" || r[1].Mitigation != "Lien de secours" || r[2].Code != "RSQ-003" {
		t.Fatalf("risques mal relus : %+v", r)
	}
	if r[0].ID == "" || r[0].ID == r[2].ID || read().Conops.Risks[0].ID != r[0].ID {
		t.Fatalf("id des risques repris : instables ou en double : %+v", r)
	}
	out, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var back Product
	if err := json.Unmarshal(out, &back); err != nil {
		t.Fatal(err)
	}
	if back.Conops.Risks[1].Effect != "Appels perdus" || back.Kpis[0].VersionID != "v1" || back.Kpis[0].Horizon != "6 mois après la mise en service" {
		t.Fatalf("aller-retour perdu : %+v / %+v", back.Conops.Risks, back.Kpis)
	}
	var empty Product
	empty.Normalize()
	if empty.Conops.Risks == nil {
		t.Fatal("Risks doit être une liste vide, pas nil")
	}
}
