package llm

import (
	"strings"
	"testing"
)

// Vérifie que les 4 tableaux racine toujours sérialisés par DraftProcess
// (Actors/Phases/Activities/Interactions, sans omitempty côté Go) sont
// aussi déclarés "required" dans le schéma envoyé au LLM — sans quoi un
// modèle peut légitimement omettre l'un d'eux, ce qui désérialise en nil
// puis en JSON "null" (voir DraftProcess.normalize, ADR-047).
func TestExtractProcessToolSpec_RequiresBaseArrays(t *testing.T) {
	spec := extractProcessToolSpec()
	want := []string{"actors", "phases", "activities", "interactions"}
	for _, field := range want {
		found := false
		for _, r := range spec.Required {
			if r == field {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("extractProcessToolSpec().Required ne contient pas %q (got %v)", field, spec.Required)
		}
	}
}

func requiredOf(schema any) []string {
	m, _ := schema.(map[string]any)
	r, _ := m["required"].([]string)
	return r
}

func contains(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}

// Même raisonnement que TestExtractProcessToolSpec_RequiresBaseArrays pour
// les User Stories Gherkin : la racine, chaque story et chaque scénario
// déclarent "required" tous leurs tableaux (jamais nil côté frontend).
func TestProposeUserStoriesToolSpec_RequiresArrays(t *testing.T) {
	spec := proposeUserStoriesToolSpec()
	if !contains(spec.Required, "userStories") {
		t.Fatalf("Required = %v, want userStories", spec.Required)
	}
	storySchema := spec.Properties["userStories"].(map[string]any)["items"]
	for _, f := range []string{"specificationCode", "scenarios", "acceptanceCriteria", "asA", "iWant", "soThat"} {
		if !contains(requiredOf(storySchema), f) {
			t.Errorf("story schema required %v ne contient pas %q", requiredOf(storySchema), f)
		}
	}
	scenarioSchema := storySchema.(map[string]any)["properties"].(map[string]any)["scenarios"].(map[string]any)["items"]
	for _, f := range []string{"given", "when", "then", "edgeCase"} {
		if !contains(requiredOf(scenarioSchema), f) {
			t.Errorf("scenario schema required %v ne contient pas %q", requiredOf(scenarioSchema), f)
		}
	}
}

func TestProposeTestScenariosToolSpec_DeclaresUserStoryAndCriteria(t *testing.T) {
	spec := proposeTestScenariosToolSpec()
	item := spec.Properties["scenarios"].(map[string]any)["items"]
	props := item.(map[string]any)["properties"].(map[string]any)
	if _, ok := props["userStoryCode"]; !ok {
		t.Error("propose_test_scenarios ne déclare pas userStoryCode")
	}
	if !contains(requiredOf(item), "acceptanceCriteria") {
		t.Errorf("required %v ne contient pas acceptanceCriteria", requiredOf(item))
	}
}

func TestNormalizeUserStories_NeverNil(t *testing.T) {
	if got := normalizeUserStories(nil); got == nil {
		t.Fatal("normalizeUserStories(nil) = nil, want empty slice")
	}
	got := normalizeUserStories([]DraftUserStory{{Scenarios: []DraftGherkinScenario{{Title: "x"}}}})
	if got[0].AcceptanceCriteria == nil || got[0].Scenarios[0].Given == nil || got[0].Scenarios[0].When == nil || got[0].Scenarios[0].Then == nil {
		t.Errorf("nil slices left after normalize: %+v", got[0])
	}
}

// toAnthropicTool a longtemps ignoré spec.Required (seul toMistralTool le
// transmettait) : le schéma envoyé à Claude ne rendait donc jamais aucun
// champ racine obligatoire, y compris "specifications"/"scenarios" déclarés
// requis par proposeSpecificationsToolSpec/proposeTestScenariosToolSpec.
func TestToAnthropicTool_ForwardsRequired(t *testing.T) {
	spec := ToolSpec{Name: "t", Required: []string{"foo", "bar"}}
	tool := toAnthropicTool(spec)
	if tool.OfTool == nil {
		t.Fatal("expected OfTool to be set")
	}
	got := tool.OfTool.InputSchema.Required
	if len(got) != 2 || got[0] != "foo" || got[1] != "bar" {
		t.Errorf("InputSchema.Required = %v, want [foo bar]", got)
	}
}

// Le "afin de" d'une User Story doit rester vérifiable même si le prompt
// est personnalisé : l'exigence est aussi portée par le schéma de l'outil.
func TestProposeUserStoriesToolSpec_SoThatMustBeVerifiable(t *testing.T) {
	spec := proposeUserStoriesToolSpec()
	story := spec.Properties["userStories"].(map[string]any)["items"].(map[string]any)
	soThat, ok := story["properties"].(map[string]any)["soThat"].(map[string]any)
	if !ok {
		t.Fatalf("soThat sans schéma détaillé : %#v", story["properties"])
	}
	desc, _ := soThat["description"].(string)
	if !strings.Contains(desc, "VÉRIFIABLE") || !strings.Contains(desc, "critère d'acceptation") {
		t.Fatalf("description de soThat sans exigence de vérifiabilité : %q", desc)
	}
}

// Lot F : relecture du document — la section visée, la catégorie et la
// remarque sont exigées ; une réponse sans remarque n'est jamais nil.
func TestProofreadConopsToolSpec_RequiresSectionCategoryRemark(t *testing.T) {
	spec := proofreadConopsToolSpec()
	if spec.Name != "proofread_conops" || len(spec.Required) != 1 || spec.Required[0] != "remarks" {
		t.Fatalf("spec = %+v", spec)
	}
	items := spec.Properties["remarks"].(map[string]any)["items"].(map[string]any)
	required := items["required"].([]string)
	if strings.Join(required, ",") != "section,category,remark" {
		t.Fatalf("required = %v", required)
	}
	if normalizeConopsRemarks(nil) == nil {
		t.Fatal("normalizeConopsRemarks(nil) doit renvoyer une liste vide")
	}
}

// Lot G1 : premier jet des champs — la clé est exigée, une réponse vide
// n'est jamais nil.
func TestDraftConopsFieldsToolSpec_RequiresKey(t *testing.T) {
	spec := draftConopsFieldsToolSpec()
	if spec.Name != "draft_conops_fields" || len(spec.Required) != 1 || spec.Required[0] != "fields" {
		t.Fatalf("spec = %+v", spec)
	}
	items := spec.Properties["fields"].(map[string]any)["items"].(map[string]any)
	if strings.Join(items["required"].([]string), ",") != "key" {
		t.Fatalf("required = %v", items["required"])
	}
	if normalizeConopsFields(nil) == nil {
		t.Fatal("normalizeConopsFields(nil) doit renvoyer une liste vide")
	}
}

// Lot G2 : Cible proposée — nom, acteur et phase exigés pour une activité ;
// une réponse vide n'a jamais de liste nil.
func TestProposeTargetToolSpec_RequiresActivityAnchors(t *testing.T) {
	spec := proposeTargetToolSpec()
	if spec.Name != "propose_target" || strings.Join(spec.Required, ",") != "activities,interactions" {
		t.Fatalf("spec = %+v", spec)
	}
	items := spec.Properties["activities"].(map[string]any)["items"].(map[string]any)
	if strings.Join(items["required"].([]string), ",") != "name,actor,phase" {
		t.Fatalf("required = %v", items["required"])
	}
	d := normalizeDraftTarget(nil)
	if d.Activities == nil || d.Interactions == nil || d.NewActors == nil {
		t.Fatalf("normalizeDraftTarget(nil) = %+v", d)
	}
}

// Lot G3 : du brief au CONOPS — une mission exige nom et description ;
// une réponse vide n'a jamais de liste nil.
func TestReadBriefToolSpec_RequiresMissionNameAndDescription(t *testing.T) {
	spec := readBriefToolSpec()
	if spec.Name != "read_brief" || strings.Join(spec.Required, ",") != "missions" {
		t.Fatalf("spec = %+v", spec)
	}
	items := spec.Properties["missions"].(map[string]any)["items"].(map[string]any)
	if strings.Join(items["required"].([]string), ",") != "name,description" {
		t.Fatalf("required = %v", items["required"])
	}
	d := normalizeDraftBrief(nil)
	if d.Hypotheses == nil || d.Missions == nil {
		t.Fatalf("normalizeDraftBrief(nil) = %+v", d)
	}
}

// Passe « code mort et couverture » : une réponse partielle du modèle ne
// laisse jamais de liste nil (le frontend les parcourt sans garde).
func TestNormalize_ProcessAndTestScenariosNeverNil(t *testing.T) {
	var d DraftProcess
	d.normalize()
	if d.Actors == nil || d.Phases == nil || d.Activities == nil || d.Interactions == nil {
		t.Fatalf("DraftProcess normalisé = %+v", d)
	}
	if got := normalizeTestScenarios(nil); got == nil {
		t.Fatal("normalizeTestScenarios(nil) = nil")
	}
	got := normalizeTestScenarios([]DraftTestScenario{{Title: "x"}})
	if got[0].Steps == nil || got[0].AcceptanceCriteria == nil {
		t.Fatalf("scénario normalisé = %+v", got[0])
	}
}
