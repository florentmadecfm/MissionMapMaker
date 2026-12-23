package robot

import (
	"archive/zip"
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"pulse-missionmap/internal/domain"
)

func sampleProduct() domain.Product {
	return domain.Product{
		ID:       "prod1",
		Name:     "Restaurant connecté",
		Versions: []domain.ProductVersion{{ID: "ver_1", Name: "V1"}, {ID: "ver_2", Name: "V2 paiement"}},
		Conops: domain.ProductConops{Scenarios: []domain.ConopsScenario{
			{ID: "sc1", Code: "SCN-001", Title: "Commande en terrasse", SpecificationIDs: []string{"s1", "supprimée"}},
			{ID: "sc2", Code: "SCN-002", Title: "Paiement refusé", SpecificationIDs: []string{"s2"}},
			// Option écartée : jamais de tag scenario: (voir linkedScenarios).
			{ID: "sc3", Code: "SCN-003", Title: "Option écartée", SpecificationIDs: []string{"s1"}, Status: "discarded"},
		}},
		Specifications: []domain.Specification{
			{ID: "s1", Code: "SSS-001", Type: "StakeholderNeed", Text: "Le système doit permettre de commander depuis la table en moins de 30 secondes.", Rationale: "Réduit l'attente.", Status: "approved"},
			{ID: "s2", Code: "SSS-002", Type: "StakeholderNeed", Text: "Le système doit permettre de payer à table.", Status: "draft"},
			{ID: "s3", Code: "SSS-003", Type: "StakeholderNeed", Text: "Sans test.", Status: "draft"},
		},
		UserStories: []domain.GherkinUserStory{
			{
				ID: "u1", Code: "US-001", SpecificationID: "s1", Title: "Commander depuis la table",
				AsA: "client attablé", IWant: "commander depuis mon téléphone", SoThat: "être servi en moins de 10 minutes",
				Scenarios: []domain.GherkinScenario{
					{Title: "Parcours nominal", Given: []string{"une table identifiée", "un menu chargé"}, When: []string{"le client valide"}, Then: []string{"la commande part en cuisine", "un ticket est imprimé"}},
					{Title: "Réseau coupé", EdgeCase: true, Given: []string{"aucune connexion"}, When: []string{"le client valide"}, Then: []string{"un message explique comment réessayer"}},
				},
				AcceptanceCriteria: []string{"Service en moins de 10 minutes"},
				Status:             "draft",
			},
		},
		TestScenarios: []domain.TestScenario{
			{
				ID: "t1", Code: "TC-001", Title: "Vérifier la commande", SpecificationID: "s1", Preconditions: "Une table libre",
				Steps:              []domain.TestStep{{Action: "Scanner le QR code de la table", ExpectedResult: "Le menu s'affiche"}, {Action: "Valider   la\tcommande  de ${prix} €", ExpectedResult: "# tickets = 1"}},
				AcceptanceCriteria: []string{"Durée mesurée inférieure à 30 secondes"},
				Status:             "draft",
			},
			{ID: "t2", Code: "TC-002", Title: "Rejouer US-001", SpecificationID: "s1", UserStoryID: "u1", Steps: []domain.TestStep{{Action: "Scanner le QR code de la table", ExpectedResult: "Le menu s'affiche"}}, Status: "draft"},
			{ID: "t3", Code: "TC-003", Title: "Payer", SpecificationID: "s2", Steps: []domain.TestStep{{Action: "FOR"}}, Status: "approved"},
		},
	}
}

func traces() map[string][]TraceRow {
	return map[string][]TraceRow{"s1": {
		{MissionName: "Service en salle", ActivityName: "Commander", ActorName: "Client", VersionID: "ver_2"},
		{MissionName: "Service en salle", ActivityName: "Accueillir", ActorName: "Serveur", VersionID: domain.OutOfProductVersionID},
		{MissionName: "Terrasse", ActivityName: "Commander", ActorName: "Client", VersionID: "ver_1"},
	}}
}

func TestCellEscapesRobotSyntax(t *testing.T) {
	cases := map[string]string{
		"  plusieurs   espaces\tet\nlignes ": "plusieurs espaces et lignes",
		"montant ${prix} et @{liste}":        `montant \${prix} et \@{liste}`,
		`chemin C:\temp`:                     `chemin C:\\temp`,
		"# pas un commentaire":               `\# pas un commentaire`,
		"[Tags] pas un réglage":              `\[Tags] pas un réglage`,
		"... pas une continuation":           `\... pas une continuation`,
		"FOR":                                `\FOR`,
		"":                                   "",
	}
	for in, want := range cases {
		if got := Cell(in); got != want {
			t.Errorf("Cell(%q) = %q, attendu %q", in, got, want)
		}
	}
}

func TestSlug(t *testing.T) {
	if got := Slug("Restaurant connecté — V2 !"); got != "restaurant-connecte-v2" {
		t.Errorf("Slug = %q", got)
	}
	if got := Slug("???"); got != "produit" {
		t.Errorf("Slug vide = %q", got)
	}
}

func TestGenerateOneSuitePerSpecWithVVKeywordsAndFrenchBDD(t *testing.T) {
	e := Generate(sampleProduct(), Options{}, traces())

	var paths []string
	for _, f := range e.Suites {
		paths = append(paths, f.Path)
	}
	if strings.Join(paths, ",") != "SSS-001.robot,SSS-002.robot" {
		t.Fatalf("suites = %v", paths)
	}
	if strings.Join(e.EmptySpecs, ",") != "SSS-003" {
		t.Errorf("EmptySpecs = %v", e.EmptySpecs)
	}
	if e.ResourcePath != "resources/restaurant-connecte.resource" {
		t.Errorf("ResourcePath = %q", e.ResourcePath)
	}

	suite := e.Suites[0].Content
	for _, want := range []string{
		GeneratedMarker,
		"Language: French",
		"*** Settings ***",
		"Documentation    SSS-001 — Le système doit permettre de commander depuis la table en moins de 30 secondes.",
		"...    Justification : Réduit l'attente.",
		"...    Activité (Cible) : Commander — Client (mission Service en salle) — version : V2 paiement",
		"...    Activité (Cible) : Accueillir — Serveur (mission Service en salle) — version : Hors produit",
		"...    Activité (Cible) : Commander — Client (mission Terrasse) — version : V1",
		"Metadata    Statut    approuvé",
		"Resource    ${CURDIR}/resources/restaurant-connecte.resource",
		// Tags de version dans l'ordre de livraison (V1 avant V2), pas
		// « Hors produit ».
		// + un tag par scénario opérationnel du CONOPS lié (lien mort ignoré).
		"Test Tags    SSS-001    version:V1    version:V2 paiement    scenario:SCN-001\n",
		"...    Scénario opérationnel (CONOPS) : SCN-001 — Commande en terrasse",
		// V&V : action, résultat attendu, critère.
		"TC-001 Vérifier la commande\n    [Documentation]    Préconditions : Une table libre",
		"    [Tags]    vv    brouillon\n    Scanner le QR code de la table\n    Vérifier que le menu s'affiche\n",
		`    Valider la commande de \${prix} €`,
		`    Vérifier que \# tickets = 1`,
		"    Vérifier le critère : Durée mesurée inférieure à 30 secondes",
		"TC-002 Rejouer US-001\n    [Tags]    vv    brouillon    US-001",
		// BDD français, « Et » pour les pas suivants d'un même groupe.
		"US-001 Commander depuis la table — Parcours nominal",
		"[Documentation]    En tant que client attablé, je veux commander depuis mon téléphone afin d'être servi en moins de 10 minutes.",
		"    [Tags]    bdd    US-001    nominal    brouillon\n    Étant donné une table identifiée\n    Et un menu chargé\n    Lorsque le client valide\n    Alors la commande part en cuisine\n    Et un ticket est imprimé\n",
		"    [Tags]    bdd    US-001    cas-limite    brouillon",
	} {
		if !strings.Contains(suite, want) {
			t.Errorf("suite SSS-001 sans %q :\n%s", want, suite)
		}
	}
	if !strings.Contains(e.Suites[1].Content, `    \FOR`) {
		t.Errorf("mot réservé non échappé :\n%s", e.Suites[1].Content)
	}
	// Message du Skip : lisible, échappé une seule fois.
	if res := RenderResource(e.ProductName, e.Keywords); !strings.Contains(res, `    Skip    Mot-clé à implémenter : Valider la commande de \${prix} €`) {
		t.Errorf("message de Skip mal échappé :\n%s", res)
	}

	// Mots-clés dédoublonnés (même action dans TC-001 et TC-002, même pas
	// « le client valide » dans deux scénarios), documentés.
	count := map[string]int{}
	for _, k := range e.Keywords {
		count[normalize(k.Name)]++
	}
	for name, n := range count {
		if n > 1 {
			t.Errorf("mot-clé %q déclaré %d fois", name, n)
		}
	}
	var doc string
	for _, k := range e.Keywords {
		if k.Name == "Scanner le QR code de la table" {
			doc = k.Doc
		}
	}
	if doc != "Action — utilisé par TC-001, TC-002." {
		t.Errorf("doc = %q", doc)
	}
	if !strings.Contains(e.Init.Content, "Restaurant connecté") || !strings.HasPrefix(e.Init.Content, GeneratedMarker) {
		t.Errorf("__init__ :\n%s", e.Init.Content)
	}
}

func TestGenerateNamesUntitledAndDuplicateTests(t *testing.T) {
	p := sampleProduct()
	p.TestScenarios = []domain.TestScenario{
		{ID: "a", SpecificationID: "s2", Steps: []domain.TestStep{{Action: "Payer"}}},
		{ID: "b", SpecificationID: "s2", Steps: []domain.TestStep{{Action: "Payer"}}},
	}
	e := Generate(p, Options{SpecIDs: map[string]bool{"s2": true}}, nil)
	if !strings.Contains(e.Suites[0].Content, "\nTest sans titre\n") || !strings.Contains(e.Suites[0].Content, "\nTest sans titre (2)\n") {
		t.Errorf("noms de tests :\n%s", e.Suites[0].Content)
	}
}

func TestGenerateMissionScope(t *testing.T) {
	e := Generate(sampleProduct(), Options{SpecIDs: map[string]bool{"s2": true}, ScopeLabel: "mission Paiement"}, nil)
	if len(e.Suites) != 1 || e.Suites[0].Path != "SSS-002.robot" {
		t.Fatalf("suites = %+v", e.Suites)
	}
	if !strings.Contains(e.Init.Content, "Périmètre : mission Paiement") {
		t.Errorf("init :\n%s", e.Init.Content)
	}
}

func TestDefinedKeywordsAndCoverage(t *testing.T) {
	content := strings.Join([]string{
		"*** Settings ***",
		"Library    Browser",
		"",
		"*** Keywords ***",
		"Scanner le QR code de la table",
		"    New Page    ${URL}",
		"Le client commande ${n:\\d+} plats",
		"    Log    ${n}",
		"Étant donné une table identifiée",
		"    No Operation",
		"# commentaire",
		"Valider    [Arguments]    ${x}",
		"",
		"*** Comments ***",
		"Pas un mot-clé",
	}, "\n")
	names, last := DefinedKeywords(content)
	if strings.Join(names, "|") != "Scanner le QR code de la table|Le client commande ${n:\\d+} plats|Étant donné une table identifiée|Valider" {
		t.Errorf("names = %v", names)
	}
	if last != "comments" {
		t.Errorf("last = %q", last)
	}
	idx := newKeywordIndex()
	for _, n := range names {
		idx.define(n)
	}
	for name, want := range map[string]bool{
		"scanner le qr code de la TABLE": true,  // casse, comme RF
		"Scanner_le QR code de la table": true,  // espaces et tirets bas ignorés
		"Le client commande 3 plats":     true,  // arguments intégrés
		"Le client commande trois plats": false, // motif \d+
		"une table identifiée":           true,  // préfixe BDD dans la définition
		"Un menu chargé":                 false,
	} {
		if got := idx.covers(name); got != want {
			t.Errorf("covers(%q) = %v, attendu %v", name, got, want)
		}
	}
}

func TestMergeResourceNeverTouchesExistingKeywords(t *testing.T) {
	existing := "*** Keywords ***\nScanner le QR code de la table\n    Click    id=scan\n\n*** Comments ***\nnotes de l'équipe"
	idx := newKeywordIndex()
	names, _ := DefinedKeywords(existing)
	for _, n := range names {
		idx.define(n)
	}
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	merged, added := MergeResource(existing, []Keyword{
		{Name: "Scanner le QR code de la table", Doc: "Action — utilisé par TC-001."},
		{Name: "Vérifier que le menu s'affiche", Doc: "Résultat attendu — utilisé par TC-001."},
	}, idx, now)
	if !strings.HasPrefix(merged, existing+"\n") {
		t.Fatalf("contenu existant modifié :\n%s", merged)
	}
	if strings.Join(added, "|") != "Vérifier que le menu s'affiche" {
		t.Errorf("added = %v", added)
	}
	tail := strings.TrimPrefix(merged, existing+"\n")
	for _, want := range []string{
		"\n*** Keywords ***\n", // dernière section : commentaires → nouvel en-tête
		"# Ajouté par Pulse.MissionMap le 2026-12-02 : 1 mot-clé à implémenter.",
		"Vérifier que le menu s'affiche\n    [Documentation]    Résultat attendu — utilisé par TC-001.\n    [Tags]    à-implémenter\n    Skip    Mot-clé à implémenter : Vérifier que le menu s'affiche\n",
	} {
		if !strings.Contains(tail, want) {
			t.Errorf("ajout sans %q :\n%s", want, tail)
		}
	}
	again, added := MergeResource(merged, []Keyword{{Name: "Vérifier que le menu s'affiche"}}, idx, now)
	if again != merged || len(added) != 0 {
		t.Errorf("second passage non idempotent : %v", added)
	}
}

func sorted(list []string) string {
	out := append([]string{}, list...)
	sort.Strings(out)
	return strings.Join(out, ",")
}

func TestSyncWritesKeepsTeamWorkAndCleansUp(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "projet-robot", "tests", "pulse")
	if err := os.MkdirAll(filepath.Join(root, "projet-robot"), 0o755); err != nil {
		t.Fatal(err)
	}
	opts := SyncOptions{Roots: []string{root}, Now: time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)}
	p := sampleProduct()

	r, err := Sync(p, traces(), dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	real, _ := filepath.EvalSymlinks(dir)
	if r.Dir != real || !r.CreatedDir {
		t.Errorf("dir = %q (créé : %v)", r.Dir, r.CreatedDir)
	}
	if sorted(r.Created) != "SSS-001.robot,SSS-002.robot,__init__.robot" || len(r.Updated)+len(r.Deleted)+len(r.Skipped) != 0 {
		t.Errorf("premier envoi : %+v", r)
	}
	if r.KeywordsTotal == 0 || len(r.KeywordsAdded) != r.KeywordsTotal {
		t.Errorf("mots-clés : %d ajoutés sur %d", len(r.KeywordsAdded), r.KeywordsTotal)
	}
	resource := filepath.Join(dir, "resources", "restaurant-connecte.resource")
	if _, err := os.Stat(resource); err != nil {
		t.Fatal(err)
	}

	// L'équipe implémente un mot-clé, en supprime un autre (implémenté dans
	// une bibliothèque Python), ajoute sa propre suite, et une ressource
	// avec un mot-clé à argument intégré.
	b, _ := os.ReadFile(resource)
	implemented := strings.Replace(string(b), "Scanner le QR code de la table\n    [Documentation]    Action — utilisé par TC-001, TC-002.\n    [Tags]    à-implémenter\n    Skip    Mot-clé à implémenter : Scanner le QR code de la table\n",
		"Scanner le QR code de la table\n    Click    id=scan\n", 1)
	implemented = strings.Replace(implemented, "Vérifier que le menu s'affiche\n    [Documentation]    Résultat attendu — utilisé par TC-001, TC-002.\n    [Tags]    à-implémenter\n    Skip    Mot-clé à implémenter : Vérifier que le menu s'affiche\n", "", 1)
	if implemented == string(b) || !strings.Contains(implemented, "Click    id=scan") {
		t.Fatalf("préparation du test : ressource inattendue\n%s", b)
	}
	os.WriteFile(resource, []byte(implemented), 0o644)
	os.WriteFile(filepath.Join(dir, "equipe.robot"), []byte("*** Test Cases ***\nA\n    No Operation\n"), 0o644)
	os.WriteFile(filepath.Join(dir, "resources", "commun.resource"), []byte("*** Keywords ***\nLe client paie ${montant} euros\n    Log    ${montant}\n"), 0o644)

	// Le produit évolue : SSS-002 n'a plus de test (suite obsolète), un
	// nouveau test introduit deux mots-clés, dont un couvert par l'équipe.
	p.TestScenarios = append(p.TestScenarios[:2], domain.TestScenario{
		ID: "t4", Code: "TC-004", Title: "Pourboire", SpecificationID: "s1",
		Steps: []domain.TestStep{{Action: "Le client paie 12 euros", ExpectedResult: "Le pourboire est proposé"}}, Status: "draft",
	})
	r, err = Sync(p, traces(), dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	if sorted(r.Updated) != "SSS-001.robot" || sorted(r.Unchanged) != "__init__.robot" || sorted(r.Deleted) != "SSS-002.robot" {
		t.Errorf("second envoi : %+v", r)
	}
	if strings.Join(r.KeywordsAdded, "|") != "Vérifier que le pourboire est proposé" {
		t.Errorf("ajoutés = %v", r.KeywordsAdded)
	}
	after, _ := os.ReadFile(resource)
	if !strings.HasPrefix(string(after), implemented) {
		t.Errorf("implémentation de l'équipe modifiée :\n%s", after)
	}
	if strings.Count(string(after), "Vérifier que le menu s'affiche\n") != 0 {
		t.Errorf("mot-clé supprimé par l'équipe recréé :\n%s", after)
	}
	if _, err := os.Stat(filepath.Join(dir, "SSS-002.robot")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("suite obsolète non supprimée")
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "equipe.robot")); !strings.HasPrefix(string(b), "*** Test Cases ***") {
		t.Errorf("suite de l'équipe modifiée")
	}

	// Un .robot de l'équipe qui porte le nom d'une suite générée : ignoré.
	os.WriteFile(filepath.Join(dir, "SSS-001.robot"), []byte("*** Test Cases ***\nÀ moi\n    No Operation\n"), 0o644)
	r, err = Sync(p, traces(), dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Skipped) != 1 || r.Skipped[0].Path != "SSS-001.robot" {
		t.Errorf("skipped = %+v", r.Skipped)
	}

	// Produit renommé : la ressource existante reste celle qui est importée.
	p.Name = "Resto 2"
	r, err = Sync(p, traces(), dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	if r.Resource != "resources/restaurant-connecte.resource" {
		t.Errorf("ressource après renommage = %q", r.Resource)
	}

	// Un autre produit ne peut pas écrire dans ce dossier.
	other := sampleProduct()
	other.ID, other.Name = "prod2", "Autre"
	if _, err := Sync(other, nil, dir, opts); !errors.Is(err, ErrOtherProduct) || !strings.Contains(err.Error(), "Resto 2") {
		t.Errorf("autre produit : %v", err)
	}
}

func TestSyncRefusesUnsafeDirectories(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	opts := SyncOptions{Roots: []string{root}}
	p := sampleProduct()

	for name, dir := range map[string]string{
		"vide":     "  ",
		"relatif":  "tests/robot",
		"dehors":   outside,
		"remontée": filepath.Join(root, "..", filepath.Base(outside)),
	} {
		_, err := Sync(p, nil, dir, opts)
		if err == nil {
			t.Errorf("%s : accepté", name)
			continue
		}
		if !errors.Is(err, ErrNoDir) && !errors.Is(err, ErrInvalidDir) && !errors.Is(err, ErrDirNotAllowed) {
			t.Errorf("%s : erreur inattendue %v", name, err)
		}
	}

	// Lien symbolique sous la racine vers un dossier extérieur : résolu,
	// donc refusé.
	link := filepath.Join(root, "lien")
	if err := os.Symlink(outside, link); err == nil {
		if _, err := Sync(p, nil, filepath.Join(link, "tests"), opts); !errors.Is(err, ErrDirNotAllowed) {
			t.Errorf("lien symbolique sortant : %v", err)
		}
		entries, _ := os.ReadDir(outside)
		if len(entries) != 0 {
			t.Errorf("écrit hors de la racine : %v", entries)
		}
	}

	// Un fichier, pas un dossier.
	file := filepath.Join(root, "fichier")
	os.WriteFile(file, []byte("x"), 0o644)
	if _, err := Sync(p, nil, file, opts); !errors.Is(err, ErrInvalidDir) {
		t.Errorf("fichier : %v", err)
	}

	// Une suite générée remplacée par un lien symbolique : jamais suivie.
	dir := filepath.Join(root, "ok")
	if _, err := Sync(p, traces(), dir, opts); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(outside, "cible.robot")
	os.WriteFile(target, []byte(GeneratedMarker+"\n"), 0o644)
	os.Remove(filepath.Join(dir, "SSS-001.robot"))
	if err := os.Symlink(target, filepath.Join(dir, "SSS-001.robot")); err == nil {
		r, err := Sync(p, traces(), dir, opts)
		if err != nil {
			t.Fatal(err)
		}
		if b, _ := os.ReadFile(target); string(b) != GeneratedMarker+"\n" {
			t.Errorf("cible du lien modifiée")
		}
		if len(r.Skipped) != 1 {
			t.Errorf("skipped = %+v", r.Skipped)
		}
	}
}

func TestWriteZip(t *testing.T) {
	var buf bytes.Buffer
	e := Generate(sampleProduct(), Options{}, traces())
	if err := WriteZip(&buf, e, time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
	}
	want := "restaurant-connecte/.pulse-missionmap.json,restaurant-connecte/README.txt,restaurant-connecte/SSS-001.robot,restaurant-connecte/SSS-002.robot,restaurant-connecte/__init__.robot,restaurant-connecte/resources/restaurant-connecte.resource"
	if sorted(names) != want {
		t.Errorf("zip = %v", names)
	}
}

// TestGeneratedFilesRunWithRobotFramework exécute l'export avec Robot
// Framework quand il est installé (CI : pip install robotframework) :
// --dryrun valide la syntaxe et la résolution de TOUS les mots-clés
// (préfixes BDD français compris) ; l'exécution réelle doit donner des
// tests SKIP (mots-clés à implémenter), aucun FAIL.
func TestGeneratedFilesRunWithRobotFramework(t *testing.T) {
	bin := os.Getenv("MMM_ROBOT_BIN")
	if bin == "" {
		var err error
		if bin, err = exec.LookPath("robot"); err != nil {
			// En CI, Robot Framework est installé (ci.yml) : son absence
			// est une erreur, jamais un test silencieusement sauté.
			if os.Getenv("CI") != "" {
				t.Fatal("Robot Framework introuvable en CI (MMM_ROBOT_BIN ou robot dans le PATH)")
			}
			t.Skip("Robot Framework non installé (pip install robotframework)")
		}
	}
	root := t.TempDir()
	dir := filepath.Join(root, "pulse")
	p := sampleProduct()
	if _, err := Sync(p, traces(), dir, SyncOptions{Roots: []string{root}}); err != nil {
		t.Fatal(err)
	}
	// Une ressource d'équipe à argument intégré qui couvre un pas.
	p.TestScenarios = append(p.TestScenarios, domain.TestScenario{ID: "t9", Code: "TC-009", Title: "Payer", SpecificationID: "s2", Steps: []domain.TestStep{{Action: "Le client paie 12 euros"}}})
	os.WriteFile(filepath.Join(dir, "resources", "commun.resource"), []byte("*** Keywords ***\nLe client paie ${montant} euros\n    Log    ${montant}\n"), 0o644)
	resource := filepath.Join(dir, "resources", "restaurant-connecte.resource")
	b, _ := os.ReadFile(resource)
	os.WriteFile(resource, []byte(strings.Replace(string(b), "*** Keywords ***", "*** Settings ***\nResource    commun.resource\n\n*** Keywords ***", 1)), 0o644)
	if _, err := Sync(p, traces(), dir, SyncOptions{Roots: []string{root}}); err != nil {
		t.Fatal(err)
	}

	for _, args := range [][]string{{"--dryrun"}, {}} {
		cmd := exec.Command(bin, append(args, "--output", "NONE", "--report", "NONE", "--log", "NONE", "--console", "verbose", dir)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("robot %v : %v\n%s", args, err, out)
		}
		if strings.Contains(string(out), "[ ERROR ]") || strings.Contains(string(out), "[ WARN ]") {
			t.Errorf("robot %v : erreurs ou avertissements\n%s", args, out)
		}
		if len(args) == 0 && !strings.Contains(string(out), " 0 failed") {
			t.Errorf("exécution : des tests échouent au lieu d'être SKIP\n%s", out)
		}
	}
}
