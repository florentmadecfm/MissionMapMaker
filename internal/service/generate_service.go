package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"pulse-missionmap/internal/llm"
)

// generateTimeout borne la durée totale d'un appel de génération (y compris
// les tentatives de retry du client LLM sous-jacent), indépendamment du
// fournisseur actif. Sans cette limite, une boucle de retry (ex. Mistral :
// jusqu'à 4 tentatives) combinée au timeout HTTP client par tentative
// pourrait bloquer la requête plusieurs minutes.
const generateTimeout = 90 * time.Second

// Limites de taille des entrées envoyées au LLM : défense en profondeur pour
// éviter d'envoyer par erreur (ou par abus) une requête disproportionnée à
// un fournisseur externe, ce qui coûte du temps, des tokens et augmente le
// risque de nouvelles limites de débit (cf. incident 429 Mistral).
const (
	maxTextLength    = 20000
	maxActivityRefs  = 300
	maxSpecRefs      = 300
	maxUserStoryRefs = 300
)

// longGenerateTimeout remplace generateTimeout pour les générations dont la
// réponse est volumineuse : User Stories et tests (récit + scénarios
// Gherkin + critères), mais aussi la carte d'une mission et tout le CONOPS
// (brief, Cible, scénarios, revue, champs, relecture — jusqu'à 16 000
// jetons en sortie). Lot H1 de l'audit « mission CONOPS » : à 90 s, une
// réponse longue d'un modèle lent était coupée et la préparation échouait.
const longGenerateTimeout = 180 * time.Second

// GenerateService encapsule le générateur LLM utilisé pour la génération
// assistée. Il est mutable (protégé par un mutex) car le fournisseur, la
// clé API, l'URL de base et les prompts ("skills") peuvent être configurés
// après le démarrage du serveur, depuis l'écran Paramètres de l'interface
// (voir internal/api et internal/config).
type GenerateService struct {
	mu        sync.RWMutex
	generator llm.Generator // nil si aucun fournisseur n'est configuré
	provider  llm.Provider
	model     string
	baseURL   string

	// promptProcess/promptSpec/promptTestScenario ("Skills" — la méthode
	// détaillée) et promptProcessContext/promptSpecContext/
	// promptTestScenarioContext ("Prompts" — contexte et objectif de la
	// tâche) surchargent chacun un texte par défaut (llm.Default*Prompt /
	// llm.Default*ContextPrompt) — vide = texte par défaut. Le système
	// final envoyé au LLM concatène les deux (voir effectiveSystemPrompt).
	// Ni le modèle ni le fournisseur ne les mettent à zéro : contrairement
	// à la clé API, ce ne sont pas des secrets propres à une session, ils
	// restent actifs quel que soit le fournisseur choisi.
	promptProcess             string
	promptProcessContext      string
	promptSpec                string
	promptSpecContext         string
	promptTestScenario        string
	promptTestScenarioContext string
	// promptPainPointSolutions/promptPainPointSolutionsContext (ADR-067) :
	// 4e paire personnalisable, même patron que les 3 ci-dessus. La 2e
	// étape du flux (GeneratePainPointResolution) reste volontairement
	// fixe — voir le commentaire sur DefaultPainPointResolutionPrompt,
	// prompts.go.
	promptPainPointSolutions        string
	promptPainPointSolutionsContext string
	// promptVisionRefinement/promptVisionRefinementContext et
	// promptKpiSuggestions/promptKpiSuggestionsContext (Phase 2 du plan
	// Produit/Vision/KPI) : 6e et 7e paires personnalisables, même patron
	// que les précédentes.
	promptVisionRefinement        string
	promptVisionRefinementContext string
	promptKpiSuggestions          string
	promptKpiSuggestionsContext   string
	// promptUserStory/promptUserStoryContext : 8e paire personnalisable —
	// traduction des SSS en User Stories Gherkin (GenerateUserStories).
	promptUserStory        string
	promptUserStoryContext string
	// promptConopsScenarios/promptConopsScenariosContext : 9e paire —
	// scénarios opérationnels du CONOPS (GenerateConopsScenarios).
	promptConopsScenarios        string
	promptConopsScenariosContext string
	promptConopsReview           string
	promptConopsReviewContext    string
	promptConopsProofread        string
	promptConopsProofreadContext string
	promptConopsDraft            string
	promptConopsDraftContext     string
	promptConopsTarget           string
	promptConopsTargetContext    string
	promptConopsBrief            string
	promptConopsBriefContext     string
}

// PromptInfo est le texte actuellement utilisé pour un skill ou un prompt
// donné (le texte personnalisé s'il existe, sinon le texte par défaut) et
// son état "personnalisé" — pour affichage dans l'écran Paramètres.
type PromptInfo struct {
	Value      string
	Customized bool
}

func resolvePrompt(override, def string) PromptInfo {
	if override != "" {
		return PromptInfo{Value: override, Customized: true}
	}
	return PromptInfo{Value: def, Customized: false}
}

// PromptOverrides regroupe les 6 champs personnalisables passés à
// SetPrompts — un struct plutôt que 6 paramètres positionnels, pour rester
// lisible côté appelants (router.go, main.go).
type PromptOverrides struct {
	Process              string
	ProcessContext       string
	Specification        string
	SpecificationContext string
	TestScenario         string
	TestScenarioContext  string
	// PainPointSolutions/PainPointSolutionsContext (ADR-067) : 4e paire
	// personnalisable, voir le champ correspondant sur GenerateService.
	PainPointSolutions        string
	PainPointSolutionsContext string
	// VisionRefinement/VisionRefinementContext et KpiSuggestions/
	// KpiSuggestionsContext (Phase 2 du plan Produit/Vision/KPI) : 6e et 7e
	// paires personnalisables, voir les champs correspondants sur
	// GenerateService.
	VisionRefinement        string
	VisionRefinementContext string
	KpiSuggestions          string
	KpiSuggestionsContext   string
	// UserStory/UserStoryContext : 8e paire personnalisable, voir les
	// champs correspondants sur GenerateService.
	UserStory        string
	UserStoryContext string
	// ConopsScenarios/ConopsScenariosContext : 9e paire personnalisable.
	ConopsScenarios        string
	ConopsScenariosContext string
	ConopsReview           string
	ConopsReviewContext    string
	ConopsProofread        string
	ConopsProofreadContext string
	ConopsDraft            string
	ConopsDraftContext     string
	ConopsTarget           string
	ConopsTargetContext    string
	ConopsBrief            string
	ConopsBriefContext     string
}

// PromptSet est l'état actuel (texte effectif + personnalisé ou non) des 4
// paires prompt/skill, pour l'écran Paramètres.
type PromptSet struct {
	Process                   PromptInfo
	ProcessContext            PromptInfo
	Specification             PromptInfo
	SpecificationContext      PromptInfo
	TestScenario              PromptInfo
	TestScenarioContext       PromptInfo
	PainPointSolutions        PromptInfo
	PainPointSolutionsContext PromptInfo
	VisionRefinement          PromptInfo
	VisionRefinementContext   PromptInfo
	KpiSuggestions            PromptInfo
	KpiSuggestionsContext     PromptInfo
	UserStory                 PromptInfo
	UserStoryContext          PromptInfo
	ConopsScenarios           PromptInfo
	ConopsScenariosContext    PromptInfo
	ConopsReview              PromptInfo
	ConopsReviewContext       PromptInfo
	ConopsProofread           PromptInfo
	ConopsProofreadContext    PromptInfo
	ConopsDraft               PromptInfo
	ConopsDraftContext        PromptInfo
	ConopsTarget              PromptInfo
	ConopsTargetContext       PromptInfo
	ConopsBrief               PromptInfo
	ConopsBriefContext        PromptInfo
}

// effectiveSystemPrompt concatène la couche "Prompt" (contexte + objectif)
// et la couche "Skill" (méthode) d'une même tâche : c'est ce texte, et non
// le skill seul, qui est envoyé comme message système au LLM.
func effectiveSystemPrompt(context, skill PromptInfo) string {
	return context.Value + "\n\n" + skill.Value
}

func NewGenerateService(generator llm.Generator, provider llm.Provider, model, baseURL string) *GenerateService {
	return &GenerateService{generator: generator, provider: provider, model: model, baseURL: baseURL}
}

// Configured indique si un fournisseur est actuellement actif.
func (s *GenerateService) Configured() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.generator != nil
}

func (s *GenerateService) Provider() llm.Provider {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.provider
}

func (s *GenerateService) Model() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.model
}

func (s *GenerateService) BaseURL() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.baseURL
}

// SetProvider remplace le générateur actif par un nouveau, construit pour
// le fournisseur, la clé et l'URL de base fournis. model="" utilise le
// modèle par défaut du fournisseur ; baseURL="" utilise l'URL par défaut.
func (s *GenerateService) SetProvider(provider llm.Provider, apiKey, model, baseURL string) error {
	generator, err := llm.NewGenerator(provider, llm.GeneratorOptions{APIKey: apiKey, Model: model, BaseURL: baseURL})
	if err != nil {
		return err
	}
	if model == "" {
		model = provider.DefaultModel()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.generator = generator
	s.provider = provider
	s.model = model
	s.baseURL = baseURL
	return nil
}

// ClearProvider désactive la génération assistée (retour au mode manuel).
func (s *GenerateService) ClearProvider() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.generator = nil
	s.baseURL = ""
}

func (s *GenerateService) currentGenerator() llm.Generator {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.generator
}

// SetPrompts surcharge le texte des 4 skills et des 4 prompts (contexte)
// de génération assistée — une valeur vide revient au texte par défaut
// correspondant. N'affecte pas le générateur actif (contrairement à
// SetProvider) : prompts et skills sont indépendants du fournisseur/de la
// clé configurés.
func (s *GenerateService) SetPrompts(overrides PromptOverrides) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.promptProcess = overrides.Process
	s.promptProcessContext = overrides.ProcessContext
	s.promptSpec = overrides.Specification
	s.promptSpecContext = overrides.SpecificationContext
	s.promptTestScenario = overrides.TestScenario
	s.promptTestScenarioContext = overrides.TestScenarioContext
	s.promptPainPointSolutions = overrides.PainPointSolutions
	s.promptPainPointSolutionsContext = overrides.PainPointSolutionsContext
	s.promptVisionRefinement = overrides.VisionRefinement
	s.promptVisionRefinementContext = overrides.VisionRefinementContext
	s.promptKpiSuggestions = overrides.KpiSuggestions
	s.promptKpiSuggestionsContext = overrides.KpiSuggestionsContext
	s.promptUserStory = overrides.UserStory
	s.promptUserStoryContext = overrides.UserStoryContext
	s.promptConopsScenarios = overrides.ConopsScenarios
	s.promptConopsScenariosContext = overrides.ConopsScenariosContext
	s.promptConopsReview = overrides.ConopsReview
	s.promptConopsReviewContext = overrides.ConopsReviewContext
	s.promptConopsProofread = overrides.ConopsProofread
	s.promptConopsProofreadContext = overrides.ConopsProofreadContext
	s.promptConopsDraft = overrides.ConopsDraft
	s.promptConopsDraftContext = overrides.ConopsDraftContext
	s.promptConopsTarget = overrides.ConopsTarget
	s.promptConopsTargetContext = overrides.ConopsTargetContext
	s.promptConopsBrief = overrides.ConopsBrief
	s.promptConopsBriefContext = overrides.ConopsBriefContext
}

// Prompts renvoie l'état actuel (texte effectif + personnalisé ou non) des
// 4 skills et des 4 prompts, pour l'écran Paramètres.
func (s *GenerateService) Prompts() PromptSet {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return PromptSet{
		Process:                   resolvePrompt(s.promptProcess, llm.DefaultProcessPrompt),
		ProcessContext:            resolvePrompt(s.promptProcessContext, llm.DefaultProcessContextPrompt),
		Specification:             resolvePrompt(s.promptSpec, llm.DefaultSpecPrompt),
		SpecificationContext:      resolvePrompt(s.promptSpecContext, llm.DefaultSpecContextPrompt),
		TestScenario:              resolvePrompt(s.promptTestScenario, llm.DefaultTestScenarioPrompt),
		TestScenarioContext:       resolvePrompt(s.promptTestScenarioContext, llm.DefaultTestScenarioContextPrompt),
		PainPointSolutions:        resolvePrompt(s.promptPainPointSolutions, llm.DefaultPainPointSolutionsPrompt),
		PainPointSolutionsContext: resolvePrompt(s.promptPainPointSolutionsContext, llm.DefaultPainPointSolutionsContextPrompt),
		VisionRefinement:          resolvePrompt(s.promptVisionRefinement, llm.DefaultVisionRefinementPrompt),
		VisionRefinementContext:   resolvePrompt(s.promptVisionRefinementContext, llm.DefaultVisionRefinementContextPrompt),
		KpiSuggestions:            resolvePrompt(s.promptKpiSuggestions, llm.DefaultKpiSuggestionsPrompt),
		KpiSuggestionsContext:     resolvePrompt(s.promptKpiSuggestionsContext, llm.DefaultKpiSuggestionsContextPrompt),
		UserStory:                 resolvePrompt(s.promptUserStory, llm.DefaultUserStoryPrompt),
		UserStoryContext:          resolvePrompt(s.promptUserStoryContext, llm.DefaultUserStoryContextPrompt),
		ConopsScenarios:           resolvePrompt(s.promptConopsScenarios, llm.DefaultConopsScenariosPrompt),
		ConopsScenariosContext:    resolvePrompt(s.promptConopsScenariosContext, llm.DefaultConopsScenariosContextPrompt),
		ConopsReview:              resolvePrompt(s.promptConopsReview, llm.DefaultConopsReviewPrompt),
		ConopsReviewContext:       resolvePrompt(s.promptConopsReviewContext, llm.DefaultConopsReviewContextPrompt),
		ConopsProofread:           resolvePrompt(s.promptConopsProofread, llm.DefaultConopsProofreadPrompt),
		ConopsProofreadContext:    resolvePrompt(s.promptConopsProofreadContext, llm.DefaultConopsProofreadContextPrompt),
		ConopsDraft:               resolvePrompt(s.promptConopsDraft, llm.DefaultConopsDraftPrompt),
		ConopsDraftContext:        resolvePrompt(s.promptConopsDraftContext, llm.DefaultConopsDraftContextPrompt),
		ConopsTarget:              resolvePrompt(s.promptConopsTarget, llm.DefaultConopsTargetPrompt),
		ConopsTargetContext:       resolvePrompt(s.promptConopsTargetContext, llm.DefaultConopsTargetContextPrompt),
		ConopsBrief:               resolvePrompt(s.promptConopsBrief, llm.DefaultConopsBriefPrompt),
		ConopsBriefContext:        resolvePrompt(s.promptConopsBriefContext, llm.DefaultConopsBriefContextPrompt),
	}
}

func (s *GenerateService) Generate(ctx context.Context, text string) (*llm.DraftProcess, error) {
	if strings.TrimSpace(text) == "" {
		return nil, errEmptyText
	}
	if len(text) > maxTextLength {
		return nil, errTextTooLong
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	return generator.GenerateProcess(ctx, text, effectiveSystemPrompt(prompts.ProcessContext, prompts.Process))
}

func (s *GenerateService) GenerateSpecifications(ctx context.Context, activities []llm.ActivityRef, existingSpecifications []llm.SpecRef) ([]llm.DraftSpecification, error) {
	if len(activities) == 0 {
		return nil, errNoActivities
	}
	if len(activities) > maxActivityRefs {
		return nil, errTooManyActivities
	}
	if len(existingSpecifications) > maxSpecRefs {
		return nil, errTooManySpecifications
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	return generator.GenerateSpecifications(ctx, activities, existingSpecifications, effectiveSystemPrompt(prompts.SpecificationContext, prompts.Specification))
}

// GenerateUserStories traduit des spécifications en User Stories Gherkin
// (récit, scénario nominal, cas limites, critères d'acceptation).
func (s *GenerateService) GenerateUserStories(ctx context.Context, specifications []llm.UserStorySpecRef) ([]llm.DraftUserStory, error) {
	if len(specifications) == 0 {
		return nil, errNoSpecifications
	}
	if len(specifications) > maxSpecRefs {
		return nil, errTooManySpecifications
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	return generator.GenerateUserStories(ctx, specifications, effectiveSystemPrompt(prompts.UserStoryContext, prompts.UserStory))
}

// GenerateTestScenarios propose des tests pour chaque spécification et,
// si userStories est fourni, pour chacune de ces User Stories.
func (s *GenerateService) GenerateTestScenarios(ctx context.Context, specifications []llm.SpecRef, userStories []llm.UserStoryRef) ([]llm.DraftTestScenario, error) {
	if len(specifications) == 0 {
		return nil, errNoSpecifications
	}
	if len(specifications) > maxSpecRefs {
		return nil, errTooManySpecifications
	}
	if len(userStories) > maxUserStoryRefs {
		return nil, errTooManyUserStories
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	return generator.GenerateTestScenarios(ctx, specifications, userStories, effectiveSystemPrompt(prompts.TestScenarioContext, prompts.TestScenario))
}

// GeneratePainPointSolutions (ADR-066/ADR-067) résout un éventuel override
// de prompt/skill via s.Prompts(), comme Generate/GenerateSpecifications/
// GenerateTestScenarios ci-dessus.
func (s *GenerateService) GeneratePainPointSolutions(ctx context.Context, painPoint llm.PainPointContext) ([]llm.DraftPainPointSolution, error) {
	if strings.TrimSpace(painPoint.PainPointText) == "" {
		return nil, errEmptyPainPoint
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	return generator.GeneratePainPointSolutions(ctx, painPoint, effectiveSystemPrompt(prompts.PainPointSolutionsContext, prompts.PainPointSolutions))
}

// GeneratePainPointResolution (ADR-066) : 2e étape, toujours fixe (voir le
// commentaire sur DefaultPainPointResolutionPrompt, prompts.go).
func (s *GenerateService) GeneratePainPointResolution(ctx context.Context, painPoint llm.PainPointContext, chosen llm.DraftPainPointSolution) (*llm.PainPointResolution, error) {
	if strings.TrimSpace(painPoint.PainPointText) == "" {
		return nil, errEmptyPainPoint
	}
	if strings.TrimSpace(chosen.Description) == "" {
		return nil, errEmptySolution
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	return generator.GeneratePainPointResolution(ctx, painPoint, chosen, llm.DefaultPainPointResolutionPrompt)
}

// GenerateVisionRefinement (Phase 2 du plan Produit/Vision/KPI) affine le
// brouillon de vision produit (vision, différenciateurs, piliers, tous
// éventuellement incomplets) fourni par productContext.
func (s *GenerateService) GenerateVisionRefinement(ctx context.Context, productContext llm.ProductVisionContext) (*llm.DraftVisionRefinement, error) {
	if strings.TrimSpace(productContext.VisionStatement) == "" && len(productContext.Differentiators) == 0 && len(productContext.Pillars) == 0 {
		return nil, errEmptyProductContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	return generator.GenerateVisionRefinement(ctx, productContext, effectiveSystemPrompt(prompts.VisionRefinementContext, prompts.VisionRefinement))
}

// GenerateKpiSuggestions (Phase 2 du plan Produit/Vision/KPI) propose des
// KPI à partir de la vision/des piliers déjà définis (productContext).
func (s *GenerateService) GenerateKpiSuggestions(ctx context.Context, productContext llm.ProductVisionContext) ([]llm.DraftKpiSuggestion, error) {
	if !productContext.HasContent() {
		return nil, errEmptyProductContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	return generator.GenerateKpiSuggestions(ctx, productContext, effectiveSystemPrompt(prompts.KpiSuggestionsContext, prompts.KpiSuggestions))
}

// GenerateConopsScenarios propose les scénarios opérationnels du CONOPS
// d'un produit à partir des activités Cible de ses missions.
func (s *GenerateService) GenerateConopsScenarios(ctx context.Context, conopsContext llm.ConopsScenarioContext) ([]llm.DraftConopsScenario, error) {
	hasActivity := false
	for _, m := range conopsContext.Missions {
		if len(m.Activities) > 0 {
			hasActivity = true
			break
		}
	}
	if !hasActivity {
		return nil, errEmptyConopsContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	return generator.GenerateConopsScenarios(ctx, conopsContext, effectiveSystemPrompt(prompts.ConopsScenariosContext, prompts.ConopsScenarios))
}

// ReviewConops mène la revue contradictoire du CONOPS d'un produit : il
// faut au moins un scénario retenu à éprouver.
func (s *GenerateService) ReviewConops(ctx context.Context, reviewContext llm.ConopsReviewContext) ([]llm.DraftConopsChallenge, error) {
	if len(reviewContext.Scenarios) == 0 {
		return nil, errEmptyReviewContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	return generator.ReviewConops(ctx, reviewContext, effectiveSystemPrompt(prompts.ConopsReviewContext, prompts.ConopsReview))
}

// ProofreadConops relit le document CONOPS (texte par section) : il faut
// au moins une section rédigée. Les remarques qui visent une section
// absente de l'entrée sont écartées (elles ne pourraient être rattachées
// à aucun commentaire).
func (s *GenerateService) ProofreadConops(ctx context.Context, proofreadContext llm.ConopsProofreadContext) ([]llm.DraftConopsRemark, error) {
	known := map[string]bool{}
	for _, section := range proofreadContext.Sections {
		if strings.TrimSpace(section.Text) != "" {
			known[section.ID] = true
		}
	}
	if len(known) == 0 {
		return nil, errEmptyProofreadContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	remarks, err := generator.ProofreadConops(ctx, proofreadContext, effectiveSystemPrompt(prompts.ConopsProofreadContext, prompts.ConopsProofread))
	if err != nil {
		return nil, err
	}
	kept := make([]llm.DraftConopsRemark, 0, len(remarks))
	for _, r := range remarks {
		if known[r.Section] && strings.TrimSpace(r.Remark) != "" {
			kept = append(kept, r)
		}
	}
	return kept, nil
}

// DraftConopsFields rédige le premier jet des champs demandés (lot G1).
// Une réponse est gardée seulement pour un champ demandé, une seule fois,
// et non vide (texte pour un champ rédigé, éléments pour une liste).
func (s *GenerateService) DraftConopsFields(ctx context.Context, draftContext llm.ConopsDraftContext) ([]llm.DraftConopsField, error) {
	asked := map[string]bool{}
	for _, f := range draftContext.Fields {
		if strings.TrimSpace(f.Key) != "" {
			asked[f.Key] = f.List
		}
	}
	if len(asked) == 0 {
		return nil, errEmptyDraftRequest
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	drafts, err := generator.DraftConopsFields(ctx, draftContext, effectiveSystemPrompt(prompts.ConopsDraftContext, prompts.ConopsDraft))
	if err != nil {
		return nil, err
	}
	kept := make([]llm.DraftConopsField, 0, len(drafts))
	seen := map[string]bool{}
	for _, d := range drafts {
		list, ok := asked[d.Key]
		if !ok || seen[d.Key] {
			continue
		}
		if list {
			items := make([]string, 0, len(d.Items))
			for _, it := range d.Items {
				if strings.TrimSpace(it) != "" {
					items = append(items, strings.TrimSpace(it))
				}
			}
			if len(items) == 0 {
				continue
			}
			d = llm.DraftConopsField{Key: d.Key, Items: items}
		} else {
			if strings.TrimSpace(d.Text) == "" {
				continue
			}
			d = llm.DraftConopsField{Key: d.Key, Text: strings.TrimSpace(d.Text)}
		}
		seen[d.Key] = true
		kept = append(kept, d)
	}
	return kept, nil
}

// ProposeTarget propose la Cible d'une mission (lot G2) : il faut au moins
// une activité dans son Actuel. Une activité sans nom, acteur ou phase, et
// un échange sans extrémités, sont écartés.
func (s *GenerateService) ProposeTarget(ctx context.Context, targetContext llm.TargetProposalContext) (*llm.DraftTarget, error) {
	if len(targetContext.Mission.Activities) == 0 {
		return nil, errEmptyTargetContext
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	draft, err := generator.ProposeTarget(ctx, targetContext, effectiveSystemPrompt(prompts.ConopsTargetContext, prompts.ConopsTarget))
	if err != nil {
		return nil, err
	}
	if draft == nil {
		draft = &llm.DraftTarget{}
	}
	activities := make([]llm.DraftTargetActivity, 0, len(draft.Activities))
	for _, a := range draft.Activities {
		if strings.TrimSpace(a.Name) != "" && strings.TrimSpace(a.Actor) != "" && strings.TrimSpace(a.Phase) != "" {
			activities = append(activities, a)
		}
	}
	interactions := make([]llm.DraftTargetInteraction, 0, len(draft.Interactions))
	for _, i := range draft.Interactions {
		if strings.TrimSpace(i.From) != "" && strings.TrimSpace(i.To) != "" {
			interactions = append(interactions, i)
		}
	}
	newActors := make([]llm.TargetActor, 0, len(draft.NewActors))
	for _, a := range draft.NewActors {
		if strings.TrimSpace(a.Name) != "" {
			newActors = append(newActors, a)
		}
	}
	return &llm.DraftTarget{Activities: activities, Interactions: interactions, NewActors: newActors, Summary: strings.TrimSpace(draft.Summary)}, nil
}

// ReadBrief tire du brief le cadrage et les missions (lot G3). Brief vide
// ou trop long refusé ; missions sans nom ou sans description, hypothèses
// sans texte et irritants incomplets écartés ; champs nettoyés.
func (s *GenerateService) ReadBrief(ctx context.Context, briefContext llm.ConopsBriefContext) (*llm.DraftBrief, error) {
	if strings.TrimSpace(briefContext.Brief) == "" {
		return nil, errEmptyBrief
	}
	if len(briefContext.Brief) > maxTextLength {
		return nil, errTextTooLong
	}
	generator := s.currentGenerator()
	if generator == nil {
		return nil, llm.ErrNotConfigured
	}
	prompts := s.Prompts()
	ctx, cancel := context.WithTimeout(ctx, longGenerateTimeout)
	defer cancel()
	d, err := generator.ReadBrief(ctx, briefContext, effectiveSystemPrompt(prompts.ConopsBriefContext, prompts.ConopsBrief))
	if err != nil {
		return nil, err
	}
	if d == nil {
		d = &llm.DraftBrief{}
	}
	out := &llm.DraftBrief{
		Problem:          strings.TrimSpace(d.Problem),
		Exclusions:       strings.TrimSpace(d.Exclusions),
		Limitations:      strings.TrimSpace(d.Limitations),
		ChangeReasons:    strings.TrimSpace(d.ChangeReasons),
		ChangePriorities: strings.TrimSpace(d.ChangePriorities),
		Hypotheses:       []llm.DraftBriefHypothesis{},
		Missions:         []llm.DraftBriefMission{},
		Evidence:         []llm.DraftBriefEvidence{},
	}
	for _, e := range d.Evidence {
		if strings.TrimSpace(e.Field) != "" && strings.TrimSpace(e.Quote) != "" {
			out.Evidence = append(out.Evidence, llm.DraftBriefEvidence{Field: strings.TrimSpace(e.Field), Quote: strings.TrimSpace(e.Quote)})
		}
	}
	for _, h := range d.Hypotheses {
		if strings.TrimSpace(h.Text) != "" {
			out.Hypotheses = append(out.Hypotheses, h)
		}
	}
	for _, m := range d.Missions {
		if strings.TrimSpace(m.Name) == "" || strings.TrimSpace(m.Description) == "" {
			continue
		}
		pains := []llm.DraftBriefPainPoint{}
		for _, p := range m.PainPoints {
			if strings.TrimSpace(p.Activity) != "" && strings.TrimSpace(p.Text) != "" {
				pains = append(pains, p)
			}
		}
		out.Missions = append(out.Missions, llm.DraftBriefMission{Name: strings.TrimSpace(m.Name), Description: strings.TrimSpace(m.Description), PainPoints: pains})
	}
	return out, nil
}

var errEmptyBrief = &validationError{"brief vide : collez ou importez un texte (note, compte rendu, cahier des charges)"}

var errEmptyTargetContext = &validationError{"mission sans activité : décrivez d'abord son état Actuel (étape 2, Cartographier)"}

var errEmptyDraftRequest = &validationError{"aucun champ à rédiger"}

var errEmptyProofreadContext = &validationError{"document vide : rédigez au moins une section avant de le faire relire"}

var errEmptyReviewContext = &validationError{"aucun scénario retenu à éprouver : rédigez au moins un scénario opérationnel (étape 3)"}

var errEmptyConopsContext = &validationError{"aucune activité Cible dans les missions du produit : décrivez au moins une mission avec sa Cible"}

var errEmptyText = &validationError{"le texte à analyser est vide"}
var errNoActivities = &validationError{"aucune activité à traiter"}
var errNoSpecifications = &validationError{"aucune spécification à traiter"}
var errEmptyPainPoint = &validationError{"le point de friction est vide"}
var errEmptySolution = &validationError{"la solution choisie est vide"}
var errEmptyProductContext = &validationError{"aucune vision, différenciateur ou pilier à traiter"}
var errTextTooLong = &validationError{fmt.Sprintf("le texte dépasse la longueur maximale autorisée (%d caractères)", maxTextLength)}
var errTooManyActivities = &validationError{fmt.Sprintf("trop d'activités à traiter en une seule fois (maximum %d)", maxActivityRefs)}
var errTooManySpecifications = &validationError{fmt.Sprintf("trop de spécifications à traiter en une seule fois (maximum %d)", maxSpecRefs)}
var errTooManyUserStories = &validationError{fmt.Sprintf("trop de User Stories à traiter en une seule fois (maximum %d)", maxUserStoryRefs)}

type validationError struct{ msg string }

func (e *validationError) Error() string { return e.msg }

// IsValidation dit si l'erreur vient d'une demande invalide (texte vide,
// rien à traiter, trop long…) plutôt que du fournisseur : l'API répond
// alors 400, pas 502 — passe « code mort et couverture » (constaté au
// lot F3 : une demande invalide passait pour une panne du fournisseur).
func IsValidation(err error) bool {
	var v *validationError
	return errors.As(err, &v)
}
