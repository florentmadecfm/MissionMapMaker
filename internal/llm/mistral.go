package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"
)

const MistralDefaultModel = "mistral-large-latest"

const mistralEndpoint = "https://api.mistral.ai/v1/chat/completions"

// Nouvelles tentatives sur 429/5xx (erreurs transitoires) : l'API Mistral
// n'a pas de SDK Go officiel qui s'en chargerait pour nous, contrairement
// au SDK Anthropic qui retente automatiquement ces mêmes statuts.
const (
	mistralMaxAttempts = 4 // tentative initiale + 3 nouvelles tentatives
	// Base doublée (1s -> 2s) suite à un 429 persistant rencontré en usage
	// réel malgré les 3 tentatives déjà en place : sur un compte dont la
	// limite se mesure à la minute (pas juste à la seconde), l'ancien total
	// de ~7s de patience (1s+2s+4s) laissait trop peu de temps à la fenêtre
	// de quota pour se libérer avant la dernière tentative. Progression
	// désormais 2s/4s/8s (~14s de patience totale) avant d'abandonner.
	mistralBaseBackoff = 2 * time.Second
)

// mistralClient appelle l'API Mistral en HTTP brut (pas de SDK Go officiel
// disponible) : POST /v1/chat/completions avec function calling,
// tool_choice="any" pour forcer l'appel de l'outil fourni plutôt qu'une
// réponse en texte libre.
type mistralClient struct {
	apiKey  string
	model   string
	http    *http.Client
	baseURL string        // URL de l'API (surchargeable par l'utilisateur ou dans les tests)
	backoff time.Duration // surchargeable dans les tests, mistralBaseBackoff en usage normal
}

// newMistralClient construit le client. baseURL="" utilise mistralEndpoint
// (api.mistral.ai) ; une valeur permet de pointer vers un proxy, un
// déploiement régional/entreprise, un service compatible auto-hébergé...
func newMistralClient(apiKey, model, baseURL string) *mistralClient {
	if model == "" {
		model = MistralDefaultModel
	}
	if baseURL == "" {
		baseURL = mistralEndpoint
	}
	return &mistralClient{
		apiKey: apiKey,
		model:  model,
		// Filet de sécurité par tentative, aligné sur la plus longue
		// génération du service (180 s) : c'est le contexte de l'appelant
		// qui borne la durée totale. À 60 s, une réponse longue (CONOPS)
		// échouait systématiquement — lot H1 de l'audit « mission CONOPS ».
		http:    &http.Client{Timeout: 180 * time.Second},
		baseURL: baseURL,
		backoff: mistralBaseBackoff,
	}
}

type mistralTool struct {
	Type     string              `json:"type"`
	Function mistralToolFunction `json:"function"`
}

type mistralToolFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type mistralMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type mistralRequest struct {
	Model      string           `json:"model"`
	Messages   []mistralMessage `json:"messages"`
	Tools      []mistralTool    `json:"tools"`
	ToolChoice string           `json:"tool_choice,omitempty"`
}

type mistralToolCall struct {
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type mistralResponse struct {
	Choices []struct {
		Message struct {
			ToolCalls []mistralToolCall `json:"tool_calls"`
		} `json:"message"`
	} `json:"choices"`
}

type mistralErrorResponse struct {
	Message string `json:"message"`
	Error   *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func toMistralTool(spec ToolSpec) mistralTool {
	params := map[string]any{
		"type":       "object",
		"properties": spec.Properties,
	}
	if len(spec.Required) > 0 {
		params["required"] = spec.Required
	}
	return mistralTool{
		Type: "function",
		Function: mistralToolFunction{
			Name:        spec.Name,
			Description: spec.Description,
			Parameters:  params,
		},
	}
}

// call envoie une requête de chat avec un unique outil forcé (tool_choice
// "any") et renvoie les arguments JSON bruts de l'appel d'outil. Les
// erreurs transitoires (429, 5xx) sont retentées avec un backoff
// exponentiel, en respectant l'en-tête Retry-After si l'API le fournit.
func (c *mistralClient) call(ctx context.Context, systemPrompt, userContent string, spec ToolSpec) (json.RawMessage, error) {
	body, err := json.Marshal(mistralRequest{
		Model: c.model,
		Messages: []mistralMessage{
			{Role: "system", Content: systemPrompt},
			{Role: "user", Content: userContent},
		},
		Tools:      []mistralTool{toMistralTool(spec)},
		ToolChoice: "any",
	})
	if err != nil {
		return nil, fmt.Errorf("sérialisation de la requête Mistral : %w", err)
	}

	var lastErr error
	for attempt := 1; attempt <= mistralMaxAttempts; attempt++ {
		raw, retryAfter, retryable, err := c.doRequest(ctx, body, spec)
		if err == nil {
			return raw, nil
		}
		lastErr = err
		if !retryable || attempt == mistralMaxAttempts {
			break
		}

		wait := retryAfter
		if wait <= 0 {
			wait = c.backoff * time.Duration(1<<(attempt-1)) // base, 2x, 4x...
		}
		log.Printf("appel API Mistral : tentative %d/%d échouée (%v), nouvel essai dans %s", attempt, mistralMaxAttempts, err, wait)

		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait):
		}
	}
	return nil, lastErr
}

// doRequest effectue une unique tentative d'appel. retryable indique si
// l'erreur (le cas échéant) justifie une nouvelle tentative ; retryAfter
// est la durée d'attente suggérée par l'API (en-tête Retry-After), 0 si
// absente ou non applicable.
func (c *mistralClient) doRequest(ctx context.Context, body []byte, spec ToolSpec) (raw json.RawMessage, retryAfter time.Duration, retryable bool, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL, bytes.NewReader(body))
	if err != nil {
		return nil, 0, false, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.http.Do(req)
	if err != nil {
		return nil, 0, true, fmt.Errorf("appel API Mistral : %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, 0, true, fmt.Errorf("lecture de la réponse Mistral : %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		msg := string(respBody)
		var errResp mistralErrorResponse
		if json.Unmarshal(respBody, &errResp) == nil {
			switch {
			case errResp.Error != nil && errResp.Error.Message != "":
				msg = errResp.Error.Message
			case errResp.Message != "":
				msg = errResp.Message
			}
		}
		retryable := resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500
		callErr := fmt.Errorf("appel API Mistral : %s %s", resp.Status, msg)
		if resp.StatusCode == http.StatusTooManyRequests {
			// Enveloppe ErrRateLimited dès CETTE tentative (pas seulement à
			// l'abandon final) : call() propage lastErr tel quel une fois
			// les tentatives épuisées, donc l'envelopper ici suffit à ce
			// que errors.Is(finalErr, ErrRateLimited) fonctionne côté
			// appelant (router.go), sans dupliquer cette détection dans call().
			callErr = fmt.Errorf("%w : %s %s", ErrRateLimited, resp.Status, msg)
		}
		return nil, parseRetryAfter(resp.Header.Get("Retry-After")), retryable, callErr
	}

	var parsed mistralResponse
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return nil, 0, false, fmt.Errorf("parsing de la réponse Mistral : %w", err)
	}

	if len(parsed.Choices) > 0 {
		for _, tc := range parsed.Choices[0].Message.ToolCalls {
			if tc.Function.Name == spec.Name {
				return json.RawMessage(tc.Function.Arguments), 0, false, nil
			}
		}
	}
	return nil, 0, false, fmt.Errorf("Mistral n'a pas appelé l'outil %s", spec.Name)
}

func parseRetryAfter(header string) time.Duration {
	if header == "" {
		return 0
	}
	if seconds, err := strconv.Atoi(header); err == nil && seconds > 0 {
		return time.Duration(seconds) * time.Second
	}
	return 0
}

func (c *mistralClient) GenerateProcess(ctx context.Context, text, systemPrompt string) (*DraftProcess, error) {
	spec := extractProcessToolSpec()
	raw, err := c.call(ctx, systemPrompt, text, spec)
	if err != nil {
		return nil, err
	}
	var draft DraftProcess
	if err := json.Unmarshal(raw, &draft); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	draft.normalize()
	return &draft, nil
}

func (c *mistralClient) GenerateSpecifications(ctx context.Context, activities []ActivityRef, existingSpecifications []SpecRef, systemPrompt string) ([]DraftSpecification, error) {
	input, err := json.Marshal(specificationsRequest{Activities: activities, ExistingSpecifications: existingSpecifications})
	if err != nil {
		return nil, fmt.Errorf("sérialisation des activités : %w", err)
	}

	spec := proposeSpecificationsToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Specifications []DraftSpecification `json:"specifications"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	if result.Specifications == nil {
		result.Specifications = []DraftSpecification{}
	}
	return result.Specifications, nil
}

func (c *mistralClient) GeneratePainPointSolutions(ctx context.Context, painPoint PainPointContext, systemPrompt string) ([]DraftPainPointSolution, error) {
	input, err := json.Marshal(painPoint)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du point de friction : %w", err)
	}

	spec := proposePainPointSolutionsToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Solutions []DraftPainPointSolution `json:"solutions"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	if result.Solutions == nil {
		result.Solutions = []DraftPainPointSolution{}
	}
	return result.Solutions, nil
}

func (c *mistralClient) GeneratePainPointResolution(ctx context.Context, painPoint PainPointContext, chosen DraftPainPointSolution, systemPrompt string) (*PainPointResolution, error) {
	input, err := json.Marshal(struct {
		PainPoint PainPointContext       `json:"painPoint"`
		Solution  DraftPainPointSolution `json:"chosenSolution"`
	}{painPoint, chosen})
	if err != nil {
		return nil, fmt.Errorf("sérialisation de la solution choisie : %w", err)
	}

	spec := proposePainPointResolutionToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result PainPointResolution
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	if result.TestSteps == nil {
		result.TestSteps = []DraftTestStep{}
	}
	return &result, nil
}

func (c *mistralClient) GenerateVisionRefinement(ctx context.Context, productContext ProductVisionContext, systemPrompt string) (*DraftVisionRefinement, error) {
	input, err := json.Marshal(productContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du contexte produit : %w", err)
	}

	spec := refineProductVisionToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var draft DraftVisionRefinement
	if err := json.Unmarshal(raw, &draft); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	draft.normalize()
	return &draft, nil
}

func (c *mistralClient) GenerateKpiSuggestions(ctx context.Context, productContext ProductVisionContext, systemPrompt string) ([]DraftKpiSuggestion, error) {
	input, err := json.Marshal(productContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du contexte produit : %w", err)
	}

	spec := suggestProductKpisToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Kpis []DraftKpiSuggestion `json:"kpis"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	if result.Kpis == nil {
		result.Kpis = []DraftKpiSuggestion{}
	}
	return result.Kpis, nil
}

func (c *mistralClient) GenerateConopsScenarios(ctx context.Context, conopsContext ConopsScenarioContext, systemPrompt string) ([]DraftConopsScenario, error) {
	input, err := json.Marshal(conopsContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du contexte CONOPS : %w", err)
	}

	spec := proposeConopsScenariosToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Scenarios []DraftConopsScenario `json:"scenarios"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeConopsScenarios(result.Scenarios), nil
}

func (c *mistralClient) GenerateUserStories(ctx context.Context, specifications []UserStorySpecRef, systemPrompt string) ([]DraftUserStory, error) {
	input, err := json.Marshal(userStoriesRequest{Specifications: specifications})
	if err != nil {
		return nil, fmt.Errorf("sérialisation des spécifications : %w", err)
	}

	spec := proposeUserStoriesToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		UserStories []DraftUserStory `json:"userStories"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeUserStories(result.UserStories), nil
}

func (c *mistralClient) GenerateTestScenarios(ctx context.Context, specifications []SpecRef, userStories []UserStoryRef, systemPrompt string) ([]DraftTestScenario, error) {
	input, err := json.Marshal(testScenariosRequest{Specifications: specifications, UserStories: userStories})
	if err != nil {
		return nil, fmt.Errorf("sérialisation des spécifications : %w", err)
	}

	spec := proposeTestScenariosToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Scenarios []DraftTestScenario `json:"scenarios"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeTestScenarios(result.Scenarios), nil
}

func (c *mistralClient) ReviewConops(ctx context.Context, reviewContext ConopsReviewContext, systemPrompt string) ([]DraftConopsChallenge, error) {
	input, err := json.Marshal(reviewContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du contexte de revue : %w", err)
	}

	spec := reviewConopsToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Challenges []DraftConopsChallenge `json:"challenges"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeConopsChallenges(result.Challenges), nil
}

func (c *mistralClient) ProofreadConops(ctx context.Context, proofreadContext ConopsProofreadContext, systemPrompt string) ([]DraftConopsRemark, error) {
	input, err := json.Marshal(proofreadContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du document à relire : %w", err)
	}

	spec := proofreadConopsToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Remarks []DraftConopsRemark `json:"remarks"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeConopsRemarks(result.Remarks), nil
}

func (c *mistralClient) DraftConopsFields(ctx context.Context, draftContext ConopsDraftContext, systemPrompt string) ([]DraftConopsField, error) {
	input, err := json.Marshal(draftContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation des champs à rédiger : %w", err)
	}

	spec := draftConopsFieldsToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result struct {
		Fields []DraftConopsField `json:"fields"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeConopsFields(result.Fields), nil
}

func (c *mistralClient) ProposeTarget(ctx context.Context, targetContext TargetProposalContext, systemPrompt string) (*DraftTarget, error) {
	input, err := json.Marshal(targetContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation de la mission : %w", err)
	}

	spec := proposeTargetToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result DraftTarget
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeDraftTarget(&result), nil
}

func (c *mistralClient) ReadBrief(ctx context.Context, briefContext ConopsBriefContext, systemPrompt string) (*DraftBrief, error) {
	input, err := json.Marshal(briefContext)
	if err != nil {
		return nil, fmt.Errorf("sérialisation du brief : %w", err)
	}

	spec := readBriefToolSpec()
	raw, err := c.call(ctx, systemPrompt, string(input), spec)
	if err != nil {
		return nil, err
	}
	var result DraftBrief
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("parsing des arguments de l'outil : %w", err)
	}
	return normalizeDraftBrief(&result), nil
}
