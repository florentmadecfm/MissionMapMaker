package api_test

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Câblage de l'export Robot Framework : archive (produit, mission) et
// connecteur « dossier local » (racines autorisées, erreurs explicites).
func TestRobotExportAndSync(t *testing.T) {
	base := newTestServer(t)
	root := t.TempDir()
	t.Setenv("MMM_ROBOT_ROOTS", root)

	createRes := doJSON(t, http.MethodPost, base+"/api/products", map[string]string{"name": "Restaurant"})
	defer createRes.Body.Close()
	var product map[string]any
	decode(t, createRes, &product)
	id := product["id"].(string)
	product["specifications"] = []map[string]any{
		{"id": "spec1", "code": "SSS-001", "type": "StakeholderNeed", "text": "Commander depuis la table.", "status": "draft", "priority": "must"},
		{"id": "spec2", "code": "SSS-002", "type": "StakeholderNeed", "text": "Payer à table.", "status": "draft", "priority": "must"},
	}
	product["testScenarios"] = []map[string]any{
		{"id": "t1", "code": "TC-001", "title": "Commande", "specificationId": "spec1", "steps": []map[string]string{{"action": "Valider", "expectedResult": "Commande envoyée"}}, "acceptanceCriteria": []string{}, "status": "draft"},
		{"id": "t2", "code": "TC-002", "title": "Paiement", "specificationId": "spec2", "steps": []map[string]string{{"action": "Payer", "expectedResult": "Reçu"}}, "acceptanceCriteria": []string{}, "status": "draft"},
	}
	product["robotFrameworkDir"] = filepath.Join(root, "tests-robot")
	putRes := doJSON(t, http.MethodPut, base+"/api/products/"+id, product)
	defer putRes.Body.Close()
	if putRes.StatusCode != http.StatusOK {
		t.Fatalf("produit : statut = %d", putRes.StatusCode)
	}

	missionRes := doJSON(t, http.MethodPost, base+"/api/projects", map[string]string{"name": "Salle"})
	defer missionRes.Body.Close()
	var mission map[string]any
	decode(t, missionRes, &mission)
	missionID := mission["id"].(string)
	variant := map[string]any{
		"label":  "Cible",
		"actors": []map[string]any{{"id": "a1", "name": "Client", "color": "#4f46e5"}},
		"phases": []map[string]any{{"id": "ph1", "name": "Commande", "order": 0}},
		"activities": []map[string]any{{
			"id": "x1", "name": "Commander", "actorId": "a1", "phaseId": "ph1", "order": 0, "traceLinks": []string{"spec1"},
		}},
		"interactions": []any{},
	}
	mission["productId"] = id
	mission["target"] = variant
	saveRes := doJSON(t, http.MethodPut, base+"/api/projects/"+missionID, mission)
	defer saveRes.Body.Close()
	if saveRes.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(saveRes.Body)
		t.Fatalf("mission : statut = %d %s", saveRes.StatusCode, body)
	}

	readZip := func(url string) (map[string]string, string) {
		t.Helper()
		res := doJSON(t, http.MethodGet, url, nil)
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "application/zip" {
			t.Fatalf("%s : statut = %d, type = %q", url, res.StatusCode, res.Header.Get("Content-Type"))
		}
		b, _ := io.ReadAll(res.Body)
		zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
		if err != nil {
			t.Fatal(err)
		}
		files := map[string]string{}
		for _, f := range zr.File {
			rc, _ := f.Open()
			content, _ := io.ReadAll(rc)
			rc.Close()
			files[f.Name] = string(content)
		}
		return files, res.Header.Get("Content-Disposition")
	}

	files, disposition := readZip(base + "/api/products/" + id + "/robot-export")
	if disposition != `attachment; filename="restaurant-robot-framework.zip"` {
		t.Errorf("Content-Disposition = %q", disposition)
	}
	if _, ok := files["restaurant/SSS-002.robot"]; !ok {
		t.Errorf("archive produit : %v", keys(files))
	}
	if !strings.Contains(files["restaurant/SSS-001.robot"], "Activité (Cible) : Commander — Client (mission Salle)") {
		t.Errorf("traçabilité absente :\n%s", files["restaurant/SSS-001.robot"])
	}

	files, disposition = readZip(base + "/api/products/" + id + "/robot-export?missionId=" + missionID)
	if _, ok := files["restaurant/SSS-002.robot"]; ok || files["restaurant/SSS-001.robot"] == "" {
		t.Errorf("archive mission : %v", keys(files))
	}
	if disposition != `attachment; filename="restaurant-salle-robot-framework.zip"` {
		t.Errorf("Content-Disposition mission = %q", disposition)
	}
	// Produit tel qu'affiché (pas encore enregistré) : c'est lui qui est
	// exporté ; un produit d'un autre id est refusé.
	draft := map[string]any{}
	for k, v := range product {
		draft[k] = v
	}
	draft["specifications"] = append(product["specifications"].([]map[string]any), map[string]any{"id": "spec3", "code": "SSS-003", "type": "StakeholderNeed", "text": "Laisser un avis.", "status": "draft", "priority": "must"})
	draft["testScenarios"] = append(product["testScenarios"].([]map[string]any), map[string]any{"id": "t3", "code": "TC-003", "title": "Avis", "specificationId": "spec3", "steps": []map[string]string{{"action": "Noter", "expectedResult": "Avis publié"}}, "status": "draft"})
	postRes := doJSON(t, http.MethodPost, base+"/api/products/"+id+"/robot-export", map[string]any{"product": draft})
	b, _ := io.ReadAll(postRes.Body)
	postRes.Body.Close()
	if zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b))); err != nil || !hasFile(zr, "restaurant/SSS-003.robot") {
		t.Errorf("produit affiché non exporté (statut %d, %v)", postRes.StatusCode, err)
	}
	scopedRes := doJSON(t, http.MethodPost, base+"/api/products/"+id+"/robot-export", map[string]any{"product": draft, "specIds": []string{"spec3"}, "missionName": "Avis"})
	b, _ = io.ReadAll(scopedRes.Body)
	scopedRes.Body.Close()
	if zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b))); err != nil || !hasFile(zr, "restaurant/SSS-003.robot") || hasFile(zr, "restaurant/SSS-001.robot") ||
		scopedRes.Header.Get("Content-Disposition") != `attachment; filename="restaurant-avis-robot-framework.zip"` {
		t.Errorf("périmètre envoyé non respecté (statut %d, %v, %q)", scopedRes.StatusCode, err, scopedRes.Header.Get("Content-Disposition"))
	}
	draft["id"] = "autre"
	mismatch := doJSON(t, http.MethodPost, base+"/api/products/"+id+"/robot-export", map[string]any{"product": draft})
	mismatch.Body.Close()
	if mismatch.StatusCode != http.StatusBadRequest {
		t.Errorf("produit d'un autre id : statut = %d", mismatch.StatusCode)
	}

	unknown := doJSON(t, http.MethodGet, base+"/api/products/"+id+"/robot-export?missionId=inconnue", nil)
	unknown.Body.Close()
	if unknown.StatusCode != http.StatusNotFound {
		t.Errorf("mission inconnue : statut = %d", unknown.StatusCode)
	}

	// Connecteur : dossier du produit (créé), puis dossier hors racine.
	syncRes := doJSON(t, http.MethodPost, base+"/api/products/"+id+"/robot-sync", map[string]string{})
	defer syncRes.Body.Close()
	if syncRes.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(syncRes.Body)
		t.Fatalf("envoi : statut = %d %s", syncRes.StatusCode, body)
	}
	var report struct {
		Created       []string `json:"created"`
		KeywordsAdded []string `json:"keywordsAdded"`
		Resource      string   `json:"resource"`
	}
	decode(t, syncRes, &report)
	if len(report.Created) != 3 || len(report.KeywordsAdded) != 4 || report.Resource != "resources/restaurant.resource" {
		t.Errorf("compte rendu : %+v", report)
	}
	if _, err := os.Stat(filepath.Join(root, "tests-robot", "SSS-001.robot")); err != nil {
		t.Errorf("suite non écrite : %v", err)
	}

	for dir, want := range map[string]int{t.TempDir(): http.StatusForbidden, "relatif": http.StatusBadRequest} {
		res := doJSON(t, http.MethodPost, base+"/api/products/"+id+"/robot-sync", map[string]string{"dir": dir})
		var body map[string]string
		decode(t, res, &body)
		res.Body.Close()
		if res.StatusCode != want || body["error"] == "" {
			t.Errorf("dossier %q : statut = %d (attendu %d), %v", dir, res.StatusCode, want, body)
		}
	}
}

func hasFile(zr *zip.Reader, name string) bool {
	for _, f := range zr.File {
		if f.Name == name {
			return true
		}
	}
	return false
}

func keys(m map[string]string) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}
