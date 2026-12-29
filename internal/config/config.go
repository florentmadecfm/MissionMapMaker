// Package config persiste les réglages de l'instance locale (le
// fournisseur LLM actif et une clé API par fournisseur, saisis depuis
// l'interface) dans le répertoire de configuration de l'utilisateur,
// séparé des dossiers de projets — une clé API est un secret propre au
// poste, elle ne doit pas se retrouver mêlée aux fichiers projet qu'on
// pourrait exporter ou versionner.
package config

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// ProviderSettings regroupe la clé API et le modèle configurés pour un
// fournisseur donné. Un réglage est conservé par fournisseur (même non
// actif) pour ne pas perdre la clé Mistral quand on bascule sur
// Anthropic, et inversement.
type ProviderSettings struct {
	APIKey string `json:"apiKey,omitempty"`
	Model  string `json:"model,omitempty"`
	// BaseURL surcharge l'URL d'API par défaut du fournisseur (proxy,
	// déploiement régional/entreprise, service compatible auto-hébergé...).
	// Vide = URL par défaut du fournisseur.
	BaseURL string `json:"baseUrl,omitempty"`
}

// PromptSettings surcharge, pour chacune des 5 capacités de génération
// assistée, deux couches distinctes envoyées au LLM (concaténées au moment
// de l'appel, voir GenerateService/ImageService) — un champ vide signifie
// "texte par défaut" (voir internal/llm/prompts.go et image_prompts.go) :
//   - Process/Specification/TestScenario/PainPointSolutions/ImageGeneration :
//     le "skill", la méthode détaillée (étapes, règles de rédaction, format
//     de sortie — ou, pour ImageGeneration, les règles de STYLE de
//     l'illustration).
//   - *Context : le "prompt", le contexte et l'objectif de la tâche —
//     distinct du skill pour pouvoir l'ajuster indépendamment (ex. préciser
//     à qui s'adresse la réponse, ou l'objectif métier visé) sans toucher à
//     la méthode.
//
// PainPointSolutions* couvre uniquement la 1re étape (proposer des
// solutions) de la résolution d'un point de friction (ADR-066/ADR-067) :
// la 2e étape (formaliser la solution choisie en SSS + test) reste fixe,
// pas de champs correspondants ici.
//
// VisionRefinement*/KpiSuggestions* (Phase 2 du plan Produit/Vision/KPI)
// couvrent respectivement l'affinage de la vision produit et la
// suggestion de KPI à partir de cette vision — voir
// GenerateService.GenerateVisionRefinement/GenerateKpiSuggestions.
//
// ImageGeneration* (ADR-073/ADR-074) régit le STYLE commun aux deux usages
// de la génération d'image (portrait de persona, sketch de diagramme) —
// les données propres à chaque usage (nom/fiche du persona, ou contenu du
// diagramme) restent générées en code (PersonaPortraitPrompt/
// DiagramSketchPrompt, image_prompts.go), jamais personnalisables.
//
// Personnaliser l'un ou l'autre est un réglage avancé exposé depuis l'écran
// Paramètres : aucune validation ne garantit qu'un texte modifié reste
// cohérent (peut dégrader la qualité des propositions, voire casser la
// détection des modifications lors d'une mise à jour incrémentale du
// diagramme).
type PromptSettings struct {
	Process            string `json:"process,omitempty"`
	Specification      string `json:"specification,omitempty"`
	TestScenario       string `json:"testScenario,omitempty"`
	PainPointSolutions string `json:"painPointSolutions,omitempty"`
	ImageGeneration    string `json:"imageGeneration,omitempty"`
	VisionRefinement   string `json:"visionRefinement,omitempty"`
	KpiSuggestions     string `json:"kpiSuggestions,omitempty"`
	UserStory          string `json:"userStory,omitempty"`

	ProcessContext            string `json:"processContext,omitempty"`
	SpecificationContext      string `json:"specificationContext,omitempty"`
	TestScenarioContext       string `json:"testScenarioContext,omitempty"`
	PainPointSolutionsContext string `json:"painPointSolutionsContext,omitempty"`
	ImageGenerationContext    string `json:"imageGenerationContext,omitempty"`
	VisionRefinementContext   string `json:"visionRefinementContext,omitempty"`
	KpiSuggestionsContext     string `json:"kpiSuggestionsContext,omitempty"`
	UserStoryContext          string `json:"userStoryContext,omitempty"`
	// ConopsScenarios* : 9e paire — scénarios opérationnels du CONOPS.
	ConopsScenarios        string `json:"conopsScenarios,omitempty"`
	ConopsScenariosContext string `json:"conopsScenariosContext,omitempty"`
	// ConopsReview* : 10e paire — revue contradictoire du CONOPS.
	ConopsReview        string `json:"conopsReview,omitempty"`
	ConopsReviewContext string `json:"conopsReviewContext,omitempty"`
	// ConopsProofread* : 11e paire — relecture du document CONOPS (lot F).
	ConopsProofread        string `json:"conopsProofread,omitempty"`
	ConopsProofreadContext string `json:"conopsProofreadContext,omitempty"`
	// ConopsDraft* : 12e paire — premier jet des champs rédigés (lot G1).
	ConopsDraft        string `json:"conopsDraft,omitempty"`
	ConopsDraftContext string `json:"conopsDraftContext,omitempty"`
	// ConopsTarget* : 13e paire — Cible d'une mission proposée (lot G2).
	ConopsTarget        string `json:"conopsTarget,omitempty"`
	ConopsTargetContext string `json:"conopsTargetContext,omitempty"`
	// ConopsBrief* : 14e paire — du brief au CONOPS (lot G3).
	ConopsBrief        string `json:"conopsBrief,omitempty"`
	ConopsBriefContext string `json:"conopsBriefContext,omitempty"`
}

type Config struct {
	// Provider est le fournisseur actif ("anthropic" | "mistral").
	// Vide = aucun fournisseur configuré.
	Provider string `json:"provider,omitempty"`

	Anthropic ProviderSettings `json:"anthropic,omitempty"`
	Mistral   ProviderSettings `json:"mistral,omitempty"`

	Prompts PromptSettings `json:"prompts,omitempty"`

	// ImageGenerationProvider/ImageGeneration (ADR-073/ADR-075) : connexion
	// dédiée à la génération d'image (fournisseur/clé/modèle/URL de base),
	// INDÉPENDANTE de Provider/Anthropic/Mistral ci-dessus, qui servent la
	// génération de texte/JSON structuré (POST /v1/chat/completions, un
	// tout autre endpoint que l'Agents & Conversations API utilisée ici).
	// Un utilisateur peut ainsi garder Anthropic comme fournisseur de texte
	// actif tout en activant la génération d'image via Mistral, ou
	// l'inverse — les deux connexions ne se recouvrent pas. Seul "mistral"
	// est un fournisseur d'image valide aujourd'hui (validé côté API,
	// internal/api/router.go) : le champ existe déjà en prévision d'un
	// futur second fournisseur, plutôt que de devoir retoucher tout le
	// schéma de configuration à ce moment-là.
	ImageGenerationProvider string           `json:"imageGenerationProvider,omitempty"`
	ImageGeneration         ProviderSettings `json:"imageGeneration,omitempty"`
}

// Active renvoie les réglages du fournisseur actif, ou un ProviderSettings
// vide si aucun n'est configuré.
func (c *Config) Active() ProviderSettings {
	switch c.Provider {
	case "mistral":
		return c.Mistral
	case "anthropic":
		return c.Anthropic
	default:
		return ProviderSettings{}
	}
}

func path() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "pulse-missionmap", "config.json"), nil
}

// Load lit la configuration existante. Une configuration vide (aucun
// fichier trouvé) n'est pas une erreur : c'est l'état par défaut avant
// toute saisie de clé depuis l'interface.
func Load() (*Config, error) {
	p, err := path()
	if err != nil {
		return nil, err
	}

	data, err := os.ReadFile(p)
	if err != nil {
		if os.IsNotExist(err) {
			return &Config{}, nil
		}
		return nil, err
	}

	var c Config
	if err := json.Unmarshal(data, &c); err != nil {
		return nil, err
	}
	return &c, nil
}

// Save écrit la configuration avec des permissions restreintes (0600) : le
// fichier contient une clé API en clair.
func Save(c *Config) error {
	p, err := path()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}

	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o600)
}
