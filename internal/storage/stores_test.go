package storage

import (
	"os"
	"path/filepath"
	"testing"

	"pulse-missionmap/internal/domain"
)

// Passe « code mort et couverture » : produits, fiches persona, liste et
// suppression de missions et migration des spécifications n'avaient aucun
// test dans leur package (seulement via l'API ou l'E2E).

func TestProductStore_SaveGetListDelete(t *testing.T) {
	s := NewProductStore(t.TempDir())
	if all, err := s.LoadAll(); err != nil || len(all) != 0 {
		t.Fatalf("magasin vide : %v, %v", all, err)
	}
	if err := s.Save(domain.Product{ID: "p1", Name: "Centre 112"}); err != nil {
		t.Fatal(err)
	}
	got, ok, err := s.Get("p1")
	if err != nil || !ok || got.Name != "Centre 112" {
		t.Fatalf("Get = %+v, %v, %v", got, ok, err)
	}
	// Normalisé à l'enregistrement : jamais de liste nil.
	if got.Specifications == nil || got.Conops.Scenarios == nil {
		t.Fatalf("produit non normalisé : %+v", got)
	}
	if _, ok, _ := s.Get("inconnu"); ok {
		t.Fatal("un produit inconnu ne doit pas être trouvé")
	}
	if err := s.Delete("p1"); err != nil {
		t.Fatal(err)
	}
	if all, _ := s.LoadAll(); len(all) != 0 {
		t.Fatalf("après suppression : %v", all)
	}
}

func TestProductStore_CorruptFileIsAnError(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "products.json"), []byte("{pas du json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := NewProductStore(dir).LoadAll(); err == nil {
		t.Fatal("un fichier illisible doit être signalé")
	}
}

func TestActorProfileStore_UpsertByName(t *testing.T) {
	s := NewActorProfileStore(t.TempDir())
	if ProfileKey("  Chef de Salle ") != "chef de salle" {
		t.Fatalf("clé = %q", ProfileKey("  Chef de Salle "))
	}
	if err := s.Upsert(nil); err != nil {
		t.Fatal(err)
	}
	if err := s.Upsert(map[string]domain.ActorProfile{ProfileKey("Opérateur"): {About: "Décroche"}}); err != nil {
		t.Fatal(err)
	}
	if err := s.Upsert(map[string]domain.ActorProfile{ProfileKey("Chef de salle"): {About: "Arbitre"}}); err != nil {
		t.Fatal(err)
	}
	all, err := s.LoadAll()
	if err != nil || len(all) != 2 || all["opérateur"].About != "Décroche" {
		t.Fatalf("fiches = %+v, %v", all, err)
	}
}

func TestRepository_ListSortedAndDelete(t *testing.T) {
	r := NewRepository(t.TempDir())
	if list, err := r.List(); err != nil || len(list) != 0 {
		t.Fatalf("dépôt vide : %v, %v", list, err)
	}
	for _, p := range []*domain.Project{{ID: "b", Name: "Bar"}, {ID: "a", Name: "Accueil"}} {
		if err := r.Save(p); err != nil {
			t.Fatal(err)
		}
	}
	list, err := r.List()
	if err != nil || len(list) != 2 || list[0].Name != "Accueil" || list[1].Name != "Bar" {
		t.Fatalf("liste = %+v, %v", list, err)
	}
	if err := r.Delete("a"); err != nil {
		t.Fatal(err)
	}
	if all, _ := r.LoadAll(); len(all) != 1 || all[0].ID != "b" {
		t.Fatalf("après suppression : %+v", all)
	}
	if err := r.Delete("../evasion"); err == nil {
		t.Fatal("un identifiant invalide doit être refusé (pas de sortie du dossier de données)")
	}
}

// Les spécifications et tests autrefois rangés sur la Cible d'une mission
// passent sur son produit, une seule fois (marqueur).
func TestMigrateSpecsToProducts_MovesOnceThenMarks(t *testing.T) {
	dir := t.TempDir()
	if err := NewProductStore(dir).Save(domain.Product{ID: "p1", Name: "P"}); err != nil {
		t.Fatal(err)
	}
	legacy := `{"id":"m1","name":"M","productId":"p1","target":{"specifications":[{"id":"s1","code":"SSS-001","text":"Exigence"}],"testScenarios":[{"id":"t1","code":"TC-001","specificationId":"s1"}]}}`
	if err := os.MkdirAll(filepath.Join(dir, "m1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "m1", "project.json"), []byte(legacy), 0o644); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := MigrateSpecsToProducts(dir); err != nil {
			t.Fatal(err)
		}
	}
	p, _, _ := NewProductStore(dir).Get("p1")
	if len(p.Specifications) != 1 || len(p.TestScenarios) != 1 || p.Specifications[0].Code != "SSS-001" {
		t.Fatalf("produit après migration : %+v / %+v", p.Specifications, p.TestScenarios)
	}
	if _, err := os.Stat(filepath.Join(dir, specsMigrationMarker)); err != nil {
		t.Fatalf("marqueur de migration absent : %v", err)
	}
	// Dossier de données pas encore créé : rien à migrer.
	if err := MigrateSpecsToProducts(filepath.Join(dir, "absent")); err != nil {
		t.Fatal(err)
	}
}
