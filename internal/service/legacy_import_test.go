package service

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"pulse-missionmap/internal/domain"
	"pulse-missionmap/internal/storage"
)

// Dossiers data écrits par d'anciennes versions (voir testdata/legacy/README.md).
var legacyFixtures = []string{
	"c4bb410-sans-produit",
	"48b0e2b-premiers-produits",
	"a1c953e-exigences-dans-les-missions",
	"1b616aa-avant-refonte",
}

type legacyFolder struct {
	productsJSON string
	projects     []string
	productIDs   []string
	missionIDs   []string
}

// Ce que le navigateur envoie : products.json et chaque <mission>/project.json.
func readLegacyFolder(t *testing.T, name string) legacyFolder {
	t.Helper()
	dir := filepath.Join("testdata", "legacy", name)
	var f legacyFolder
	if b, err := os.ReadFile(filepath.Join(dir, "products.json")); err == nil {
		f.productsJSON = string(b)
		var products map[string]json.RawMessage
		if err := json.Unmarshal(b, &products); err != nil {
			t.Fatal(err)
		}
		for id := range products {
			f.productIDs = append(f.productIDs, id)
		}
		sort.Strings(f.productIDs)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		b, err := os.ReadFile(filepath.Join(dir, e.Name(), "project.json"))
		if !e.IsDir() || err != nil {
			continue
		}
		f.projects = append(f.projects, string(b))
		f.missionIDs = append(f.missionIDs, e.Name())
	}
	return f
}

type legacyEnv struct {
	dir      string
	repo     *storage.Repository
	products *storage.ProductStore
	profiles *storage.ActorProfileStore
	svc      *LegacyImportService
}

func newLegacyEnv(t *testing.T) legacyEnv {
	t.Helper()
	dir := t.TempDir()
	env := legacyEnv{dir: dir, repo: storage.NewRepository(dir), products: storage.NewProductStore(dir), profiles: storage.NewActorProfileStore(dir)}
	env.svc = NewLegacyImportService(env.repo, env.products, env.profiles)
	return env
}

func copyDir(t *testing.T, src, dst string) {
	t.Helper()
	err := filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		if info.IsDir() {
			return os.MkdirAll(filepath.Join(dst, rel), 0o755)
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(dst, rel), b, 0o644)
	})
	if err != nil {
		t.Fatal(err)
	}
}

// Le dossier d'une ancienne version, posé tel quel sous la nouvelle :
// tout se charge (garde-fou contre un futur changement de type d'un champ,
// qui ferait échouer tout products.json ou disparaître une mission).
func TestLegacyDataLoadsInPlace(t *testing.T) {
	for _, name := range legacyFixtures {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			copyDir(t, filepath.Join("testdata", "legacy", name), dir)
			if err := storage.MigrateSpecsToProducts(dir); err != nil {
				t.Fatal(err)
			}
			missions, err := storage.NewRepository(dir).LoadAll()
			if err != nil || len(missions) != 1 {
				t.Fatalf("missions : %v, %d", err, len(missions))
			}
			m := missions[0]
			if len(m.Activities) != 3 || len(m.Actors) != 3 || len(m.Interactions) != 1 || m.Target == nil || len(m.Target.Activities) != 2 {
				t.Fatalf("diagrammes incomplets : %+v", m)
			}
			if m.Actors[0].About != "Habitué du midi" || len(m.Actors[0].Goals) != 1 || len(m.Activities[0].PainPoints) != 1 || len(m.Activities[0].UserStories) != 1 {
				t.Fatalf("persona, irritants ou user story perdus : %+v", m.Activities[0])
			}
			products, err := storage.NewProductStore(dir).LoadAll()
			if err != nil {
				t.Fatalf("products.json illisible : %v", err)
			}
			for _, p := range products {
				if p.VisionStatement == "" || len(p.Kpis) != 1 || len(p.Pillars) != 2 || len(p.Specifications) != 1 || len(p.TestScenarios) != 1 {
					t.Fatalf("informations produit perdues : %+v", p)
				}
			}
		})
	}
}

func TestLegacyImportIntoNewProduct(t *testing.T) {
	for _, name := range legacyFixtures {
		t.Run(name, func(t *testing.T) {
			env := newLegacyEnv(t)
			f := readLegacyFolder(t, name)
			req := LegacyImportRequest{ProductsJSON: f.productsJSON, Projects: f.projects, MissionIDs: f.missionIDs, NewProductName: "Commande à table"}
			if len(f.productIDs) > 0 {
				req.SourceProductID = f.productIDs[0]
			}
			res, err := env.svc.Import(req)
			if err != nil {
				t.Fatal(err)
			}
			if res.Filled == nil || res.Dropped == nil || res.Added == nil {
				t.Fatal("listes nil : « null » en JSON")
			}
			if len(res.Imported) != 1 || len(res.Skipped) != 0 {
				t.Fatalf("missions : %+v / %+v", res.Imported, res.Skipped)
			}
			p, ok, _ := env.products.Get(res.Product.ID)
			if !ok {
				t.Fatal("produit non enregistré")
			}
			// Exigence et test : depuis la Cible de la mission (versions
			// anciennes) ou depuis le produit — une seule fois.
			if len(p.Specifications) != 1 || p.Specifications[0].Code != "SSS-001" || len(p.TestScenarios) != 1 {
				t.Fatalf("exigences : %+v, tests : %+v", p.Specifications, p.TestScenarios)
			}
			m, err := env.repo.Load(f.missionIDs[0])
			if err != nil {
				t.Fatal(err)
			}
			if m.ProductID == nil || *m.ProductID != p.ID || len(m.Activities) != 3 || len(m.Target.Activities) != 2 {
				t.Fatalf("mission mal rattachée : %+v", m)
			}
			profiles, _ := env.profiles.LoadAll()
			if profiles[storage.ProfileKey("Client")].About != "Habitué du midi" {
				t.Fatalf("persona non partagé : %+v", profiles)
			}
			if req.SourceProductID == "" {
				return
			}
			if p.VisionStatement != "Commander sans attendre, sans erreur." || len(p.Kpis) != 1 || len(p.Differentiators) != 1 || len(p.Pillars) != 2 {
				t.Fatalf("informations produit : %+v", p)
			}
			if name != "1b616aa-avant-refonte" {
				return
			}
			c := p.Conops
			if c.Problem == "" || c.Places == "" || len(c.Risks) != 1 || len(c.Decisions) != 1 || len(p.Versions) != 1 {
				t.Fatalf("CONOPS d'avant la refonte : %+v", c)
			}
			if len(c.Assumptions) != 0 || len(c.Hypotheses) != 1 || c.Hypotheses[0].Code != "HYP-001" || c.Hypotheses[0].Status != "to_check" {
				t.Fatalf("hypothèses : %+v / %+v", c.Assumptions, c.Hypotheses)
			}
			if len(c.Scenarios) != 1 || c.Scenarios[0].MissionID != f.missionIDs[0] {
				t.Fatalf("scénario : %+v", c.Scenarios)
			}
		})
	}
}

// Dans un produit qui a déjà son contenu : rien n'est écrasé, les
// homonymes ne sont pas dupliqués, les codes déjà pris passent au suivant.
func TestLegacyImportIntoExistingProductKeepsWhatIsThere(t *testing.T) {
	env := newLegacyEnv(t)
	f := readLegacyFolder(t, "1b616aa-avant-refonte")
	// Une phase de l'ancienne mission renvoie au KPI de l'ancien produit.
	var oldProducts map[string]domain.Product
	_ = json.Unmarshal([]byte(f.productsJSON), &oldProducts)
	oldKpi := oldProducts[f.productIDs[0]].Kpis[0].ID
	linked := strings.Replace(f.projects[0], `"kpiLinks": []`, `"kpiLinks": ["`+oldKpi+`"]`, 1)
	if linked == f.projects[0] {
		t.Fatal("fixture : aucun kpiLinks à relier")
	}
	f.projects[0] = linked

	existing := domain.Product{ID: "prod-existant", Name: "Commande à table", VisionStatement: "Vision déjà écrite."}
	existing.Kpis = []domain.ProductKpi{{ID: "k-nouveau", Name: "attente avant de commander", Unit: "min"}}
	existing.Conops.Hypotheses = []domain.ConopsHypothesis{{ID: "hyp_m1", Code: "HYP-001", Text: "Déjà là.", Status: "to_check"}}
	existing.Conops.Scenarios = []domain.ConopsScenario{{ID: "s-existant", Code: "SCN-001", Title: "Déjà là"}}
	existing.Normalize()
	if err := env.products.Save(existing); err != nil {
		t.Fatal(err)
	}

	res, err := env.svc.Import(LegacyImportRequest{ProductsJSON: f.productsJSON, Projects: f.projects, MissionIDs: f.missionIDs, SourceProductID: f.productIDs[0], TargetProductID: existing.ID})
	if err != nil {
		t.Fatal(err)
	}
	p := res.Product
	if p.VisionStatement != "Vision déjà écrite." {
		t.Fatalf("vision écrasée : %q", p.VisionStatement)
	}
	if len(p.Kpis) != 1 || p.Kpis[0].ID != "k-nouveau" {
		t.Fatalf("KPI homonyme dupliqué : %+v", p.Kpis)
	}
	if got := []string{p.Conops.Hypotheses[0].Code, p.Conops.Hypotheses[1].Code}; len(p.Conops.Hypotheses) != 2 || got[1] != "HYP-002" {
		t.Fatalf("hypothèses : %+v", p.Conops.Hypotheses)
	}
	if len(p.Conops.Scenarios) != 2 || p.Conops.Scenarios[1].Code != "SCN-002" || p.Conops.Scenarios[1].Title != "Commander seul depuis sa table" {
		t.Fatalf("scénarios : %+v", p.Conops.Scenarios)
	}
	if p.Conops.Problem == "" || !contains(res.Filled, "conops.problem") || contains(res.Filled, "visionStatement") {
		t.Fatalf("champs repris : %v", res.Filled)
	}
	m, _ := env.repo.Load(f.missionIDs[0])
	if links := m.Phases[0].KpiLinks; len(links) != 1 || links[0] != "k-nouveau" {
		t.Fatalf("lien KPI non reporté sur l'homonyme : %v", links)
	}
}

// Réimporter le même dossier : rien en double.
func TestLegacyImportTwiceAddsNothing(t *testing.T) {
	env := newLegacyEnv(t)
	f := readLegacyFolder(t, "a1c953e-exigences-dans-les-missions")
	req := LegacyImportRequest{ProductsJSON: f.productsJSON, Projects: f.projects, MissionIDs: f.missionIDs, SourceProductID: f.productIDs[0], NewProductName: "Commande à table"}
	first, err := env.svc.Import(req)
	if err != nil {
		t.Fatal(err)
	}
	req.NewProductName = ""
	req.TargetProductID = first.Product.ID
	second, err := env.svc.Import(req)
	if err != nil {
		t.Fatal(err)
	}
	if len(second.Imported) != 0 || len(second.Skipped) != 1 || !strings.Contains(second.Skipped[0].Reason, "déjà présente") {
		t.Fatalf("mission réimportée : %+v / %+v", second.Imported, second.Skipped)
	}
	for k, n := range second.Added {
		if n != 0 {
			t.Fatalf("%s ajouté deux fois (%d)", k, n)
		}
	}
	p := second.Product
	if len(p.Specifications) != 1 || len(p.TestScenarios) != 1 || len(p.Kpis) != 1 || len(p.Differentiators) != 1 {
		t.Fatalf("doublons : %+v", p)
	}
}

// Un test dont l'exigence a disparu de l'ancien dossier : écarté et
// signalé, au lieu de faire refuser tout le produit.
func TestLegacyImportDropsDanglingReferences(t *testing.T) {
	env := newLegacyEnv(t)
	products := `{"old":{"id":"old","name":"Ancien","differentiators":[],"pillars":[],"kpis":[],"specifications":[],"testScenarios":[{"id":"t9","code":"TC-009","title":"Orphelin","specificationId":"disparue","steps":[],"status":"draft"}]}}`
	res, err := env.svc.Import(LegacyImportRequest{ProductsJSON: products, SourceProductID: "old", NewProductName: "Ancien"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Product.TestScenarios) != 0 || len(res.Dropped) != 1 || !strings.Contains(res.Dropped[0], "TC-009") {
		t.Fatalf("référence orpheline : %+v / %v", res.Product.TestScenarios, res.Dropped)
	}
}

func TestLegacyImportNeedsATarget(t *testing.T) {
	env := newLegacyEnv(t)
	if _, err := env.svc.Import(LegacyImportRequest{}); err == nil {
		t.Fatal("ni produit existant ni nom de nouveau produit : refus attendu")
	}
	if _, err := env.svc.Import(LegacyImportRequest{TargetProductID: "inconnu"}); err == nil {
		t.Fatal("produit cible inconnu : refus attendu")
	}
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
