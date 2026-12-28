package llm

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Passe « code mort et tests » : chaque méthode de Generator, sur les deux
// clients (Mistral et Anthropic), contre un faux fournisseur HTTP — l'outil
// demandé est le bon, le prompt système et le contexte sont transmis, et
// la réponse est lue et normalisée. Jusqu'ici seules les nouvelles
// tentatives de Mistral et GenerateProcess étaient couvertes.

// Le contexte de chaque appel contient ce repère : le faux fournisseur
// vérifie qu'il arrive bien dans le message utilisateur.
const marker = "Brasserie du Port"

type clientCase struct {
	tool  string
	args  string // arguments de l'appel d'outil renvoyés par le faux fournisseur
	call  func(ctx context.Context, g Generator, system string) (any, error)
	check func(t *testing.T, got any)
}

func clientCases() []clientCase {
	return []clientCase{
		{
			tool: "extract_process",
			args: `{"actors":[{"name":"Client"}],"phases":[{"name":"Commande","order":1}],"activities":[{"name":"Commander","actorName":"Client","phaseName":"Commande"}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateProcess(ctx, "Processus de la "+marker, s)
			},
			check: func(t *testing.T, got any) {
				d := got.(*DraftProcess)
				if len(d.Activities) != 1 || d.Activities[0].Name != "Commander" || d.Interactions == nil {
					t.Errorf("processus lu : %+v", d)
				}
			},
		},
		{
			tool: "propose_specifications",
			args: `{"specifications":[{"activityName":"Commander","actorName":"Client","text":"Le produit doit permettre de commander."}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateSpecifications(ctx, []ActivityRef{{Name: marker, ActorName: "Client"}}, nil, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftSpecification); len(d) != 1 || d[0].Text != "Le produit doit permettre de commander." {
					t.Errorf("SSS lues : %+v", d)
				}
			},
		},
		{
			tool: "propose_user_stories",
			args: `{"userStories":[{"specificationCode":"SSS-001","title":"Commander","asA":"client","iWant":"commander","soThat":"manger","scenarios":[{"title":"Nominal","given":["un menu"],"when":["je commande"],"then":["la cuisine reçoit"]}]}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateUserStories(ctx, []UserStorySpecRef{{Code: "SSS-001", Text: marker}}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftUserStory); len(d) != 1 || d[0].Title != "Commander" || len(d[0].Scenarios) != 1 {
					t.Errorf("User Stories lues : %+v", d)
				}
			},
		},
		{
			tool: "propose_test_scenarios",
			args: `{"scenarios":[{"specificationCode":"SSS-001","title":"Commande nominale","steps":[{"action":"Commander","expectedResult":"Reçue"}]}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateTestScenarios(ctx, []SpecRef{{Code: "SSS-001", Text: marker}}, nil, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftTestScenario); len(d) != 1 || d[0].SpecificationCode != "SSS-001" {
					t.Errorf("tests lus : %+v", d)
				}
			},
		},
		{
			tool: "propose_pain_point_solutions",
			args: `{"solutions":[{"title":"QR code","description":"Commander depuis la table."}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GeneratePainPointSolutions(ctx, PainPointContext{PainPointText: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftPainPointSolution); len(d) != 1 || d[0].Description != "Commander depuis la table." {
					t.Errorf("solutions lues : %+v", d)
				}
			},
		},
		{
			tool: "propose_pain_point_resolution",
			args: `{"specificationText":"Le produit doit afficher un QR code.","testTitle":"QR code affiché","testSteps":[{"action":"Scanner","expectedResult":"Menu affiché"}],"diagramChange":{}}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GeneratePainPointResolution(ctx, PainPointContext{PainPointText: marker}, DraftPainPointSolution{Description: "QR code"}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.(*PainPointResolution); d.SpecificationText != "Le produit doit afficher un QR code." || len(d.TestSteps) != 1 {
					t.Errorf("résolution lue : %+v", d)
				}
			},
		},
		{
			tool: "refine_product_vision",
			args: `{"visionStatement":"Commander sans attendre.","differentiators":["Sans application"],"pillars":["Rapidité"]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateVisionRefinement(ctx, ProductVisionContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.(*DraftVisionRefinement); d.VisionStatement != "Commander sans attendre." || len(d.Pillars) != 1 {
					t.Errorf("vision lue : %+v", d)
				}
			},
		},
		{
			tool: "suggest_product_kpis",
			args: `{"kpis":[{"name":"Temps d'attente","unit":"min","target":"< 3"}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateKpiSuggestions(ctx, ProductVisionContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftKpiSuggestion); len(d) != 1 || d[0].Name != "Temps d'attente" {
					t.Errorf("KPI lus : %+v", d)
				}
			},
		},
		{
			tool: "propose_conops_scenarios",
			args: `{"scenarios":[{"title":"Coup de feu","kind":"load","mission":"Servir"}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.GenerateConopsScenarios(ctx, ConopsScenarioContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				d := got.([]DraftConopsScenario)
				// Étapes omises par le modèle : tableau vide, jamais nil.
				if len(d) != 1 || d[0].Kind != "load" || d[0].Steps == nil {
					t.Errorf("scénarios lus : %+v", d)
				}
			},
		},
		{
			tool: "challenge_conops",
			args: `{"challenges":[{"title":"Wifi en panne","challenge":"Et sans réseau ?","category":"failure"}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.ReviewConops(ctx, ConopsReviewContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftConopsChallenge); len(d) != 1 || d[0].Category != "failure" {
					t.Errorf("objections lues : %+v", d)
				}
			},
		},
		{
			tool: "proofread_conops",
			args: `{"remarks":[{"section":"s1","category":"clarity","remark":"Phrase trop longue."}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.ProofreadConops(ctx, ConopsProofreadContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftConopsRemark); len(d) != 1 || d[0].Remark != "Phrase trop longue." {
					t.Errorf("remarques lues : %+v", d)
				}
			},
		},
		{
			tool: "draft_conops_fields",
			args: `{"fields":[{"key":"problem","text":"Le client attend."},{"key":"needs","items":["Commander vite"]}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.DraftConopsFields(ctx, ConopsDraftContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				if d := got.([]DraftConopsField); len(d) != 2 || d[0].Text != "Le client attend." || len(d[1].Items) != 1 {
					t.Errorf("champs lus : %+v", d)
				}
			},
		},
		{
			tool: "propose_target",
			args: `{"activities":[{"name":"Commander par QR code","actor":"Client","phase":"Commande","version":"V1"}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.ProposeTarget(ctx, TargetProposalContext{ProductName: marker}, s)
			},
			check: func(t *testing.T, got any) {
				d := got.(*DraftTarget)
				if len(d.Activities) != 1 || d.Activities[0].Version != "V1" || d.Interactions == nil || d.NewActors == nil {
					t.Errorf("Cible lue : %+v", d)
				}
			},
		},
		{
			tool: "read_brief",
			args: `{"problem":"Le client attend.","missions":[{"name":"Servir","description":"Le serveur note."}]}`,
			call: func(ctx context.Context, g Generator, s string) (any, error) {
				return g.ReadBrief(ctx, ConopsBriefContext{ProductName: marker, Brief: "Compte rendu"}, s)
			},
			check: func(t *testing.T, got any) {
				d := got.(*DraftBrief)
				if d.Problem != "Le client attend." || len(d.Missions) != 1 || d.Hypotheses == nil {
					t.Errorf("brief lu : %+v", d)
				}
			},
		},
	}
}

// Ce que le faux fournisseur a reçu, pour vérification.
type receivedCall struct {
	tool, system, user string
}

func fakeMistral(t *testing.T, args string, got *receivedCall) *mistralClient {
	return newTestMistralClient(t, func(w http.ResponseWriter, r *http.Request) {
		var req mistralRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("requête Mistral illisible : %v", err)
		}
		if req.ToolChoice != "any" || len(req.Tools) != 1 || len(req.Messages) != 2 {
			t.Errorf("requête Mistral inattendue : %+v", req)
		}
		*got = receivedCall{tool: req.Tools[0].Function.Name, system: req.Messages[0].Content, user: req.Messages[1].Content}
		_, _ = w.Write(toolCallResponseRaw(t, got.tool, args))
	})
}

// Réponse de l'API Messages d'Anthropic : un bloc tool_use, ou un simple
// texte (le modèle n'a pas appelé l'outil) si args est vide.
func anthropicMessage(tool, args string) string {
	block := `{"type":"text","text":"Je ne peux pas."}`
	stop := "end_turn"
	if args != "" {
		block = `{"type":"tool_use","id":"toolu_1","name":"` + tool + `","input":` + args + `}`
		stop = "tool_use"
	}
	return `{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[` + block + `],"stop_reason":"` + stop + `","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}`
}

func fakeAnthropic(t *testing.T, handler http.HandlerFunc) *anthropicClient {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return newAnthropicClient("test-key", "", server.URL)
}

func anthropicHandler(t *testing.T, args string, got *receivedCall) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("X-Api-Key") != "test-key" {
			t.Errorf("appel Anthropic inattendu : %s %s", r.URL.Path, r.Header.Get("X-Api-Key"))
		}
		var req struct {
			Model  string `json:"model"`
			System []struct {
				Text string `json:"text"`
			} `json:"system"`
			Tools []struct {
				Name        string         `json:"name"`
				InputSchema map[string]any `json:"input_schema"`
			} `json:"tools"`
			Messages []struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("requête Anthropic illisible : %v", err)
		}
		if req.Model != AnthropicDefaultModel || len(req.Tools) != 1 || req.Tools[0].InputSchema["properties"] == nil {
			t.Errorf("requête Anthropic inattendue : %+v", req)
		}
		*got = receivedCall{tool: req.Tools[0].Name, system: req.System[0].Text, user: req.Messages[0].Content[0].Text}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(anthropicMessage(got.tool, args)))
	}
}

func TestClients_EveryGeneratorMethodCallsItsToolAndReadsTheAnswer(t *testing.T) {
	const system = "Prompt système de test"
	for _, provider := range []string{"mistral", "anthropic"} {
		for _, tc := range clientCases() {
			t.Run(provider+"/"+tc.tool, func(t *testing.T) {
				var got receivedCall
				var g Generator
				if provider == "mistral" {
					g = fakeMistral(t, tc.args, &got)
				} else {
					g = fakeAnthropic(t, anthropicHandler(t, tc.args, &got))
				}
				result, err := tc.call(context.Background(), g, system)
				if err != nil {
					t.Fatalf("appel : %v", err)
				}
				if got.tool != tc.tool || got.system != system || !strings.Contains(got.user, marker) {
					t.Errorf("reçu par le fournisseur : outil %q, système %q, contexte %q", got.tool, got.system, got.user)
				}
				tc.check(t, result)
			})
		}
	}
}

func TestMistral_ArgumentsThatAreNotJSONAreAnError(t *testing.T) {
	for _, tc := range clientCases() {
		t.Run(tc.tool, func(t *testing.T) {
			var got receivedCall
			_, err := tc.call(context.Background(), fakeMistral(t, `"pas un objet"`, &got), "s")
			if err == nil || !strings.Contains(err.Error(), "parsing") {
				t.Errorf("erreur attendue sur des arguments illisibles, reçu %v", err)
			}
		})
	}
}

func TestAnthropic_AnswerWithoutTheToolIsAnError(t *testing.T) {
	for _, tc := range clientCases() {
		t.Run(tc.tool, func(t *testing.T) {
			c := fakeAnthropic(t, func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(anthropicMessage(tc.tool, "")))
			})
			_, err := tc.call(context.Background(), c, "s")
			if err == nil || !strings.Contains(err.Error(), "n'a pas appelé l'outil "+tc.tool) {
				t.Errorf("erreur attendue quand l'outil n'est pas appelé, reçu %v", err)
			}
		})
	}
}

func TestAnthropic_ToolInputThatDoesNotFitIsAnError(t *testing.T) {
	for _, tc := range clientCases() {
		t.Run(tc.tool, func(t *testing.T) {
			// Un tableau là où un objet est attendu : la réponse est bien
			// formée pour le SDK, mais ne se lit pas dans le type attendu.
			c := fakeAnthropic(t, func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(anthropicMessage(tc.tool, `{"activities":"x","specifications":"x","userStories":"x","scenarios":"x","solutions":"x","kpis":"x","challenges":"x","remarks":"x","fields":"x","missions":"x","testSteps":"x","pillars":"x"}`)))
			})
			if _, err := tc.call(context.Background(), c, "s"); err == nil || !strings.Contains(err.Error(), "parsing") {
				t.Errorf("erreur de lecture attendue, reçu %v", err)
			}
		})
	}
}

func TestAnthropic_RateLimitIsReportedAsSuch(t *testing.T) {
	c := fakeAnthropic(t, func(w http.ResponseWriter, _ *http.Request) {
		// Le SDK retente lui-même : on lui demande d'attendre 1 ms.
		w.Header().Set("Retry-After-Ms", "1")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"type":"error","error":{"type":"rate_limit_error","message":"trop de requêtes"}}`))
	})
	_, err := c.ReadBrief(context.Background(), ConopsBriefContext{Brief: "x"}, "s")
	if !errors.Is(err, ErrRateLimited) {
		t.Errorf("ErrRateLimited attendu, reçu %v", err)
	}

	other := fakeAnthropic(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"type":"error","error":{"type":"authentication_error","message":"clé invalide"}}`))
	})
	_, err = other.ReadBrief(context.Background(), ConopsBriefContext{Brief: "x"}, "s")
	if err == nil || errors.Is(err, ErrRateLimited) || !strings.Contains(err.Error(), "appel API Claude") {
		t.Errorf("erreur d'appel attendue (pas une limite de débit), reçu %v", err)
	}
}

func TestNewGenerator_PicksTheProviderAndItsDefaultModel(t *testing.T) {
	if !ProviderAnthropic.Valid() || !ProviderMistral.Valid() || Provider("openai").Valid() {
		t.Error("Valid : seuls anthropic et mistral sont des fournisseurs connus")
	}
	if ProviderMistral.DefaultModel() != MistralDefaultModel || ProviderAnthropic.DefaultModel() != AnthropicDefaultModel {
		t.Error("DefaultModel : modèle par défaut du fournisseur")
	}
	g, err := NewGenerator(ProviderMistral, GeneratorOptions{APIKey: "k"})
	if m, ok := g.(*mistralClient); err != nil || !ok || m.model != MistralDefaultModel || m.baseURL != mistralEndpoint {
		t.Errorf("Mistral par défaut : %+v, %v", g, err)
	}
	g, err = NewGenerator(ProviderAnthropic, GeneratorOptions{APIKey: "k", Model: "mon-modele", BaseURL: "http://proxy.local"})
	if a, ok := g.(*anthropicClient); err != nil || !ok || a.model != "mon-modele" {
		t.Errorf("Anthropic avec modèle choisi : %+v, %v", g, err)
	}
	if _, err := NewGenerator("openai", GeneratorOptions{}); !errors.Is(err, ErrUnknownProvider) {
		t.Errorf("fournisseur inconnu : %v", err)
	}
}

func TestNewClientFromEnv(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	if _, err := NewClientFromEnv(); !errors.Is(err, ErrNotConfigured) {
		t.Errorf("sans clé : ErrNotConfigured attendu, reçu %v", err)
	}
	t.Setenv("ANTHROPIC_API_KEY", "k")
	t.Setenv("MMM_LLM_MODEL", "modele-env")
	g, err := NewClientFromEnv()
	if a, ok := g.(*anthropicClient); err != nil || !ok || a.model != "modele-env" {
		t.Errorf("avec clé : %+v, %v", g, err)
	}
}

func TestImagePrompts_OnlyWhatTheUserEntered(t *testing.T) {
	p := PersonaPortraitPrompt("STYLE", "Lina", "Cheffe de salle", "", []string{"Servir vite"}, nil)
	for _, want := range []string{"STYLE", "Lina", "Cheffe de salle", "Servir vite"} {
		if !strings.Contains(p, want) {
			t.Errorf("portrait : %q absent de %q", want, p)
		}
	}
	d := DiagramSketchPrompt("STYLE", "Servir", []string{"Client"}, []string{"Commande"}, []string{"Commander"})
	for _, want := range []string{"STYLE", "Servir", "Client", "Commande", "Commander"} {
		if !strings.Contains(d, want) {
			t.Errorf("sketch : %q absent de %q", want, d)
		}
	}
}

// Garde-fou : le contexte annulé interrompt l'appel Mistral sans attendre.
func TestMistral_CancelledContextStopsTheCall(t *testing.T) {
	var got receivedCall
	c := fakeMistral(t, `{}`, &got)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	start := time.Now()
	if _, err := c.ReadBrief(ctx, ConopsBriefContext{Brief: "x"}, "s"); err == nil {
		t.Error("erreur attendue sur un contexte annulé")
	}
	if time.Since(start) > 2*time.Second {
		t.Error("l'appel aurait dû s'arrêter aussitôt")
	}
}
