package service

import (
	"context"
	"errors"
	"strings"
	"testing"

	"pulse-missionmap/internal/llm"
)

// stubGenerator est un llm.Generator minimal pour tester GenerateService sans
// dépendre d'un fournisseur réel.
type stubGenerator struct{}

func (stubGenerator) GenerateProcess(ctx context.Context, text, systemPrompt string) (*llm.DraftProcess, error) {
	return &llm.DraftProcess{}, nil
}

func (stubGenerator) GenerateSpecifications(ctx context.Context, activities []llm.ActivityRef, existingSpecifications []llm.SpecRef, systemPrompt string) ([]llm.DraftSpecification, error) {
	return nil, nil
}

func (stubGenerator) GenerateTestScenarios(ctx context.Context, specifications []llm.SpecRef, userStories []llm.UserStoryRef, systemPrompt string) ([]llm.DraftTestScenario, error) {
	return nil, nil
}

func (stubGenerator) GenerateUserStories(ctx context.Context, specifications []llm.UserStorySpecRef, systemPrompt string) ([]llm.DraftUserStory, error) {
	return nil, nil
}

func (stubGenerator) GeneratePainPointSolutions(ctx context.Context, painPoint llm.PainPointContext, systemPrompt string) ([]llm.DraftPainPointSolution, error) {
	return nil, nil
}

func (stubGenerator) GeneratePainPointResolution(ctx context.Context, painPoint llm.PainPointContext, chosen llm.DraftPainPointSolution, systemPrompt string) (*llm.PainPointResolution, error) {
	return &llm.PainPointResolution{}, nil
}

func (stubGenerator) GenerateVisionRefinement(ctx context.Context, productContext llm.ProductVisionContext, systemPrompt string) (*llm.DraftVisionRefinement, error) {
	return &llm.DraftVisionRefinement{}, nil
}

func (stubGenerator) GenerateKpiSuggestions(ctx context.Context, productContext llm.ProductVisionContext, systemPrompt string) ([]llm.DraftKpiSuggestion, error) {
	return nil, nil
}

func (stubGenerator) GenerateConopsScenarios(ctx context.Context, conopsContext llm.ConopsScenarioContext, systemPrompt string) ([]llm.DraftConopsScenario, error) {
	return nil, nil
}

func (stubGenerator) ReviewConops(ctx context.Context, reviewContext llm.ConopsReviewContext, systemPrompt string) ([]llm.DraftConopsChallenge, error) {
	return nil, nil
}

func (stubGenerator) ProofreadConops(ctx context.Context, proofreadContext llm.ConopsProofreadContext, systemPrompt string) ([]llm.DraftConopsRemark, error) {
	return nil, nil
}

func (stubGenerator) DraftConopsFields(ctx context.Context, draftContext llm.ConopsDraftContext, systemPrompt string) ([]llm.DraftConopsField, error) {
	return nil, nil
}

func (stubGenerator) ProposeTarget(ctx context.Context, targetContext llm.TargetProposalContext, systemPrompt string) (*llm.DraftTarget, error) {
	return nil, nil
}

func (stubGenerator) ReadBrief(ctx context.Context, briefContext llm.ConopsBriefContext, systemPrompt string) (*llm.DraftBrief, error) {
	return nil, nil
}

func TestGenerate_RejectsTextTooLong(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.Generate(context.Background(), strings.Repeat("a", maxTextLength+1))
	if err != errTextTooLong {
		t.Fatalf("expected errTextTooLong, got %v", err)
	}
}

func TestGenerate_AcceptsTextAtLimit(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.Generate(context.Background(), strings.Repeat("a", maxTextLength))
	if err != nil {
		t.Fatalf("expected no error at the limit, got %v", err)
	}
}

func TestGenerateSpecifications_RejectsTooManyActivities(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := make([]llm.ActivityRef, maxActivityRefs+1)
	_, err := s.GenerateSpecifications(context.Background(), refs, nil)
	if err != errTooManyActivities {
		t.Fatalf("expected errTooManyActivities, got %v", err)
	}
}

func TestGenerateSpecifications_AcceptsCountAtLimit(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := make([]llm.ActivityRef, maxActivityRefs)
	_, err := s.GenerateSpecifications(context.Background(), refs, nil)
	if err != nil {
		t.Fatalf("expected no error at the limit, got %v", err)
	}
}

func TestGenerateSpecifications_RejectsTooManyExistingSpecifications(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := []llm.ActivityRef{{Name: "a", ActorName: "b"}}
	existing := make([]llm.SpecRef, maxSpecRefs+1)
	_, err := s.GenerateSpecifications(context.Background(), refs, existing)
	if err != errTooManySpecifications {
		t.Fatalf("expected errTooManySpecifications, got %v", err)
	}
}

// Les spécifications déjà rédigées du produit (existingSpecifications)
// doivent atteindre le Generator inchangées — c'est ce contexte qui lui
// permet de proposer une révision (DraftSpecification.RevisesCode) plutôt
// qu'un doublon pour une activité qui en recoupe une déjà écrite.
func TestGenerateSpecifications_ForwardsExistingSpecifications(t *testing.T) {
	gen := &recordingGenerator{}
	s := NewGenerateService(gen, llm.ProviderMistral, "m", "")
	existing := []llm.SpecRef{{Code: "SSS-001", Text: "Texte existant."}}
	if _, err := s.GenerateSpecifications(context.Background(), []llm.ActivityRef{{Name: "a", ActorName: "b"}}, existing); err != nil {
		t.Fatalf("GenerateSpecifications: %v", err)
	}
	if len(gen.lastExistingSpecifications) != 1 || gen.lastExistingSpecifications[0] != existing[0] {
		t.Fatalf("expected existingSpecifications %v to reach the generator unchanged, got %v", existing, gen.lastExistingSpecifications)
	}
}

func TestGenerate_NotConfiguredWithoutGenerator(t *testing.T) {
	s := NewGenerateService(nil, "", "", "")
	_, err := s.Generate(context.Background(), "un texte valide")
	if err != llm.ErrNotConfigured {
		t.Fatalf("expected llm.ErrNotConfigured, got %v", err)
	}
}

func TestGenerateTestScenarios_RejectsEmpty(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.GenerateTestScenarios(context.Background(), nil, nil)
	if err != errNoSpecifications {
		t.Fatalf("expected errNoSpecifications, got %v", err)
	}
}

func TestGenerateTestScenarios_RejectsTooManySpecifications(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := make([]llm.SpecRef, maxSpecRefs+1)
	_, err := s.GenerateTestScenarios(context.Background(), refs, nil)
	if err != errTooManySpecifications {
		t.Fatalf("expected errTooManySpecifications, got %v", err)
	}
}

func TestGenerateTestScenarios_AcceptsCountAtLimit(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := make([]llm.SpecRef, maxSpecRefs)
	_, err := s.GenerateTestScenarios(context.Background(), refs, nil)
	if err != nil {
		t.Fatalf("expected no error at the limit, got %v", err)
	}
}

// recordingGenerator capture le systemPrompt effectivement transmis par
// GenerateService, pour vérifier la composition prompt (contexte) + skill
// (méthode) sans dépendre d'un fournisseur réel.
type recordingGenerator struct {
	lastProcessPrompt          string
	lastSpecificationPrompt    string
	lastTestScenarioPrompt     string
	lastUserStoryPrompt        string
	systemPrompt               string
	lastExistingSpecifications []llm.SpecRef
	lastUserStoryRefs          []llm.UserStoryRef
	lastUserStorySpecs         []llm.UserStorySpecRef
	remarks                    []llm.DraftConopsRemark
	fields                     []llm.DraftConopsField
	target                     *llm.DraftTarget
	brief                      *llm.DraftBrief
}

func (g *recordingGenerator) GenerateProcess(ctx context.Context, text, systemPrompt string) (*llm.DraftProcess, error) {
	g.lastProcessPrompt = systemPrompt
	return &llm.DraftProcess{}, nil
}

func (g *recordingGenerator) GenerateSpecifications(ctx context.Context, activities []llm.ActivityRef, existingSpecifications []llm.SpecRef, systemPrompt string) ([]llm.DraftSpecification, error) {
	g.lastSpecificationPrompt = systemPrompt
	g.lastExistingSpecifications = existingSpecifications
	return nil, nil
}

func (g *recordingGenerator) GenerateTestScenarios(ctx context.Context, specifications []llm.SpecRef, userStories []llm.UserStoryRef, systemPrompt string) ([]llm.DraftTestScenario, error) {
	g.lastTestScenarioPrompt = systemPrompt
	g.lastUserStoryRefs = userStories
	return nil, nil
}

func (g *recordingGenerator) GenerateUserStories(ctx context.Context, specifications []llm.UserStorySpecRef, systemPrompt string) ([]llm.DraftUserStory, error) {
	g.lastUserStoryPrompt = systemPrompt
	g.lastUserStorySpecs = specifications
	return nil, nil
}

func (g *recordingGenerator) GeneratePainPointSolutions(ctx context.Context, painPoint llm.PainPointContext, systemPrompt string) ([]llm.DraftPainPointSolution, error) {
	return nil, nil
}

func (g *recordingGenerator) GeneratePainPointResolution(ctx context.Context, painPoint llm.PainPointContext, chosen llm.DraftPainPointSolution, systemPrompt string) (*llm.PainPointResolution, error) {
	return &llm.PainPointResolution{}, nil
}

func (g *recordingGenerator) GenerateVisionRefinement(ctx context.Context, productContext llm.ProductVisionContext, systemPrompt string) (*llm.DraftVisionRefinement, error) {
	return &llm.DraftVisionRefinement{}, nil
}

func (g *recordingGenerator) GenerateKpiSuggestions(ctx context.Context, productContext llm.ProductVisionContext, systemPrompt string) ([]llm.DraftKpiSuggestion, error) {
	return nil, nil
}

func (g *recordingGenerator) GenerateConopsScenarios(ctx context.Context, conopsContext llm.ConopsScenarioContext, systemPrompt string) ([]llm.DraftConopsScenario, error) {
	g.systemPrompt = systemPrompt
	return []llm.DraftConopsScenario{}, nil
}

func (g *recordingGenerator) ReviewConops(ctx context.Context, reviewContext llm.ConopsReviewContext, systemPrompt string) ([]llm.DraftConopsChallenge, error) {
	g.systemPrompt = systemPrompt
	return []llm.DraftConopsChallenge{}, nil
}

func (g *recordingGenerator) ProofreadConops(ctx context.Context, proofreadContext llm.ConopsProofreadContext, systemPrompt string) ([]llm.DraftConopsRemark, error) {
	g.systemPrompt = systemPrompt
	return g.remarks, nil
}

func (g *recordingGenerator) DraftConopsFields(ctx context.Context, draftContext llm.ConopsDraftContext, systemPrompt string) ([]llm.DraftConopsField, error) {
	g.systemPrompt = systemPrompt
	return g.fields, nil
}

func (g *recordingGenerator) ProposeTarget(ctx context.Context, targetContext llm.TargetProposalContext, systemPrompt string) (*llm.DraftTarget, error) {
	g.systemPrompt = systemPrompt
	return g.target, nil
}

func (g *recordingGenerator) ReadBrief(ctx context.Context, briefContext llm.ConopsBriefContext, systemPrompt string) (*llm.DraftBrief, error) {
	g.systemPrompt = systemPrompt
	return g.brief, nil
}

// Le système envoyé au LLM doit être le prompt (contexte/objectif) suivi du
// skill (méthode), même quand seul l'un des deux est personnalisé — les deux
// couches restent indépendantes l'une de l'autre (ADR-045).
func TestGenerate_ComposesContextAndSkillPrompts(t *testing.T) {
	gen := &recordingGenerator{}
	s := NewGenerateService(gen, llm.ProviderMistral, "m", "")

	s.SetPrompts(PromptOverrides{ProcessContext: "Contexte personnalisé."})
	if _, err := s.Generate(context.Background(), "un texte valide"); err != nil {
		t.Fatalf("Generate: %v", err)
	}
	want := "Contexte personnalisé.\n\n" + llm.DefaultProcessPrompt
	if gen.lastProcessPrompt != want {
		t.Fatalf("expected composed prompt %q, got %q", want, gen.lastProcessPrompt)
	}

	s.SetPrompts(PromptOverrides{Specification: "Skill personnalisé."})
	if _, err := s.GenerateSpecifications(context.Background(), []llm.ActivityRef{{Name: "a", ActorName: "b"}}, nil); err != nil {
		t.Fatalf("GenerateSpecifications: %v", err)
	}
	want = llm.DefaultSpecContextPrompt + "\n\nSkill personnalisé."
	if gen.lastSpecificationPrompt != want {
		t.Fatalf("expected composed prompt %q, got %q", want, gen.lastSpecificationPrompt)
	}

	if _, err := s.GenerateTestScenarios(context.Background(), []llm.SpecRef{{Code: "SSS-001"}}, nil); err != nil {
		t.Fatalf("GenerateTestScenarios: %v", err)
	}
	want = llm.DefaultTestScenarioContextPrompt + "\n\n" + llm.DefaultTestScenarioPrompt
	if gen.lastTestScenarioPrompt != want {
		t.Fatalf("expected default composed prompt %q, got %q", want, gen.lastTestScenarioPrompt)
	}
}

func TestGenerateVisionRefinement_RejectsEmptyContext(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.GenerateVisionRefinement(context.Background(), llm.ProductVisionContext{ProductName: "Pulse"})
	if err != errEmptyProductContext {
		t.Fatalf("expected errEmptyProductContext, got %v", err)
	}
}

func TestGenerateVisionRefinement_AcceptsPillarsOnly(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.GenerateVisionRefinement(context.Background(), llm.ProductVisionContext{Pillars: []string{"Croissance"}})
	if err != nil {
		t.Fatalf("expected no error with pillars only, got %v", err)
	}
}

func TestGenerateKpiSuggestions_RejectsEmptyContext(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	_, err := s.GenerateKpiSuggestions(context.Background(), llm.ProductVisionContext{})
	if err != errEmptyProductContext {
		t.Fatalf("expected errEmptyProductContext, got %v", err)
	}
}

func TestGenerateVisionRefinement_NotConfiguredWithoutGenerator(t *testing.T) {
	s := NewGenerateService(nil, "", "", "")
	_, err := s.GenerateVisionRefinement(context.Background(), llm.ProductVisionContext{VisionStatement: "brouillon"})
	if err != llm.ErrNotConfigured {
		t.Fatalf("expected llm.ErrNotConfigured, got %v", err)
	}
}

func TestGenerateUserStories_RejectsEmpty(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	if _, err := s.GenerateUserStories(context.Background(), nil); err != errNoSpecifications {
		t.Fatalf("expected errNoSpecifications, got %v", err)
	}
}

func TestGenerateUserStories_RejectsTooManySpecifications(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	refs := make([]llm.UserStorySpecRef, maxSpecRefs+1)
	if _, err := s.GenerateUserStories(context.Background(), refs); err != errTooManySpecifications {
		t.Fatalf("expected errTooManySpecifications, got %v", err)
	}
}

func TestGenerateUserStories_NotConfiguredWithoutGenerator(t *testing.T) {
	s := NewGenerateService(nil, "", "", "")
	if _, err := s.GenerateUserStories(context.Background(), []llm.UserStorySpecRef{{Code: "SSS-001"}}); err != llm.ErrNotConfigured {
		t.Fatalf("expected llm.ErrNotConfigured, got %v", err)
	}
}

// Même composition prompt (contexte) + skill (méthode) que les autres
// générations, avec la 8e paire (userStory/userStoryContext) — et les
// spécifications (avec leurs activités tracées) doivent atteindre le
// Generator inchangées.
func TestGenerateUserStories_ComposesPromptsAndForwardsSpecifications(t *testing.T) {
	gen := &recordingGenerator{}
	s := NewGenerateService(gen, llm.ProviderMistral, "m", "")
	specs := []llm.UserStorySpecRef{{Code: "SSS-001", Text: "Le système doit…", Activities: []llm.ActivityRef{{Name: "Commander", ActorName: "Client"}}}}

	if _, err := s.GenerateUserStories(context.Background(), specs); err != nil {
		t.Fatalf("GenerateUserStories: %v", err)
	}
	want := llm.DefaultUserStoryContextPrompt + "\n\n" + llm.DefaultUserStoryPrompt
	if gen.lastUserStoryPrompt != want {
		t.Fatalf("expected default composed prompt, got %q", gen.lastUserStoryPrompt)
	}
	if len(gen.lastUserStorySpecs) != 1 || gen.lastUserStorySpecs[0].Activities[0].ActorName != "Client" {
		t.Fatalf("specifications not forwarded unchanged: %+v", gen.lastUserStorySpecs)
	}

	s.SetPrompts(PromptOverrides{UserStory: "Skill US personnalisé."})
	if _, err := s.GenerateUserStories(context.Background(), specs); err != nil {
		t.Fatalf("GenerateUserStories: %v", err)
	}
	if want := llm.DefaultUserStoryContextPrompt + "\n\nSkill US personnalisé."; gen.lastUserStoryPrompt != want {
		t.Fatalf("expected customized skill, got %q", gen.lastUserStoryPrompt)
	}
	if !s.Prompts().UserStory.Customized || s.Prompts().UserStoryContext.Customized {
		t.Fatalf("unexpected customized flags: %+v", s.Prompts())
	}
}

func TestGenerateTestScenarios_ForwardsUserStories(t *testing.T) {
	gen := &recordingGenerator{}
	s := NewGenerateService(gen, llm.ProviderMistral, "m", "")
	stories := []llm.UserStoryRef{{Code: "US-001", SpecificationCode: "SSS-001", Title: "Commander", Gherkin: "Scénario: …"}}
	if _, err := s.GenerateTestScenarios(context.Background(), []llm.SpecRef{{Code: "SSS-001"}}, stories); err != nil {
		t.Fatalf("GenerateTestScenarios: %v", err)
	}
	if len(gen.lastUserStoryRefs) != 1 || gen.lastUserStoryRefs[0].Code != "US-001" {
		t.Fatalf("user stories not forwarded: %+v", gen.lastUserStoryRefs)
	}
}

func TestGenerateTestScenarios_RejectsTooManyUserStories(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	stories := make([]llm.UserStoryRef, maxUserStoryRefs+1)
	if _, err := s.GenerateTestScenarios(context.Background(), []llm.SpecRef{{Code: "SSS-001"}}, stories); err != errTooManyUserStories {
		t.Fatalf("expected errTooManyUserStories, got %v", err)
	}
}

func TestGenerateConopsScenarios_RejectsMissionsWithoutActivities(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderAnthropic, "", "")
	_, err := s.GenerateConopsScenarios(context.Background(), llm.ConopsScenarioContext{
		ProductName: "P",
		Missions:    []llm.ConopsScenarioMission{{Name: "M"}},
	})
	var ve *validationError
	if !errors.As(err, &ve) {
		t.Fatalf("expected validation error, got %v", err)
	}
}

// La 9e paire (scénarios CONOPS) suit le même patron : prompt puis skill,
// personnalisables.
func TestGenerateConopsScenarios_UsesCustomizedPromptPair(t *testing.T) {
	g := &recordingGenerator{}
	s := NewGenerateService(g, llm.ProviderAnthropic, "", "")
	s.SetPrompts(PromptOverrides{ConopsScenarios: "SKILL", ConopsScenariosContext: "CONTEXTE"})
	_, err := s.GenerateConopsScenarios(context.Background(), llm.ConopsScenarioContext{
		ProductName: "P",
		Missions:    []llm.ConopsScenarioMission{{Name: "M", Activities: []llm.ConopsScenarioActivity{{Ref: "a1", Name: "Accueillir"}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if g.systemPrompt != "CONTEXTE\n\nSKILL" {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsScenarios.Customized {
		t.Fatal("conopsScenarios should be customized")
	}
}

func TestReviewConops_RejectsEmptyScenarios(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	if _, err := s.ReviewConops(context.Background(), llm.ConopsReviewContext{ProductName: "P"}); err != errEmptyReviewContext {
		t.Fatalf("expected errEmptyReviewContext, got %v", err)
	}
}

// 10e paire : la revue contradictoire reçoit le prompt (contexte) puis le
// skill (méthode) personnalisés.
func TestReviewConops_UsesCustomizedPromptPair(t *testing.T) {
	g := &recordingGenerator{}
	s := NewGenerateService(g, llm.ProviderMistral, "m", "")
	s.SetPrompts(PromptOverrides{ConopsReview: "EQUIPE ROUGE", ConopsReviewContext: "CONTEXTE REVUE"})
	_, err := s.ReviewConops(context.Background(), llm.ConopsReviewContext{
		ProductName: "P",
		Scenarios:   []llm.ConopsReviewScenario{{Code: "SCN-001", Title: "Nominal", Kind: "nominal"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(g.systemPrompt, "CONTEXTE REVUE") || !strings.Contains(g.systemPrompt, "EQUIPE ROUGE") {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsReview.Customized || s.Prompts().ConopsScenarios.Customized {
		t.Fatal("seule la 10e paire doit être personnalisée")
	}
}

// Lot F : relecture du document — refusée sur un document vide.
func TestProofreadConops_RejectsEmptyDocument(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	empty := llm.ConopsProofreadContext{ProductName: "P", Sections: []llm.ConopsProofreadSection{{ID: "mission", Title: "Mission", Text: "  "}}}
	if _, err := s.ProofreadConops(context.Background(), empty); err != errEmptyProofreadContext {
		t.Fatalf("expected errEmptyProofreadContext, got %v", err)
	}
}

// 11e paire : prompt et skill personnalisés transmis ; une remarque qui
// vise une section absente (ou vide) de l'entrée est écartée.
func TestProofreadConops_UsesPromptPairAndDropsUnknownSections(t *testing.T) {
	g := &recordingGenerator{remarks: []llm.DraftConopsRemark{
		{Section: "mission", Category: "vague", Remark: "« Plus vite » ne se vérifie pas."},
		{Section: "inconnue", Category: "clarity", Remark: "Section inventée."},
		{Section: "actors", Category: "jargon", Remark: "Section vide dans l'entrée."},
		{Section: "mission", Category: "clarity", Remark: "  "},
	}}
	s := NewGenerateService(g, llm.ProviderMistral, "m", "")
	s.SetPrompts(PromptOverrides{ConopsProofread: "RELECTEUR", ConopsProofreadContext: "CONTEXTE RELECTURE"})
	remarks, err := s.ProofreadConops(context.Background(), llm.ConopsProofreadContext{
		ProductName: "P",
		Sections: []llm.ConopsProofreadSection{
			{ID: "mission", Number: "1", Title: "Mission", Text: "Le produit sert plus vite."},
			{ID: "actors", Number: "3", Title: "Acteurs", Text: ""},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(remarks) != 1 || remarks[0].Section != "mission" {
		t.Fatalf("remarks = %+v", remarks)
	}
	if !strings.Contains(g.systemPrompt, "CONTEXTE RELECTURE") || !strings.Contains(g.systemPrompt, "RELECTEUR") {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsProofread.Customized || s.Prompts().ConopsReview.Customized {
		t.Fatal("seule la 11e paire doit être personnalisée")
	}
}

// Lot G1 : premier jet des champs — rien à rédiger est refusé.
func TestDraftConopsFields_RejectsEmptyRequest(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	if _, err := s.DraftConopsFields(context.Background(), llm.ConopsDraftContext{ProductName: "P"}); err != errEmptyDraftRequest {
		t.Fatalf("expected errEmptyDraftRequest, got %v", err)
	}
}

// 12e paire transmise ; seules les réponses à un champ demandé, non vides
// et non répétées sont gardées (texte pour un champ, éléments pour une liste).
func TestDraftConopsFields_KeepsOnlyAskedNonEmptyFields(t *testing.T) {
	g := &recordingGenerator{fields: []llm.DraftConopsField{
		{Key: "training", Text: "  Les opérateurs sont formés en deux demi-journées.  "},
		{Key: "training", Text: "Doublon"},
		{Key: "inconnu", Text: "Champ non demandé"},
		{Key: "safety", Text: "  "},
		{Key: "references", Items: []string{"RGPD (à vérifier)", " "}},
		{Key: "risks", Items: []string{" "}},
	}}
	s := NewGenerateService(g, llm.ProviderMistral, "m", "")
	s.SetPrompts(PromptOverrides{ConopsDraft: "REDACTEUR", ConopsDraftContext: "CONTEXTE REDACTION"})
	fields, err := s.DraftConopsFields(context.Background(), llm.ConopsDraftContext{
		ProductName: "P",
		Fields: []llm.ConopsDraftFieldSpec{
			{Key: "training", Label: "Formation"},
			{Key: "safety", Label: "Sécurité"},
			{Key: "references", Label: "Références", List: true},
			{Key: "risks", Label: "Risques", List: true},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []llm.DraftConopsField{
		{Key: "training", Text: "Les opérateurs sont formés en deux demi-journées."},
		{Key: "references", Items: []string{"RGPD (à vérifier)"}},
	}
	if len(fields) != len(want) || fields[0].Text != want[0].Text || fields[1].Key != "references" || len(fields[1].Items) != 1 || fields[1].Items[0] != want[1].Items[0] {
		t.Fatalf("fields = %+v", fields)
	}
	if !strings.Contains(g.systemPrompt, "CONTEXTE REDACTION") || !strings.Contains(g.systemPrompt, "REDACTEUR") {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsDraft.Customized || s.Prompts().ConopsProofread.Customized {
		t.Fatal("seule la 12e paire doit être personnalisée")
	}
}

// Lot G2 : Cible proposée — refusée sans Actuel ; activités, échanges et
// acteurs incomplets écartés ; 13e paire transmise.
func TestProposeTarget_RejectsEmptyMission(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	if _, err := s.ProposeTarget(context.Background(), llm.TargetProposalContext{ProductName: "P"}); err != errEmptyTargetContext {
		t.Fatalf("expected errEmptyTargetContext, got %v", err)
	}
}

func TestProposeTarget_DropsIncompleteItems(t *testing.T) {
	g := &recordingGenerator{target: &llm.DraftTarget{
		Activities: []llm.DraftTargetActivity{
			{Name: "Décrocher", Actor: "Opérateur", Phase: "Décroché", From: "a1", Version: "V1"},
			{Name: "Sans phase", Actor: "Opérateur"},
		},
		Interactions: []llm.DraftTargetInteraction{{From: "Décrocher", To: "Qualifier"}, {From: "Décrocher"}},
		NewActors:    []llm.TargetActor{{Name: "Service de localisation", Kind: "system"}, {Name: " "}},
		Summary:      "  L'opérateur ne transfère plus.  ",
	}}
	s := NewGenerateService(g, llm.ProviderMistral, "m", "")
	s.SetPrompts(PromptOverrides{ConopsTarget: "CIBLE", ConopsTargetContext: "CONTEXTE CIBLE"})
	draft, err := s.ProposeTarget(context.Background(), llm.TargetProposalContext{
		ProductName: "P",
		Mission:     llm.TargetMission{Name: "M", Activities: []llm.TargetCurrentActivity{{Ref: "a1", Name: "Décrocher", Actor: "Opérateur", Phase: "Décroché"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(draft.Activities) != 1 || len(draft.Interactions) != 1 || len(draft.NewActors) != 1 || draft.Summary != "L'opérateur ne transfère plus." {
		t.Fatalf("draft = %+v", draft)
	}
	if !strings.Contains(g.systemPrompt, "CONTEXTE CIBLE") || !strings.Contains(g.systemPrompt, "CIBLE") {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsTarget.Customized || s.Prompts().ConopsDraft.Customized {
		t.Fatal("seule la 13e paire doit être personnalisée")
	}
}

// Lot G3 : du brief au CONOPS — brief vide ou trop long refusé ; éléments
// incomplets écartés, champs nettoyés ; 14e paire transmise.
func TestReadBrief_RejectsEmptyOrTooLong(t *testing.T) {
	s := NewGenerateService(stubGenerator{}, llm.ProviderMistral, "m", "")
	if _, err := s.ReadBrief(context.Background(), llm.ConopsBriefContext{Brief: "  "}); err != errEmptyBrief {
		t.Fatalf("expected errEmptyBrief, got %v", err)
	}
	if _, err := s.ReadBrief(context.Background(), llm.ConopsBriefContext{Brief: strings.Repeat("a", maxTextLength+1)}); err != errTextTooLong {
		t.Fatalf("expected errTextTooLong, got %v", err)
	}
}

func TestReadBrief_KeepsCompleteItems(t *testing.T) {
	g := &recordingGenerator{brief: &llm.DraftBrief{
		Problem:    "  L'appelant se répète.  ",
		Hypotheses: []llm.DraftBriefHypothesis{{Text: "Les opérateurs acceptent un questionnaire commun.", Evidence: "Les chefs de salle veulent un seul questionnaire."}, {Text: " "}},
		// Lot H4 : les citations du brief suivent, sans les vides.
		Evidence: []llm.DraftBriefEvidence{{Field: " problem ", Quote: " L'appelant répète tout. "}, {Field: "limitations", Quote: " "}},
		Missions: []llm.DraftBriefMission{
			{Name: " Traiter un appel ", Description: "L'opérateur décroche puis transfère.", PainPoints: []llm.DraftBriefPainPoint{{Activity: "transférer", Text: "3 transferts"}, {Activity: "", Text: "x"}}},
			{Name: "Sans description"},
		},
	}}
	s := NewGenerateService(g, llm.ProviderMistral, "m", "")
	s.SetPrompts(PromptOverrides{ConopsBrief: "LECTEUR", ConopsBriefContext: "CONTEXTE BRIEF"})
	d, err := s.ReadBrief(context.Background(), llm.ConopsBriefContext{ProductName: "P", Brief: "Compte rendu d'entretien."})
	if err != nil {
		t.Fatal(err)
	}
	if d.Problem != "L'appelant se répète." || len(d.Hypotheses) != 1 || len(d.Missions) != 1 || d.Missions[0].Name != "Traiter un appel" || len(d.Missions[0].PainPoints) != 1 {
		t.Fatalf("brief = %+v", d)
	}
	if len(d.Evidence) != 1 || d.Evidence[0] != (llm.DraftBriefEvidence{Field: "problem", Quote: "L'appelant répète tout."}) || d.Hypotheses[0].Evidence == "" {
		t.Fatalf("citations = %+v / %+v", d.Evidence, d.Hypotheses)
	}
	if !strings.Contains(g.systemPrompt, "CONTEXTE BRIEF") || !strings.Contains(g.systemPrompt, "LECTEUR") {
		t.Fatalf("system prompt = %q", g.systemPrompt)
	}
	if !s.Prompts().ConopsBrief.Customized || s.Prompts().ConopsTarget.Customized {
		t.Fatal("seule la 14e paire doit être personnalisée")
	}
}
