import { PromptEditor, type PromptFieldDef } from './PromptEditor'

// Un prompt donne au LLM le CONTEXTE et l'OBJECTIF d'une tâche (à qui elle
// s'adresse, ce qu'on cherche à produire et pourquoi) — distinct du skill
// associé à cette même tâche (voir SkillsPanel.tsx), qui détaille COMMENT
// l'accomplir. Les deux sont concaténés côté serveur au moment de l'appel
// (prompt puis skill, voir GenerateService.Generate*) — ADR-045.
const PROMPT_FIELDS: PromptFieldDef[] = [
  {
    key: 'processContext',
    title: 'Mission map — contexte & objectif',
    description: "Situe la tâche de construction de la mission map (à qui elle s'adresse, ce qu'on cherche à produire).",
  },
  {
    key: 'specificationContext',
    title: 'SSS — contexte & objectif',
    description: 'Situe la tâche de rédaction des besoins partie prenante (SSS).',
  },
  {
    key: 'userStoryContext',
    title: 'User Stories Gherkin — contexte & objectif',
    description: 'Situe la traduction de chaque SSS en User Stories au format Gherkin (scénario nominal + cas limites).',
  },
  {
    key: 'conopsScenariosContext',
    title: 'Scénarios opérationnels (CONOPS) — contexte & objectif',
    description: 'Situe la rédaction des scénarios opérationnels du CONOPS du produit à partir de ses missions.',
  },
  {
    key: 'conopsReviewContext',
    title: 'Revue contradictoire (CONOPS) — contexte & objectif',
    description: 'Situe la revue « équipe rouge » du CONOPS avant sa rédaction : chercher ce qui peut mal tourner.',
  },
  {
    key: 'conopsProofreadContext',
    title: 'Relecture du document (CONOPS) — contexte & objectif',
    description: 'Situe la relecture du document rédigé, du point de vue de l’exploitant qui le validera.',
  },
  {
    key: 'conopsDraftContext',
    title: 'Premier jet des champs (CONOPS) — contexte & objectif',
    description: 'Situe la rédaction d’un premier jet des champs vides du document, à partir de ce qu’il établit déjà.',
  },
  {
    key: 'conopsTargetContext',
    title: 'Cible d’une mission (CONOPS) — contexte & objectif',
    description: 'Situe la proposition de la Cible d’une mission : comment elle se déroulera avec le produit.',
  },
  {
    key: 'conopsBriefContext',
    title: 'Du brief au CONOPS — contexte & objectif',
    description: 'Situe la lecture d’un brief (note, compte rendu, cahier des charges) pour en tirer le cadrage et les missions.',
  },
  {
    key: 'testScenarioContext',
    title: 'Scénarios de test — contexte & objectif',
    description: 'Situe la tâche de rédaction des scénarios de test V&V.',
  },
  {
    key: 'painPointSolutionsContext',
    title: 'Solutions point de friction — contexte & objectif',
    description: "Situe la tâche de recherche de solutions à un point de friction (posture design créatif / problem solving).",
  },
  {
    key: 'imageGenerationContext',
    title: 'Génération d’image — contexte & objectif',
    description:
      "Situe la tâche de génération d'illustration (portrait de persona ou sketch de diagramme) auprès du modèle d'image.",
  },
  {
    key: 'visionRefinementContext',
    title: 'Vision produit — contexte & objectif',
    description: "Situe la tâche d'affinage d'un brouillon informel de vision produit.",
  },
  {
    key: 'kpiSuggestionsContext',
    title: 'Suggestions de KPI — contexte & objectif',
    description: 'Situe la tâche de suggestion de KPI à partir de la vision et des piliers du produit.',
  },
]

export function PromptsPanel() {
  return (
    <PromptEditor
      fields={PROMPT_FIELDS}
      hint={
        'Ces prompts donnent au LLM le CONTEXTE et l\'OBJECTIF de chaque tâche de génération assistée — voir ' +
        "l'onglet Skills pour la méthode détaillée de ces mêmes tâches, à laquelle ce texte est concaténé au " +
        'moment de l\'appel. Les adapter est une fonctionnalité avancée : un texte incohérent peut dégrader la ' +
        'qualité des propositions (voir ADR-045).'
      }
    />
  )
}
