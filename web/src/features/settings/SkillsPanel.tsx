import { PromptEditor, type PromptFieldDef } from './PromptEditor'

// Les 8 skills correspondent exactement aux 8 capacités de génération
// assistée exposées par le backend (internal/llm/prompts.go +
// image_prompts.go, ADR-073/ADR-074 ; Phase 2 du plan Produit/Vision/KPI
// pour visionRefinement/kpiSuggestions) : ce sont des emplacements fixes —
// éditer et réinitialiser leur texte est ce que permet le mode CRUD
// demandé ici (Read : texte actuel : Update : édition + Enregistrer ;
// Delete : Réinitialiser retire la personnalisation, revient au texte par
// défaut). Un skill est la MÉTHODE détaillée d'une tâche (étapes, règles
// de rédaction, format de sortie — pour imageGeneration, les règles de
// STYLE de l'illustration) — voir PromptsPanel.tsx pour le contexte et
// l'objectif de ces mêmes tâches, concaténés au skill au moment de l'appel
// (ADR-045).
const SKILL_FIELDS: PromptFieldDef[] = [
  {
    key: 'process',
    title: 'Construire la mission map',
    description:
      "Extrait personas, phases, activités et interactions à partir d'une description en langage naturel — utilisé par l'action « Générer » d'une mission et par la mise à jour du diagramme.",
  },
  {
    key: 'specification',
    title: 'Construire les SSS',
    description: 'Propose des besoins partie prenante (SSS, format INCOSE) pour les activités du diagramme.',
  },
  {
    key: 'userStory',
    title: 'Construire les User Stories Gherkin',
    description:
      'Traduit chaque SSS en une ou plusieurs User Stories (En tant que / Je veux / Afin de) avec scénarios Gherkin en français — un nominal et des cas limites — et critères d’acceptation.',
  },
  {
    key: 'conopsScenarios',
    title: 'Construire les scénarios opérationnels (CONOPS)',
    description:
      'Propose 5 à 10 scénarios (nominal, charge, exception, panne, maintenance) à partir des missions du produit — ou 1 à 3 pour une case de la grille de couverture —, sans solution technique.',
  },
  {
    key: 'conopsReview',
    title: 'Mener la revue contradictoire (CONOPS)',
    description:
      'Joue l’équipe rouge : 4 à 8 objections (pannes, situations non couvertes, hypothèses fragiles, points de décision flous, désynchronisations), chacune avec une piste, à trancher par l’équipe.',
  },
  {
    key: 'conopsProofread',
    title: 'Relire le document (CONOPS)',
    description:
      'Relit le document tel que l’exploitant le lira : 3 à 12 remarques (clarté, jargon, cohérence entre sections, affirmations invérifiables, manques), déposées en commentaires de section.',
  },
  {
    key: 'conopsDraft',
    title: 'Rédiger un premier jet des champs (CONOPS)',
    description:
      'Propose un premier jet des champs vides ou trop sommaires (« Combler les manques », « Réparer ») à partir du document, sans inventer de chiffre (« [à chiffrer] ») ni de référence ; chaque proposition reste marquée jusqu’à sa relecture.',
  },
  {
    key: 'conopsTarget',
    title: 'Proposer la Cible d’une mission (CONOPS)',
    description:
      'À partir de l’Actuel, des irritants et du cadrage : activités gardées, transformées, retirées ou nouvelles, version du produit qui prend en charge chacune (ou « hors produit »), enchaînement de bout en bout.',
  },
  {
    key: 'conopsBrief',
    title: 'Lire un brief (CONOPS)',
    description:
      'Tire d’un brief le problème, les exclusions, les limitations, la justification du changement, les hypothèses, et 1 à 3 missions décrites dans leur état actuel avec leurs irritants — sans rien inventer.',
  },
  {
    key: 'testScenario',
    title: 'Construire les scénarios de test',
    description:
      'Propose des scénarios de test de vérification/validation (V&V), avec critères d’acceptation, pour chaque spécification et chacune de ses User Stories.',
  },
  {
    key: 'painPointSolutions',
    title: 'Résoudre un point de friction',
    description:
      "Propose 5 solutions structurelles à un point de friction (design créatif / creative problem solving) — la formalisation en SSS + test de la solution choisie, elle, n'est pas personnalisable.",
  },
  {
    key: 'imageGeneration',
    title: 'Génération d’image',
    description:
      "Règles de style de l'illustration générée (portrait de persona ou sketch de diagramme) — les données propres à chaque usage (nom/fiche du persona, contenu du diagramme) restent fixes, pas personnalisables.",
  },
  {
    key: 'visionRefinement',
    title: 'Affiner la vision produit',
    description: "Affine un brouillon informel de vision produit (énoncé, différenciateurs, piliers stratégiques).",
  },
  {
    key: 'kpiSuggestions',
    title: 'Suggérer des KPI',
    description: 'Propose des KPI pertinents à partir de la vision et des piliers stratégiques déjà définis.',
  },
]

export function SkillsPanel() {
  return (
    <PromptEditor
      fields={SKILL_FIELDS}
      hint={
        'Ces consignes ("skills") détaillent COMMENT le LLM doit accomplir chaque tâche de génération assistée ' +
        '(étapes, règles de rédaction, format de sortie) — voir l\'onglet Prompts pour le contexte et l\'objectif ' +
        'de ces mêmes tâches. Les adapter est une fonctionnalité avancée : un texte incohérent peut dégrader la ' +
        "qualité des propositions, voire empêcher la mise à jour incrémentale du diagramme de fonctionner " +
        'correctement (voir ADR-040).'
      }
    />
  )
}
