import type { ChallengeCategory, ChallengeStatus, ConopsChallenge, ConopsDecisionShare, ConopsReviewContext, ConopsScenario, ConopsScenarioKind, DraftConopsChallenge, DraftConopsScenario, Product, ProductConops, Project } from '../../api/types'
import { normalizeScenarioKind } from '../../api/client'
import { nextCode } from './codes'
import { HYPOTHESIS_STATUS_LABEL, hypothesisStatus, statedHypotheses } from './conopsHypotheses'
import { DECISIONS, DECISION_LABEL, contextMissions, emptyScenario, newNeedId, newScenarioId, newStepId, nextScenarioCode, scenarioKindLabel, scenarioViews } from './conopsScenarios'

// --- Revue contradictoire (étape 4 — Éprouver) ---

export const CHALLENGE_CATEGORY_LABEL: Record<ChallengeCategory, string> = {
  failure: 'Panne non couverte',
  gap: 'Situation non couverte',
  assumption: 'Hypothèse fragile',
  decision: 'Point de décision',
  sync: 'Désynchronisation',
}

export const CHALLENGE_STATUS_LABEL: Record<ChallengeStatus, string> = {
  open: 'À trancher',
  retained: 'Retenue (le concept change)',
  risk: 'Acceptée comme risque',
  discarded: 'Écartée',
}

const CHALLENGE_CATEGORIES = Object.keys(CHALLENGE_CATEGORY_LABEL) as ChallengeCategory[]
export const challengeStatus = (ch: ConopsChallenge): ChallengeStatus => ch.status ?? 'open'
export const openChallenges = (c: ProductConops) => (c.challenges ?? []).filter((ch) => challengeStatus(ch) === 'open')

// Ce que l'équipe rouge reçoit : le cadrage, les missions et les scénarios
// retenus (étapes et point de décision en clair), les objections déjà
// relevées.
export function conopsReviewContext(product: Product, missions: Project[]): ConopsReviewContext {
  const c = product.conops
  const hypotheses = statedHypotheses(c).map((h) => ({
    code: h.code,
    text: h.text!.trim(),
    ...(h.risk?.trim() ? { risk: h.risk.trim() } : {}),
    status: HYPOTHESIS_STATUS_LABEL[hypothesisStatus(h)],
  }))
  return {
    productName: product.name,
    ...(c.problem?.trim() ? { problem: c.problem.trim() } : {}),
    ...(c.limitations?.trim() ? { limitations: c.limitations.trim() } : {}),
    ...(hypotheses.length > 0 ? { hypotheses } : {}),
    missions: contextMissions(product, missions),
    scenarios: scenarioViews(product, missions).map((v) => ({
      code: v.code,
      title: v.title,
      kind: scenarioKindLabel(v.kind),
      ...(v.missionName ? { mission: v.missionName } : {}),
      ...(v.trigger ? { trigger: v.trigger } : {}),
      steps: v.steps.map((st) => `${st.actor} : ${st.action || '…'}${st.decision ? ` (${DECISION_LABEL[st.decision]})` : ''}`),
      ...(v.decisionPoint ? { decisionPoint: v.decisionPoint } : {}),
      ...(v.outcome ? { outcome: v.outcome } : {}),
      ...(v.successCriterion ? { successCriterion: v.successCriterion } : {}),
    })),
    existingChallenges: (c.challenges ?? []).map((ch) => `${ch.code} — ${ch.title ?? ''} (${CHALLENGE_STATUS_LABEL[challengeStatus(ch)]})`),
  }
}

export const newChallenge = (existing: ConopsChallenge[]): ConopsChallenge => ({
  id: `chl_${crypto.randomUUID().slice(0, 8)}`,
  code: nextCode('OBJ', existing.map((ch) => ch.code)),
  status: 'open',
})

// Objections de l'IA → à trancher (OBJ-001…), catégorie inconnue neutralisée.
export function challengesFromDrafts(drafts: DraftConopsChallenge[], existing: ConopsChallenge[]): ConopsChallenge[] {
  const out: ConopsChallenge[] = []
  for (const d of drafts) {
    out.push({
      ...newChallenge([...existing, ...out]),
      title: d.title?.trim(),
      text: d.challenge?.trim(),
      ...(d.target?.trim() ? { target: d.target.trim() } : {}),
      ...(CHALLENGE_CATEGORIES.includes(d.category as ChallengeCategory) ? { category: d.category as ChallengeCategory } : {}),
      ...(d.suggestion?.trim() ? { suggestion: d.suggestion.trim() } : {}),
    })
  }
  return out
}

// « Traiter par un scénario » : la piste d'une objection devient un
// scénario à rédiger (famille déduite de la catégorie, mission du scénario
// visé sinon la première mission avec une Cible), et l'objection est
// retenue avec ce scénario pour raison.
const CATEGORY_KIND: Record<ChallengeCategory, ConopsScenarioKind> = {
  failure: 'failure',
  gap: 'exception',
  assumption: 'exception',
  decision: 'exception',
  sync: 'exception',
}

export function scenarioFromChallenge(ch: ConopsChallenge, product: Product, missions: Project[]): ConopsScenario {
  const targeted = product.conops.scenarios.find((sc) => sc.code === ch.target)
  const missionId = targeted?.missionId ?? missions.find((m) => m.target)?.id
  const sc = emptyScenario(product.conops.scenarios, missionId, ch.category ? CATEGORY_KIND[ch.category] : 'exception')
  return {
    ...sc,
    title: ch.title,
    rationale: `Objection ${ch.code} de la revue contradictoire : ${ch.text ?? ''}${ch.suggestion ? ` Piste : ${ch.suggestion}` : ''}`.trim(),
  }
}

// L'objection traitée par un scénario : le scénario est ajouté, l'objection
// retenue avec ce scénario pour raison (mode Expert, étape 4, et mode
// Express, « Vérifier » ; lot I2).
export function treatByScenario(product: Product, challengeId: string, missions: Project[]): { product: Product; scenario?: ConopsScenario } {
  const ch = (product.conops.challenges ?? []).find((x) => x.id === challengeId)
  if (!ch) return { product }
  const sc = scenarioFromChallenge(ch, product, missions)
  return {
    scenario: sc,
    product: {
      ...product,
      conops: {
        ...product.conops,
        scenarios: [...product.conops.scenarios, sc],
        challenges: (product.conops.challenges ?? []).map((x) => (x.id === ch.id ? { ...x, status: 'retained', reason: `Traitée par le scénario ${sc.code}.` } : x)),
      },
    },
  }
}

// Brouillons de l'IA → scénarios : mission retrouvée par son nom, étapes
// rattachées à l'activité de la Cible par sa ref (ignorée si inconnue),
// codes SCN à la suite des existants.
export function scenariosFromDrafts(drafts: DraftConopsScenario[], missions: Project[], existing: ConopsScenario[]): ConopsScenario[] {
  const out: ConopsScenario[] = []
  const norm = (x: string) => x.trim().toLowerCase()
  for (const d of drafts) {
    const mission = missions.find((m) => m.name === d.mission) ?? missions.find((m) => norm(m.name) === norm(d.mission ?? ''))
    const activities = new Set((mission?.target?.activities ?? []).map((a) => a.id))
    out.push({
      id: newScenarioId(),
      code: nextScenarioCode([...existing, ...out]),
      title: d.title,
      kind: normalizeScenarioKind(d.kind) ?? 'nominal',
      missionId: mission?.id,
      rationale: d.rationale,
      trigger: d.trigger,
      steps: (d.steps ?? []).map((st) => ({
        id: newStepId(),
        activityId: st.activityRef && activities.has(st.activityRef) ? st.activityRef : undefined,
        actor: st.actor,
        action: st.action,
        decision: DECISIONS.includes(st.decision as ConopsDecisionShare) ? (st.decision as ConopsDecisionShare) : undefined,
      })),
      ...(d.decisionPoint?.who?.trim() ? { decisionPoint: d.decisionPoint } : {}),
      outcome: d.outcome,
      successCriterion: d.successCriterion,
      needs: (d.needs ?? []).filter((n) => n.trim()).map((text) => ({ id: newNeedId(), text: text.trim() })),
      specificationIds: [],
    })
  }
  return out
}
