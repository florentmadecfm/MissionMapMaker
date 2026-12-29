package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"pulse-missionmap/internal/config"
)

// Passe « code mort et tests » : connexion aux modèles (texte et image)
// depuis les Paramètres — enregistrée, appliquée aussitôt, jamais renvoyée
// en clair, puis retirée — et routes qui en dépendent (résolution d'un
// point de friction, portrait de persona, sketch du diagramme), contre un
// faux fournisseur Mistral.

// Faux fournisseur : /chat pour le texte (function calling), puis l'agent
// d'image et son fichier.
func fakeMistralServer(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/chat":
			var req struct {
				Tools []struct {
					Function struct {
						Name string `json:"name"`
					} `json:"function"`
				} `json:"tools"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			tool := req.Tools[0].Function.Name
			args := `{"specificationText":"Le produit doit afficher un QR code.","testTitle":"QR code affiché","testSteps":[{"action":"Scanner","expectedResult":"Menu affiché"}],"diagramChange":{}}`
			out, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"tool_calls": []any{map[string]any{"function": map[string]any{"name": tool, "arguments": args}}}}}}})
			_, _ = w.Write(out)
		case "/v1/conversations":
			_, _ = w.Write([]byte(`{"outputs":[{"content":[{"type":"tool_file","tool":"image_generation","file_id":"file-1"}]}]}`))
		case "/v1/files/file-1/content":
			_, _ = w.Write([]byte("PNG"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func readBody(t *testing.T, res *http.Response) (int, map[string]any, string) {
	t.Helper()
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var body map[string]any
	_ = json.Unmarshal(raw, &body)
	return res.StatusCode, body, string(raw)
}

func TestSettings_ConnectGenerateThenDisconnect(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	base := newTestServer(t)
	provider := fakeMistralServer(t)
	const key = "cle-secrete-de-test"
	painPoint := map[string]any{"painPointText": "Commande mal relue", "chosenSolution": map[string]any{"description": "QR code"}}

	// Avant toute connexion : non configuré (503), demande invalide (400).
	if code, _, _ := readBody(t, doJSON(t, http.MethodPost, base+"/api/generate-painpoint-resolution", painPoint)); code != http.StatusServiceUnavailable {
		t.Errorf("résolution sans fournisseur : %d, attendu 503", code)
	}
	for name, body := range map[string]map[string]any{
		"clé vide":            {"provider": "mistral", "apiKey": " "},
		"fournisseur inconnu": {"provider": "openai", "apiKey": key},
	} {
		if code, _, _ := readBody(t, doJSON(t, http.MethodPut, base+"/api/settings", body)); code != http.StatusBadRequest {
			t.Errorf("réglage texte, %s : %d, attendu 400", name, code)
		}
		if code, _, _ := readBody(t, doJSON(t, http.MethodPut, base+"/api/settings/image-generation", body)); code != http.StatusBadRequest {
			t.Errorf("réglage image, %s : %d, attendu 400", name, code)
		}
	}

	// Connexion texte : effet immédiat, persistée, clé jamais renvoyée.
	code, body, raw := readBody(t, doJSON(t, http.MethodPut, base+"/api/settings", map[string]any{"provider": "mistral", "apiKey": key, "baseUrl": provider + "/chat"}))
	if code != http.StatusOK || body["configured"] != true || body["provider"] != "mistral" || body["baseUrl"] != provider+"/chat" || strings.Contains(raw, key) {
		t.Fatalf("connexion texte : %d %s", code, raw)
	}
	if _, body, raw = readBody(t, doJSON(t, http.MethodGet, base+"/api/settings", nil)); body["configured"] != true || strings.Contains(raw, key) {
		t.Errorf("réglages relus : %s", raw)
	}
	if cfg, err := config.Load(); err != nil || cfg.Provider != "mistral" || cfg.Mistral.APIKey != key {
		t.Errorf("configuration persistée : %+v, %v", cfg, err)
	}
	code, body, raw = readBody(t, doJSON(t, http.MethodPost, base+"/api/generate-painpoint-resolution", painPoint))
	if code != http.StatusOK || body["specificationText"] != "Le produit doit afficher un QR code." {
		t.Errorf("résolution d'un point de friction : %d %s", code, raw)
	}
	if code, _, _ := readBody(t, doJSON(t, http.MethodPost, base+"/api/generate-painpoint-resolution", map[string]any{"painPointText": "x"})); code != http.StatusBadRequest {
		t.Errorf("résolution sans solution choisie : %d, attendu 400", code)
	}

	// Images : non configurées tant que leur connexion (distincte) manque.
	persona := map[string]any{"name": "Lina", "about": "Cheffe de salle", "goals": []string{"Servir vite"}}
	sketch := map[string]any{"missionName": "Servir", "actorNames": []string{"Client"}, "phaseNames": []string{"Commande"}, "activityNames": []string{"Commander"}}
	if code, _, _ := readBody(t, doJSON(t, http.MethodPost, base+"/api/generate-persona-portrait", persona)); code != http.StatusServiceUnavailable {
		t.Errorf("portrait sans connexion d'image : %d, attendu 503", code)
	}
	code, body, raw = readBody(t, doJSON(t, http.MethodPut, base+"/api/settings/image-generation", map[string]any{"provider": "mistral", "apiKey": key, "baseUrl": provider + "/v1/conversations"}))
	if code != http.StatusOK || body["imageGenerationConfigured"] != true || strings.Contains(raw, key) {
		t.Fatalf("connexion image : %d %s", code, raw)
	}
	for path, req := range map[string]map[string]any{"/api/generate-persona-portrait": persona, "/api/generate-diagram-sketch": sketch} {
		code, body, raw = readBody(t, doJSON(t, http.MethodPost, base+path, req))
		if code != http.StatusOK || body["imageDataUrl"] != "data:image/png;base64,UE5H" {
			t.Errorf("%s : %d %s", path, code, raw)
		}
	}
	for path, req := range map[string]map[string]any{"/api/generate-persona-portrait": {"name": " "}, "/api/generate-diagram-sketch": {}} {
		if code, _, _ := readBody(t, doJSON(t, http.MethodPost, base+path, req)); code != http.StatusBadRequest {
			t.Errorf("%s vide : %d, attendu 400", path, code)
		}
	}

	// Déconnexion : texte puis image, en mémoire et dans la configuration.
	if code, _, _ := readBody(t, doJSON(t, http.MethodDelete, base+"/api/settings", nil)); code != http.StatusNoContent {
		t.Errorf("déconnexion texte : %d", code)
	}
	if code, _, _ := readBody(t, doJSON(t, http.MethodDelete, base+"/api/settings/image-generation", nil)); code != http.StatusNoContent {
		t.Errorf("déconnexion image : %d", code)
	}
	if _, body, raw = readBody(t, doJSON(t, http.MethodGet, base+"/api/settings", nil)); body["configured"] != false || body["imageGenerationConfigured"] != false {
		t.Errorf("après déconnexion : %s", raw)
	}
	if cfg, err := config.Load(); err != nil || cfg.Provider != "" || cfg.Mistral.APIKey != "" || cfg.ImageGeneration.APIKey != "" {
		t.Errorf("configuration après déconnexion : %+v, %v", cfg, err)
	}
	// Corps illisibles : 400.
	for _, path := range []string{"/api/settings", "/api/settings/image-generation"} {
		req, _ := http.NewRequest(http.MethodPut, base+path, strings.NewReader("{"))
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if code, _, _ := readBody(t, res); code != http.StatusBadRequest {
			t.Errorf("%s illisible : %d", path, code)
		}
	}
	for _, path := range []string{"/api/generate-painpoint-resolution", "/api/generate-persona-portrait", "/api/generate-diagram-sketch"} {
		res, err := http.Post(base+path, "application/json", strings.NewReader("{"))
		if err != nil {
			t.Fatal(err)
		}
		if code, _, _ := readBody(t, res); code != http.StatusBadRequest {
			t.Errorf("%s illisible : %d", path, code)
		}
	}
}
