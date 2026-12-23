import type { ConopsDecisionShare, ConopsScenario, Product, Project, ProjectVariant } from '../../api/types'
import { effectiveDecision, stepActionText, stepActorName } from '../products/conops'

// Scénario opérationnel du CONOPS affiché sur le diagramme Cible (demande
// utilisateur : « comment intégrer les scénarios Ops dans les diagrammes
// de Mission Map ? », recommandation A validée). Aucune donnée nouvelle :
// les étapes pointent déjà les activités de la Cible ; ce calcul dit
// seulement quoi surligner. Pur et sans React, partagé par le diagramme
// interactif et le rendu en lecture seule (export PNG/Word).

export interface ScenarioStepOnMap {
  // Numéro d'étape, à partir de 1.
  number: number
  activityId?: string
  actor: string
  action: string
  decision: ConopsDecisionShare
}

export interface ScenarioOverlay {
  scenario: ConopsScenario
  steps: ScenarioStepOnMap[]
  // Activité → numéros des étapes qui la parcourent.
  stepsByActivity: Map<string, number[]>
  // Activité → qui décide à sa première étape.
  decisionByActivity: Map<string, ConopsDecisionShare>
  // Échanges (interactions) empruntés d'une étape à la suivante.
  pathEdgeIds: Set<string>
  // Étapes consécutives sans échange dessiné entre leurs activités : ce
  // que la carte ne dit pas encore (tracé en pointillé).
  virtualLinks: { id: string; source: string; target: string; fromStep: number }[]
  // Étapes sans activité de la carte (hors carte, ou activité disparue).
  offMap: ScenarioStepOnMap[]
}

// Scénarios retenus d'une mission, dans l'ordre du CONOPS (une option
// écartée ne se montre pas sur la carte).
export function missionScenarios(product: Pick<Product, 'conops'> | null | undefined, missionId: string): ConopsScenario[] {
  return (product?.conops?.scenarios ?? []).filter((sc) => sc.missionId === missionId && sc.status !== 'discarded')
}

// mission : le vrai projet (avec sa Cible), pour relire acteur, libellé et
// décision comme le CONOPS ; displayed : les collections affichées (la
// Cible, via le projet de travail).
export function computeScenarioOverlay(
  scenario: ConopsScenario,
  mission: Project,
  displayed: Pick<ProjectVariant, 'activities' | 'interactions'>,
): ScenarioOverlay {
  const onMap = new Set(displayed.activities.map((a) => a.id))
  const steps: ScenarioStepOnMap[] = scenario.steps.map((st, i) => ({
    number: i + 1,
    activityId: st.activityId && onMap.has(st.activityId) ? st.activityId : undefined,
    actor: stepActorName(st, mission) || '?',
    action: stepActionText(st, mission) || '…',
    decision: effectiveDecision(st, mission),
  }))
  const stepsByActivity = new Map<string, number[]>()
  const decisionByActivity = new Map<string, ConopsDecisionShare>()
  for (const st of steps) {
    if (!st.activityId) continue
    stepsByActivity.set(st.activityId, [...(stepsByActivity.get(st.activityId) ?? []), st.number])
    if (!decisionByActivity.has(st.activityId)) decisionByActivity.set(st.activityId, st.decision)
  }
  const pathEdgeIds = new Set<string>()
  const virtualLinks: ScenarioOverlay['virtualLinks'] = []
  for (let i = 0; i + 1 < steps.length; i++) {
    const from = steps[i].activityId
    const to = steps[i + 1].activityId
    if (!from || !to || from === to) continue
    const edge = displayed.interactions.find((it) => it.fromActivityId === from && it.toActivityId === to)
    if (edge) pathEdgeIds.add(edge.id)
    else virtualLinks.push({ id: `scenario-link-${i + 1}`, source: from, target: to, fromStep: i + 1 })
  }
  return { scenario, steps, stepsByActivity, decisionByActivity, pathEdgeIds, virtualLinks, offMap: steps.filter((st) => !st.activityId) }
}

// État d'une carte sous scénario : étape courante de la lecture, parcourue
// par le scénario, ou hors scénario (estompée).
export type ScenarioCardState = 'current' | 'in' | 'out'

export interface ScenarioCardData {
  steps: number[]
  decision?: ConopsDecisionShare
  state: ScenarioCardState
}

export function scenarioCardData(overlay: ScenarioOverlay, activityId: string, currentStep: number | null): ScenarioCardData {
  const numbers = overlay.stepsByActivity.get(activityId) ?? []
  const current = currentStep !== null && overlay.steps[currentStep]?.activityId === activityId
  return {
    steps: numbers,
    decision: overlay.decisionByActivity.get(activityId),
    state: current ? 'current' : numbers.length > 0 ? 'in' : 'out',
  }
}
