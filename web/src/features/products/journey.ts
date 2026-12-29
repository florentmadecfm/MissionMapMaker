import type { ConopsCheck } from './conops'

// Parcours CONOPS d'un produit (refonte ergonomique validée : « un produit =
// un CONOPS = un parcours en 6 étapes ») — de la carte des missions aux
// scénarios opérationnels, jusqu'au CONOPS puis aux exigences et essais.
// Chaque étape a une question à trancher (repris de l'état de l'art fourni
// par l'utilisateur) et un seul endroit de saisie ; rien n'est bloquant.

export type JourneyStep = 'cadrer' | 'cartographier' | 'scenariser' | 'eprouver' | 'rediger' | 'exiger'

export interface JourneyStepDef {
  id: JourneyStep
  number: number
  label: string
  // Sous-titre : ce que l'étape contient (reprend les anciens noms
  // d'onglets — Stratégie, CONOPS, Spécification et VV — pour qu'on s'y
  // retrouve).
  subtitle: string
  question: string
  // Gate de revue (losange dans le graphe du parcours) : on n'écrit le
  // document qu'après avoir éprouvé le concept.
  gate?: boolean
}

export const JOURNEY_STEPS: JourneyStepDef[] = [
  { id: 'cadrer', number: 1, label: 'Cadrer', subtitle: 'Stratégie et hypothèses', question: 'Que tient-on pour vrai, et que s’interdit-on ?' },
  {
    id: 'cartographier',
    number: 2,
    label: 'Cartographier',
    subtitle: 'Missions Actuel → Cible',
    question: 'Comment se déroule chaque mission, sans puis avec le produit ?',
  },
  { id: 'scenariser', number: 3, label: 'Scénariser', subtitle: 'Scénarios opérationnels', question: 'Qu’est-ce qui peut se passer ?' },
  {
    id: 'eprouver',
    number: 4,
    label: 'Éprouver',
    subtitle: 'Revue et synchronisation',
    question: 'Le concept tient-il face à ce qui peut mal tourner ?',
    gate: true,
  },
  { id: 'rediger', number: 5, label: 'Rédiger', subtitle: 'Document CONOPS', question: 'Le document est-il prêt à être validé par l’exploitant ?' },
  {
    id: 'exiger',
    number: 6,
    label: 'Exiger et essayer',
    subtitle: 'Spécification et VV',
    question: 'Que faut-il construire, et comment le vérifier ?',
  },
]

// Étape à laquelle chaque contrôle de bonne pratique (conopsChecklist) se
// règle : l'indicateur d'une étape dit ce qu'il y reste à faire.
export const CHECK_STEP: Record<string, JourneyStep> = {
  problem: 'cadrer',
  justification: 'cadrer',
  exclusions: 'cadrer',
  hypotheses: 'cadrer',
  risks: 'cadrer',
  riskMitigation: 'cadrer',
  moe: 'cadrer',
  moeHorizon: 'cadrer',
  moeMeasured: 'cartographier',
  missions: 'cartographier',
  scope: 'cartographier',
  irritants: 'cartographier',
  figures: 'cartographier',
  actors: 'cartographier',
  systems: 'cartographier',
  scenarios: 'scenariser',
  degraded: 'scenariser',
  coverage: 'scenariser',
  scenarioDetails: 'scenariser',
  orphanSteps: 'scenariser',
  duplicates: 'scenariser',
  degradedDiffers: 'scenariser',
  decisionMakers: 'scenariser',
  successMeasurable: 'scenariser',
  modes: 'scenariser',
  review: 'eprouver',
  fallenHypotheses: 'eprouver',
  environment: 'rediger',
  support: 'rediger',
  validation: 'rediger',
  length: 'rediger',
  analysis: 'rediger',
  impacts: 'rediger',
  goneRoles: 'rediger',
  references: 'rediger',
  reviewApproved: 'rediger',
  comments: 'rediger',
  aiReviewed: 'rediger',
  aiHoles: 'rediger',
  substance: 'rediger',
  concept: 'rediger',
  acronyms: 'rediger',
  needs: 'exiger',
}

export interface StepStatus {
  done: number
  total: number
}

export function journeyStatus(checks: ConopsCheck[]): Record<JourneyStep, StepStatus> {
  const status = Object.fromEntries(JOURNEY_STEPS.map((s) => [s.id, { done: 0, total: 0 }])) as Record<JourneyStep, StepStatus>
  for (const c of checks) {
    const step = CHECK_STEP[c.id]
    if (!step) continue
    status[step].total++
    if (c.ok) status[step].done++
  }
  return status
}

export const stepDef = (id: JourneyStep) => JOURNEY_STEPS.find((s) => s.id === id)!

// « Prêt à valider » : toutes les bonnes pratiques tenues, sauf la
// validation elle-même (c'est l'étape suivante). Sinon, ce qui reste à
// reprendre, regroupé par étape du parcours (dans l'ordre).
export interface Readiness {
  ready: boolean
  pending: { step: JourneyStep; labels: string[] }[]
}

// Mode Express : seules les bonnes pratiques essentielles retiennent le
// document (un contrôle sans niveau compte comme essentiel) ; les autres
// sont des améliorations.
export function conopsReadiness(checks: ConopsCheck[]): Readiness {
  const blocking = checks.filter((c) => (c.level ?? 'essential') === 'essential')
  const pending = JOURNEY_STEPS.map((s) => ({
    step: s.id,
    labels: blocking.filter((c) => !c.ok && c.id !== 'validation' && (CHECK_STEP[c.id] ?? 'rediger') === s.id).map((c) => c.label),
  })).filter((p) => p.labels.length > 0)
  return { ready: pending.length === 0, pending }
}
