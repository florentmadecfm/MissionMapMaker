package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

// Import d'un dossier data d'avant la refonte par l'API, puis un onglet
// resté sur la version d'avant l'import : 409 (« modifié ailleurs »), pas
// d'écrasement silencieux.
func TestImportLegacyRoute(t *testing.T) {
	base := newTestServer(t)
	dir := filepath.Join("..", "service", "testdata", "legacy", "1b616aa-avant-refonte")
	productsJSON, err := os.ReadFile(filepath.Join(dir, "products.json"))
	if err != nil {
		t.Fatal(err)
	}
	var old map[string]json.RawMessage
	if err := json.Unmarshal(productsJSON, &old); err != nil {
		t.Fatal(err)
	}
	var sourceID string
	for id := range old {
		sourceID = id
	}
	entries, _ := os.ReadDir(dir)
	var projects, missionIDs []string
	for _, e := range entries {
		if b, err := os.ReadFile(filepath.Join(dir, e.Name(), "project.json")); e.IsDir() && err == nil {
			projects = append(projects, string(b))
			missionIDs = append(missionIDs, e.Name())
		}
	}

	// Un produit existant, ouvert dans un onglet.
	res := doJSON(t, http.MethodPost, base+"/api/products", map[string]string{"name": "Commande à table"})
	var existing map[string]any
	decode(t, res, &existing)
	id := existing["id"].(string)

	res = doJSON(t, http.MethodPost, base+"/api/import/legacy", map[string]any{
		"productsJson":    string(productsJSON),
		"projects":        projects,
		"sourceProductId": sourceID,
		"missionIds":      missionIDs,
		"targetProductId": id,
	})
	if res.StatusCode != http.StatusOK {
		t.Fatalf("import : %d", res.StatusCode)
	}
	var out struct {
		Product struct {
			VisionStatement string `json:"visionStatement"`
		} `json:"product"`
		Imported []struct {
			ID string `json:"id"`
		} `json:"imported"`
	}
	decode(t, res, &out)
	if out.Product.VisionStatement == "" || len(out.Imported) != 1 {
		t.Fatalf("import incomplet : %+v", out)
	}

	// L'onglet enregistre sa version d'avant l'import.
	existing["visionStatement"] = "Version de l'onglet, d'avant l'import"
	body, _ := json.Marshal(existing)
	req, _ := http.NewRequest(http.MethodPut, base+"/api/products/"+id, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Client-Id", "onglet-1")
	req.Header.Set("X-Base-Updated-At", existing["updatedAt"].(string))
	stale, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	stale.Body.Close()
	if stale.StatusCode != http.StatusConflict {
		t.Fatalf("version d'avant l'import enregistrée sans conflit : %d", stale.StatusCode)
	}

	bad := doJSON(t, http.MethodPost, base+"/api/import/legacy", map[string]any{"targetProductId": "inconnu"})
	if bad.StatusCode != http.StatusNotFound {
		t.Fatalf("produit cible inconnu : %d", bad.StatusCode)
	}
}
