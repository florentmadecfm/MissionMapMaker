package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Passe « code mort et tests » : génération d'image Mistral (agent
// « image_generation » puis téléchargement du fichier produit), contre un
// faux fournisseur qui sert les deux routes.
func fakeImageServer(t *testing.T, conversation http.HandlerFunc) *mistralImageClient {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/conversations", conversation)
	mux.HandleFunc("/v1/files/file-1/content", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Errorf("téléchargement sans la clé : %q", r.Header.Get("Authorization"))
		}
		_, _ = w.Write([]byte("PNG"))
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	c := newMistralImageClient("test-key", "", server.URL+"/v1/conversations")
	c.backoff = time.Millisecond
	return c
}

const imageAnswer = `{"outputs":[{"content":[{"type":"text","text":"Voici"},{"type":"tool_file","tool":"image_generation","file_id":"file-1","file_type":"jpeg"}]}]}`

func TestMistralImage_GeneratesThenDownloadsAsDataURL(t *testing.T) {
	c := fakeImageServer(t, func(w http.ResponseWriter, r *http.Request) {
		var req mistralConversationRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("requête illisible : %v", err)
		}
		if req.Model != MistralImageAgentModel || req.Inputs != "un sketch" || req.Tools[0].Type != "image_generation" || req.CompletionArgs.ToolChoice != "any" {
			t.Errorf("requête inattendue : %+v", req)
		}
		_, _ = w.Write([]byte(imageAnswer))
	})
	got, err := c.GenerateImage(context.Background(), "un sketch")
	if err != nil || got != "data:image/jpeg;base64,UE5H" {
		t.Errorf("image : %q, %v", got, err)
	}
}

func TestMistralImage_RetriesOn429ThenSucceeds(t *testing.T) {
	var calls atomic.Int32
	c := fakeImageServer(t, func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"message":"trop de requêtes"}`))
			return
		}
		_, _ = w.Write([]byte(imageAnswer))
	})
	if _, err := c.GenerateImage(context.Background(), "p"); err != nil || calls.Load() != 2 {
		t.Errorf("après un 429 : %v (%d appels)", err, calls.Load())
	}
}

func TestMistralImage_Errors(t *testing.T) {
	cases := map[string]struct {
		status int
		body   string
		want   string
		calls  int32
	}{
		"clé refusée, sans nouvel essai": {http.StatusUnauthorized, `{"error":{"message":"clé invalide"}}`, "clé invalide", 1},
		"aucune image":                   {http.StatusOK, `{"outputs":[{"content":[{"type":"text","text":"Non"}]}]}`, "aucune image", 1},
		"réponse illisible":              {http.StatusOK, `pas du json`, "parsing", 1},
		"serveur en panne, 3 essais":     {http.StatusBadGateway, `indisponible`, "indisponible", mistralImageMaxAttempts},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			var calls atomic.Int32
			c := fakeImageServer(t, func(w http.ResponseWriter, _ *http.Request) {
				calls.Add(1)
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			})
			_, err := c.GenerateImage(context.Background(), "p")
			if err == nil || !strings.Contains(err.Error(), tc.want) || calls.Load() != tc.calls {
				t.Errorf("erreur %v (%d appels), attendu « %s » en %d appels", err, calls.Load(), tc.want, tc.calls)
			}
		})
	}
}

func TestMistralImage_DownloadFailureIsReported(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/conversations", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(imageAnswer)) })
	mux.HandleFunc("/v1/files/file-1/content", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte("introuvable"))
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	_, err := GenerateMistralImage(context.Background(), "test-key", "", server.URL+"/v1/conversations", "p")
	if err == nil || !strings.Contains(err.Error(), "introuvable") {
		t.Errorf("échec du téléchargement attendu, reçu %v", err)
	}
}

func TestMistralImage_FilesURLFollowsTheConfiguredHost(t *testing.T) {
	if got := newMistralImageClient("k", "", "").filesContentURL("f"); got != "https://api.mistral.ai/v1/files/f/content" {
		t.Errorf("hôte par défaut : %s", got)
	}
	if got := newMistralImageClient("k", "", "http://proxy.local:9000/v1/conversations").filesContentURL("f"); got != "http://proxy.local:9000/v1/files/f/content" {
		t.Errorf("hôte configuré : %s", got)
	}
	if got := newMistralImageClient("k", "", "pas-une-url").filesContentURL("f"); got != "https://api.mistral.ai/v1/files/f/content" {
		t.Errorf("URL invalide : retour à l'hôte par défaut, reçu %s", got)
	}
}
