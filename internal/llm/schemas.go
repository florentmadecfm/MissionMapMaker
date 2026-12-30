package llm

// ToolSpec décrit un outil (tool use Anthropic / function calling Mistral)
// de façon indépendante du fournisseur : chaque client LLM le traduit vers
// le format d'appel qui lui est propre (voir anthropic.go, mistral.go).
type ToolSpec struct {
	Name        string
	Description string
	Properties  map[string]any // schéma JSON des propriétés de l'objet racine
	Required    []string
}

func extractProcessToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	integerProp := map[string]any{"type": "integer"}

	actorSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name":        stringProp,
			"description": stringProp,
		},
		"required": []string{"name"},
	}
	phaseSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name":  stringProp,
			"order": integerProp,
			"icon":  stringProp,
		},
		"required": []string{"name", "order"},
	}
	activitySchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name":        stringProp,
			"actorName":   stringProp,
			"phaseName":   stringProp,
			"description": stringProp,
		},
		"required": []string{"name", "actorName", "phaseName"},
	}
	interactionSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"fromActivityName": stringProp,
			"fromActorName":    stringProp,
			"toActivityName":   stringProp,
			"toActorName":      stringProp,
			"information":      stringProp,
			"condition":        stringProp,
			"physicalEvidence": stringProp,
		},
		"required": []string{"fromActivityName", "fromActorName", "toActivityName", "toActorName", "information"},
	}
	activityChangeSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"activityName":   stringProp,
			"actorName":      stringProp,
			"newName":        stringProp,
			"newDescription": stringProp,
			"newActorName":   stringProp,
			"newPhaseName":   stringProp,
		},
		"required": []string{"activityName", "actorName"},
	}

	return ToolSpec{
		Name:        "extract_process",
		Description: "Enregistre les acteurs, phases, activités et interactions extraits de la description du processus, ainsi que les modifications d'activités déjà existantes (mise à jour incrémentale d'un processus déjà présent).",
		Properties: map[string]any{
			"actors":          map[string]any{"type": "array", "items": actorSchema},
			"phases":          map[string]any{"type": "array", "items": phaseSchema},
			"activities":      map[string]any{"type": "array", "items": activitySchema},
			"interactions":    map[string]any{"type": "array", "items": interactionSchema},
			"activityChanges": map[string]any{"type": "array", "items": activityChangeSchema},
		},
		// Un appel qui ne modifie que les interactions (cas décrit dans
		// DefaultProcessPrompt) doit quand même renvoyer les 4 tableaux de
		// base, vides plutôt qu'omis : un champ omis par le modèle désérialise
		// en `nil` côté Go, qui se sérialise en `null` JSON, que le frontend
		// (`for (const x of draft.actors)`) ne peut pas itérer — voir ADR-047.
		Required: []string{"actors", "phases", "activities", "interactions"},
	}
}

func proposeSpecificationsToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	specSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"activityName": stringProp,
			"actorName":    stringProp,
			"text":         stringProp,
			"rationale":    stringProp,
			"revisesCode":  stringProp,
		},
		"required": []string{"activityName", "actorName", "text"},
	}

	return ToolSpec{
		Name:        "propose_specifications",
		Description: "Enregistre les besoins partie prenante (SSS) proposés pour chaque activité — une création, ou la révision d'une spécification existante (revisesCode) quand son champ existingSpecifications le justifie.",
		Properties: map[string]any{
			"specifications": map[string]any{"type": "array", "items": specSchema},
		},
		Required: []string{"specifications"},
	}
}

// painPointChangeTypes énumère les 5 natures de changement structurel
// qu'une solution de point de friction peut décrire (ADR-066) — contraint
// via "enum" plutôt que laissé en texte libre, pour que le frontend
// puisse fiablement choisir une icône/étiquette par type.
var painPointChangeTypes = []string{
	"add_interaction",
	"remove_interaction",
	"add_activity",
	"remove_activity",
	"merge_activities",
}

func proposePainPointSolutionsToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	solutionSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"description": stringProp,
			"changeType":  map[string]any{"type": "string", "enum": painPointChangeTypes},
		},
		"required": []string{"description", "changeType"},
	}

	return ToolSpec{
		Name:        "propose_pain_point_solutions",
		Description: "Enregistre 5 propositions de solutions structurelles pour résoudre un point de friction.",
		Properties: map[string]any{
			"solutions": map[string]any{"type": "array", "items": solutionSchema},
		},
		Required: []string{"solutions"},
	}
}

// painPointDiagramChangeSchema décrit le changement structurel concret à
// appliquer au diagramme CIBLE (voir DraftPainPointDiagramChange, draft.go)
// — tous les champs optionnels, seuls ceux pertinents pour le changeType
// de la solution choisie sont attendus remplis.
func painPointDiagramChangeSchema() map[string]any {
	stringProp := map[string]any{"type": "string"}
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"newActivityName":                   stringProp,
			"newActivityActorName":              stringProp,
			"newActivityPhaseName":              stringProp,
			"newActivityDescription":            stringProp,
			"removeActivityName":                stringProp,
			"mergeActivityNames":                map[string]any{"type": "array", "items": stringProp},
			"mergedActivityName":                stringProp,
			"interactionFromActivityName":       stringProp,
			"interactionToActivityName":         stringProp,
			"interactionInformation":            stringProp,
			"removeInteractionFromActivityName": stringProp,
			"removeInteractionToActivityName":   stringProp,
		},
	}
}

func proposePainPointResolutionToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	stepSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"action":         stringProp,
			"expectedResult": stringProp,
		},
		"required": []string{"action", "expectedResult"},
	}

	return ToolSpec{
		Name:        "propose_pain_point_resolution",
		Description: "Enregistre la SSS, le scénario de test et le changement structurel à appliquer au diagramme cible pour la solution choisie.",
		Properties: map[string]any{
			"specificationText":      stringProp,
			"specificationRationale": stringProp,
			"testTitle":              stringProp,
			"testPreconditions":      stringProp,
			"testSteps":              map[string]any{"type": "array", "items": stepSchema},
			"diagramChange":          painPointDiagramChangeSchema(),
		},
		Required: []string{"specificationText", "testTitle", "testSteps"},
	}
}

// refineProductVisionToolSpec décrit la vision affinée proposée par l'IA
// (voir DraftVisionRefinement, draft.go) : les 3 champs sont requis (même
// vide, un différenciateur/pilier omis désérialiserait en nil, non
// itérable côté frontend — même raisonnement que extractProcessToolSpec).
func refineProductVisionToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	return ToolSpec{
		Name:        "refine_product_vision",
		Description: "Enregistre la vision produit affinée : l'énoncé de vision, les différenciateurs et les piliers stratégiques.",
		Properties: map[string]any{
			"visionStatement": stringProp,
			"differentiators": map[string]any{"type": "array", "items": stringProp},
			"pillars":         map[string]any{"type": "array", "items": stringProp},
		},
		Required: []string{"visionStatement", "differentiators", "pillars"},
	}
}

func suggestProductKpisToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	kpiSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name":       stringProp,
			"definition": stringProp,
			"unit":       stringProp,
			"baseline":   stringProp,
			"target":     stringProp,
			"pillar":     stringProp,
			"horizon":    stringProp,
		},
		"required": []string{"name"},
	}

	return ToolSpec{
		Name:        "suggest_product_kpis",
		Description: "Enregistre les KPI proposés pour mesurer la progression du produit vers sa vision.",
		Properties: map[string]any{
			"kpis": map[string]any{"type": "array", "items": kpiSchema},
		},
		Required: []string{"kpis"},
	}
}

func proposeTestScenariosToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}

	stepSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"action":         stringProp,
			"expectedResult": stringProp,
		},
		"required": []string{"action", "expectedResult"},
	}
	scenarioSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"specificationCode":  stringProp,
			"userStoryCode":      stringProp,
			"title":              stringProp,
			"preconditions":      stringProp,
			"steps":              map[string]any{"type": "array", "items": stepSchema},
			"acceptanceCriteria": map[string]any{"type": "array", "items": stringProp},
		},
		"required": []string{"specificationCode", "title", "steps", "acceptanceCriteria"},
	}

	return ToolSpec{
		Name:        "propose_test_scenarios",
		Description: "Enregistre les scénarios de test de vérification/validation proposés pour chaque spécification et, le cas échéant, pour chacune de ses User Stories (userStoryCode), avec leurs critères d'acceptation.",
		Properties: map[string]any{
			"scenarios": map[string]any{"type": "array", "items": scenarioSchema},
		},
		Required: []string{"scenarios"},
	}
}

// proposeUserStoriesToolSpec décrit les User Stories Gherkin proposées par
// spécification (voir DraftUserStory, draft.go). Les tableaux de chaque
// scénario (given/when/then) et de la story (scenarios/acceptanceCriteria)
// sont requis : un tableau omis désérialiserait en nil (ADR-047).
func proposeUserStoriesToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	stringArray := map[string]any{"type": "array", "items": stringProp}

	scenarioSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"title":    stringProp,
			"edgeCase": map[string]any{"type": "boolean"},
			"given":    stringArray,
			"when":     stringArray,
			"then":     stringArray,
		},
		"required": []string{"title", "edgeCase", "given", "when", "then"},
	}
	storySchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"specificationCode": stringProp,
			"title":             stringProp,
			"asA":               stringProp,
			"iWant":             stringProp,
			// Description portée par le schéma lui-même (en plus du prompt,
			// personnalisable) : un "afin de" invérifiable ne doit jamais
			// passer, même avec un prompt réécrit par l'utilisateur.
			"soThat": map[string]any{
				"type":        "string",
				"description": "Bénéfice VÉRIFIABLE (sans le mot-clé « afin de ») : résultat observable ou mesurable, avec un seuil chiffré si pertinent — jamais une intention vague. Au moins un critère d'acceptation le vérifie.",
			},
			"scenarios":          map[string]any{"type": "array", "items": scenarioSchema},
			"acceptanceCriteria": stringArray,
		},
		"required": []string{"specificationCode", "title", "asA", "iWant", "soThat", "scenarios", "acceptanceCriteria"},
	}

	return ToolSpec{
		Name:        "propose_user_stories",
		Description: "Enregistre les User Stories au format Gherkin proposées pour chaque spécification : récit, scénario nominal, scénarios de cas limites et critères d'acceptation.",
		Properties: map[string]any{
			"userStories": map[string]any{"type": "array", "items": storySchema},
		},
		Required: []string{"userStories"},
	}
}

func proposeConopsScenariosToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	stepSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"activityRef": stringProp,
			"actor":       stringProp,
			"action":      stringProp,
			"decision":    map[string]any{"type": "string", "enum": []string{"human", "system", "shared"}},
		},
		"required": []string{"actor", "action", "decision"},
	}
	scenarioSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"title":     stringProp,
			"kind":      map[string]any{"type": "string", "enum": []string{"nominal", "load", "exception", "failure", "maintenance"}},
			"mission":   stringProp,
			"rationale": stringProp,
			"trigger":   stringProp,
			"steps":     map[string]any{"type": "array", "items": stepSchema},
			"decisionPoint": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"who":         stringProp,
					"what":        stringProp,
					"when":        stringProp,
					"information": stringProp,
				},
			},
			"outcome":          stringProp,
			"successCriterion": stringProp,
			"needs":            map[string]any{"type": "array", "items": stringProp},
		},
		"required": []string{"title", "kind", "mission", "trigger", "steps", "outcome"},
	}
	return ToolSpec{
		Name:        "propose_conops_scenarios",
		Description: "Enregistre les scénarios opérationnels proposés pour le CONOPS du produit.",
		Properties: map[string]any{
			"scenarios": map[string]any{"type": "array", "items": scenarioSchema},
		},
		Required: []string{"scenarios"},
	}
}

func reviewConopsToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	challengeSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"title":      stringProp,
			"challenge":  stringProp,
			"target":     stringProp,
			"category":   map[string]any{"type": "string", "enum": []string{"failure", "gap", "assumption", "decision", "sync"}},
			"suggestion": stringProp,
		},
		"required": []string{"title", "challenge", "category"},
	}
	return ToolSpec{
		Name:        "challenge_conops",
		Description: "Enregistre les objections de la revue contradictoire du CONOPS.",
		Properties: map[string]any{
			"challenges": map[string]any{"type": "array", "items": challengeSchema},
		},
		Required: []string{"challenges"},
	}
}

func proofreadConopsToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	remarkSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"section":    stringProp,
			"category":   map[string]any{"type": "string", "enum": []string{"clarity", "jargon", "consistency", "vague", "missing"}},
			"excerpt":    stringProp,
			"remark":     stringProp,
			"suggestion": stringProp,
		},
		"required": []string{"section", "category", "remark"},
	}
	return ToolSpec{
		Name:        "proofread_conops",
		Description: "Enregistre les remarques de relecture du document CONOPS, section par section.",
		Properties: map[string]any{
			"remarks": map[string]any{"type": "array", "items": remarkSchema},
		},
		Required: []string{"remarks"},
	}
}

func draftConopsFieldsToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	fieldSchema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"key":   stringProp,
			"text":  stringProp,
			"items": map[string]any{"type": "array", "items": stringProp},
		},
		"required": []string{"key"},
	}
	return ToolSpec{
		Name:        "draft_conops_fields",
		Description: "Enregistre le premier jet des champs demandés du CONOPS.",
		Properties: map[string]any{
			"fields": map[string]any{"type": "array", "items": fieldSchema},
		},
		Required: []string{"fields"},
	}
}

func proposeTargetToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	activity := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name": stringProp, "actor": stringProp, "phase": stringProp,
			"from": stringProp, "version": stringProp, "description": stringProp,
		},
		"required": []string{"name", "actor", "phase"},
	}
	interaction := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"from": stringProp, "fromActor": stringProp, "to": stringProp, "toActor": stringProp,
			"information": stringProp, "condition": stringProp,
		},
		"required": []string{"from", "to"},
	}
	actor := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name": stringProp, "kind": map[string]any{"type": "string", "enum": []string{"person", "system"}}, "about": stringProp,
		},
		"required": []string{"name"},
	}
	return ToolSpec{
		Name:        "propose_target",
		Description: "Enregistre la Cible proposée pour la mission.",
		Properties: map[string]any{
			"activities":   map[string]any{"type": "array", "items": activity},
			"interactions": map[string]any{"type": "array", "items": interaction},
			"newActors":    map[string]any{"type": "array", "items": actor},
			"summary":      stringProp,
		},
		Required: []string{"activities", "interactions"},
	}
}

func readBriefToolSpec() ToolSpec {
	stringProp := map[string]any{"type": "string"}
	hypothesis := map[string]any{
		"type":       "object",
		"properties": map[string]any{"text": stringProp, "risk": stringProp, "verification": stringProp, "evidence": stringProp},
		"required":   []string{"text"},
	}
	evidence := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"field": map[string]any{"type": "string", "enum": []string{"problem", "exclusions", "limitations", "changeReasons", "changePriorities"}},
			"quote": stringProp,
		},
		"required": []string{"field", "quote"},
	}
	painPoint := map[string]any{
		"type":       "object",
		"properties": map[string]any{"activity": stringProp, "text": stringProp},
		"required":   []string{"activity", "text"},
	}
	mission := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name": stringProp, "description": stringProp,
			"painPoints": map[string]any{"type": "array", "items": painPoint},
		},
		"required": []string{"name", "description"},
	}
	return ToolSpec{
		Name:        "read_brief",
		Description: "Enregistre le cadrage et les missions tirés du brief.",
		Properties: map[string]any{
			"problem": stringProp, "exclusions": stringProp, "limitations": stringProp,
			"changeReasons": stringProp, "changePriorities": stringProp,
			"hypotheses": map[string]any{"type": "array", "items": hypothesis},
			"missions":   map[string]any{"type": "array", "items": mission},
			"evidence":   map[string]any{"type": "array", "items": evidence},
		},
		Required: []string{"missions"},
	}
}
