package api_test

import (
	"io"
	"net/http"
	"sort"
	"strings"
	"testing"
)

// Passe « code mort et couverture » : routes de génération, prompts,
// listes, suppressions et versions n'étaient vérifiées que par l'E2E.

// Une demande invalide répond 400 avec le message ; une demande valide,
// sans fournisseur configuré, 503 — jamais 502 (qui laissait croire à une
// panne du fournisseur, constaté au lot F3).
func TestGenerationRoutes_InvalidIs400_NotConfiguredIs503(t *testing.T) {
	base := newTestServer(t)
	type body = map[string]any
	cases := []struct {
		path        string
		invalid     body
		wantMessage string
		valid       body
	}{
		{"/api/generate", body{"text": " "}, "vide", body{"text": "Le client commande, le serveur sert."}},
		{"/api/generate-specifications", body{"activities": []any{}}, "aucune activité", nil},
		{"/api/generate-test-scenarios", body{"specifications": []any{}}, "aucune spécification", nil},
		{"/api/generate-user-stories", body{"specifications": []any{}}, "aucune spécification", nil},
		{"/api/generate-painpoint-solutions", body{}, "point de friction", nil},
		{"/api/generate-vision", body{}, "vision", nil},
		// Lot H3 : le cadrage du CONOPS suffit à proposer ses mesures d'efficacité.
		{"/api/generate-kpi-suggestions", body{"conops": body{"missions": []string{}}}, "vision", body{"productName": "P", "conops": body{"problem": "Le client attend 12 minutes."}}},
		{"/api/generate-conops-scenarios", body{"productName": "P", "missions": []any{}}, "aucune activité Cible", nil},
		{"/api/review-conops", body{"productName": "P"}, "aucun scénario", body{"productName": "P", "scenarios": []body{{"code": "SCN-001", "title": "Nominal", "kind": "nominal", "steps": []string{}}}}},
		{"/api/proofread-conops", body{"productName": "P", "sections": []body{{"id": "mission", "text": " "}}}, "document vide", body{"productName": "P", "sections": []body{{"id": "mission", "text": "Le produit sert."}}}},
		{"/api/draft-conops-fields", body{"productName": "P"}, "aucun champ", body{"productName": "P", "fields": []body{{"key": "training", "label": "Formation"}}}},
		{"/api/propose-target", body{"productName": "P", "mission": body{"name": "M"}}, "mission sans activité", body{"productName": "P", "mission": body{"name": "M", "activities": []body{{"ref": "a", "name": "Décrocher", "actor": "Opérateur", "phase": "Décroché"}}}}},
		{"/api/read-brief", body{"brief": " "}, "brief vide", body{"productName": "P", "brief": "Compte rendu d'entretien."}},
	}
	for _, c := range cases {
		res := doJSON(t, http.MethodPost, base+c.path, c.invalid)
		msg, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != http.StatusBadRequest || !strings.Contains(string(msg), c.wantMessage) {
			t.Errorf("%s (invalide) : statut %d, corps %s — attendu 400 contenant %q", c.path, res.StatusCode, msg, c.wantMessage)
		}
		if c.valid == nil {
			continue
		}
		res = doJSON(t, http.MethodPost, base+c.path, c.valid)
		res.Body.Close()
		if res.StatusCode != http.StatusServiceUnavailable {
			t.Errorf("%s (valide, sans fournisseur) : statut %d, attendu 503", c.path, res.StatusCode)
		}
	}
	// Corps illisible : 400.
	req, _ := http.NewRequest(http.MethodPost, base+"/api/read-brief", strings.NewReader("{pas du json"))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusBadRequest {
		t.Fatalf("JSON illisible : statut %d, attendu 400", res.StatusCode)
	}
}

// Chaque paire de prompts est servie (texte, personnalisé ou non, défaut)
// et se personnalise — un oubli de câblage (constaté au lot G3) échoue ici.
func TestPrompts_EveryPairServedAndCustomizable(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	base := newTestServer(t)
	pairs := []string{"process", "specification", "testScenario", "painPointSolutions", "imageGeneration", "visionRefinement", "kpiSuggestions", "userStory", "conopsScenarios", "conopsReview", "conopsProofread", "conopsDraft", "conopsTarget", "conopsBrief"}
	var keys []string
	for _, p := range pairs {
		keys = append(keys, p, p+"Context")
	}

	get := func() map[string]any {
		res := doJSON(t, http.MethodGet, base+"/api/settings/prompts", nil)
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET prompts : statut %d", res.StatusCode)
		}
		var body map[string]any
		decode(t, res, &body)
		return body
	}
	body := get()
	customized := body["customized"].(map[string]any)
	defaults := body["defaults"].(map[string]any)
	if len(customized) != len(keys) || len(defaults) != len(keys) {
		got := make([]string, 0, len(defaults))
		for k := range defaults {
			got = append(got, k)
		}
		sort.Strings(got)
		t.Fatalf("%d clés personnalisables, %d textes par défaut, attendu %d : %v", len(customized), len(defaults), len(keys), got)
	}
	put := map[string]string{}
	for _, k := range keys {
		value, _ := body[k].(string)
		if strings.TrimSpace(value) == "" || value != defaults[k] || customized[k] != false {
			t.Fatalf("%s : texte %q, défaut %q, personnalisé %v", k, value, defaults[k], customized[k])
		}
		put[k] = value
	}

	put["conopsBrief"] = "MA MÉTHODE DE LECTURE"
	res := doJSON(t, http.MethodPut, base+"/api/settings/prompts", put)
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("PUT prompts : statut %d", res.StatusCode)
	}
	after := get()
	if after["conopsBrief"] != "MA MÉTHODE DE LECTURE" || after["customized"].(map[string]any)["conopsBrief"] != true || after["customized"].(map[string]any)["conopsTarget"] != false {
		t.Fatalf("après personnalisation : %v / %v", after["conopsBrief"], after["customized"])
	}
}

func TestListAndDelete_ProjectsAndProducts(t *testing.T) {
	base := newTestServer(t)
	create := func(path, name string) string {
		res := doJSON(t, http.MethodPost, base+path, map[string]string{"name": name})
		defer res.Body.Close()
		var created struct {
			ID string `json:"id"`
		}
		decode(t, res, &created)
		return created.ID
	}
	names := func(path string) []string {
		res := doJSON(t, http.MethodGet, base+path, nil)
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET %s : statut %d", path, res.StatusCode)
		}
		var list []struct {
			Name string `json:"name"`
		}
		decode(t, res, &list)
		out := []string{}
		for _, x := range list {
			out = append(out, x.Name)
		}
		sort.Strings(out)
		return out
	}
	a := create("/api/projects", "Accueil")
	create("/api/projects", "Bar")
	if got := names("/api/projects"); strings.Join(got, ",") != "Accueil,Bar" {
		t.Fatalf("missions = %v", got)
	}
	res := doJSON(t, http.MethodDelete, base+"/api/projects/"+a, nil)
	res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("suppression de mission : statut %d", res.StatusCode)
	}
	if got := names("/api/projects"); strings.Join(got, ",") != "Bar" {
		t.Fatalf("missions après suppression = %v", got)
	}

	p := create("/api/products", "Centre 112")
	if got := names("/api/products"); strings.Join(got, ",") != "Centre 112" {
		t.Fatalf("produits = %v", got)
	}
	res = doJSON(t, http.MethodDelete, base+"/api/products/"+p, nil)
	res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("suppression de produit : statut %d", res.StatusCode)
	}
	res = doJSON(t, http.MethodGet, base+"/api/products/"+p, nil)
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Fatalf("produit supprimé : statut %d, attendu 404", res.StatusCode)
	}

	res = doJSON(t, http.MethodGet, base+"/api/actors", nil)
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET actors : statut %d", res.StatusCode)
	}
	res = doJSON(t, http.MethodGet, base+"/api/settings", nil)
	defer res.Body.Close()
	var settings map[string]any
	decode(t, res, &settings)
	if settings["configured"] != false {
		t.Fatalf("réglages sans fournisseur : %v", settings)
	}
}

// Chaque enregistrement garde la version précédente ; on la relit et on
// la restaure.
func TestProjectVersions_ListGetRestore(t *testing.T) {
	base := newTestServer(t)
	res := doJSON(t, http.MethodPost, base+"/api/projects", map[string]string{"name": "Première"})
	var project map[string]any
	decode(t, res, &project)
	res.Body.Close()
	id := project["id"].(string)

	project["name"] = "Seconde"
	res = doJSON(t, http.MethodPut, base+"/api/projects/"+id, project)
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("PUT : statut %d", res.StatusCode)
	}

	res = doJSON(t, http.MethodGet, base+"/api/projects/"+id+"/versions", nil)
	var versions []struct {
		ID string `json:"id"`
	}
	decode(t, res, &versions)
	res.Body.Close()
	if len(versions) == 0 {
		t.Fatal("aucune version gardée après un enregistrement")
	}
	vid := versions[len(versions)-1].ID
	res = doJSON(t, http.MethodGet, base+"/api/projects/"+id+"/versions/"+vid, nil)
	var old map[string]any
	decode(t, res, &old)
	res.Body.Close()
	if old["name"] != "Première" {
		t.Fatalf("version relue : nom %v, attendu « Première »", old["name"])
	}

	res = doJSON(t, http.MethodPost, base+"/api/projects/"+id+"/versions/"+vid+"/restore", nil)
	var restored map[string]any
	decode(t, res, &restored)
	res.Body.Close()
	if restored["name"] != "Première" {
		t.Fatalf("restauration : nom %v", restored["name"])
	}
	res = doJSON(t, http.MethodGet, base+"/api/projects/"+id+"/versions/20990101T000000.000000000", nil)
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Fatalf("version inconnue : statut %d, attendu 404", res.StatusCode)
	}
}
