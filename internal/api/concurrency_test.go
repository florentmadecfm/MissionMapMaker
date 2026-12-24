package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"
)

// putAs enregistre `body` au nom d'un client (onglet), en disant sur quelle
// version il a travaillé (base) ; force : « garder ma version ».
func putAs(t *testing.T, url, client, base string, force bool, body map[string]any) *http.Response {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPut, url, bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if client != "" {
		req.Header.Set("X-Client-Id", client)
	}
	if base != "" {
		req.Header.Set("X-Base-Updated-At", base)
	}
	if force {
		req.Header.Set("X-Force-Overwrite", "1")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func readMap(t *testing.T, res *http.Response) map[string]any {
	t.Helper()
	defer res.Body.Close()
	var m map[string]any
	if err := json.NewDecoder(res.Body).Decode(&m); err != nil {
		t.Fatal(err)
	}
	return m
}

// Lot E1 de l'audit : deux onglets (ou deux personnes) sur la même mission
// ne s'effacent plus en silence — le second est prévenu (409, avec la
// version enregistrée) ; un onglet qui enchaîne ses propres sauvegardes
// n'est jamais bloqué ; « garder ma version » force l'écriture.
func TestUpdateProject_RefusesOverwriteByAnotherClient(t *testing.T) {
	base := newTestServer(t)
	created := readMap(t, doJSON(t, http.MethodPost, base+"/api/projects", map[string]string{"name": "Mission"}))
	url := base + "/api/projects/" + created["id"].(string)
	v0 := created["updatedAt"].(string)

	// Onglet A enregistre deux fois de suite, sa 2e fois avec une date en
	// retard (sauvegarde partie avant la réponse de la 1re) : jamais bloqué.
	created["name"] = "Par A"
	a1 := readMap(t, putAs(t, url, "A", v0, false, created))
	created["name"] = "Encore par A"
	if res := putAs(t, url, "A", v0, false, created); res.StatusCode != http.StatusOK {
		t.Fatalf("A sur sa propre version : statut %d, attendu 200", res.StatusCode)
	}

	// Onglet B travaillait sur la version de départ : refusé, avec la
	// version enregistrée pour qu'il choisisse.
	stale := map[string]any{"id": created["id"], "name": "Par B", "actors": []any{}, "phases": []any{}, "activities": []any{}, "interactions": []any{}}
	res := putAs(t, url, "B", a1["updatedAt"].(string), false, stale)
	if res.StatusCode != http.StatusConflict {
		t.Fatalf("B sur une version remplacée par A : statut %d, attendu 409", res.StatusCode)
	}
	if current := readMap(t, res); current["name"] != "Encore par A" {
		t.Fatalf("409 doit renvoyer la version enregistrée, reçu %v", current["name"])
	}

	// « Garder ma version » : B force l'écriture.
	if forced := readMap(t, putAs(t, url, "B", v0, true, stale)); forced["name"] != "Par B" {
		t.Fatalf("écriture forcée : nom %v, attendu « Par B »", forced["name"])
	}

	// Sans en-têtes (script, ancien client) : pas de vérification.
	stale["name"] = "Par script"
	if res := putAs(t, url, "", "", false, stale); res.StatusCode != http.StatusOK {
		t.Fatalf("écriture sans en-têtes : statut %d, attendu 200", res.StatusCode)
	}
	// Auteur alors inconnu : l'écriture suivante d'un onglet n'est pas refusée.
	stale["name"] = "Par A après le script"
	if res := putAs(t, url, "A", v0, false, stale); res.StatusCode != http.StatusOK {
		t.Fatalf("après une écriture anonyme : statut %d, attendu 200", res.StatusCode)
	}
}

func TestUpdateProduct_RefusesOverwriteByAnotherClient(t *testing.T) {
	base := newTestServer(t)
	created := readMap(t, doJSON(t, http.MethodPost, base+"/api/products", map[string]string{"name": "Produit"}))
	url := base + "/api/products/" + created["id"].(string)
	v0 := created["updatedAt"].(string)
	created["name"] = "Par A"
	readMap(t, putAs(t, url, "A", v0, false, created))
	created["name"] = "Par B"
	if res := putAs(t, url, "B", v0, false, created); res.StatusCode != http.StatusConflict {
		t.Fatalf("produit : statut %d, attendu 409", res.StatusCode)
	}
}
