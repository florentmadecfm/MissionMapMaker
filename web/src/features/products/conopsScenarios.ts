import type { Activity, Actor, ConopsDecisionShare, ConopsHypothesis, ConopsMode, ConopsScenario, ConopsScenarioContext, ConopsScenarioKind, ConopsScenarioStep, Product, ProductConops, Project, ProjectVariant } from '../../api/types'
import { nextCode } from './codes'
import { versionLabel, versionState } from './productVersions'
import { actorOf, bare, isOut, mid, nb, sortedActivities } from './conopsShared'
import { HYPOTHESIS_STATUS_LABEL, hypothesisStatus, statedHypotheses } from './conopsHypotheses'

// --- Scénarios opérationnels (§6) ---

// Familles d'un CONOPS système (état de l'art fourni) — ordre de la grille
// de couverture.
export const SCENARIO_KIND_LABEL: Record<ConopsScenarioKind, string> = {
  nominal: 'Nominal',
  load: 'Charge',
  exception: 'Exception',
  failure: 'Panne',
  maintenance: 'Maintenance',
}

export const SCENARIO_KIND_HINT: Record<ConopsScenarioKind, string> = {
  nominal: 'Le déroulé le plus fréquent.',
  load: 'Pic de charge, afflux, saturation.',
  exception: 'Cas hors norme : information manquante ou erronée, refus, annulation, acteur absent, urgence.',
  failure: 'Panne d’un système ou d’un moyen, et le mode dégradé qui s’ensuit.',
  maintenance: 'Mise à jour, intervention, reprise après un arrêt.',
}

// Libellé d'une famille, y compris les anciennes valeurs (versions figées).
const LEGACY_KIND_LABEL: Record<string, string> = { degraded: 'Dégradé', exceptional: 'Exceptionnel' }
export const scenarioKindLabel = (kind: string | undefined) =>
  SCENARIO_KIND_LABEL[(kind ?? 'nominal') as ConopsScenarioKind] ?? LEGACY_KIND_LABEL[kind ?? ''] ?? kind ?? 'Nominal'

// Retenu par défaut ; une option écartée reste listée avec sa raison
// (§6, « Options écartées ») mais sort du récit, des cartes et des tests.
export const isRetained = (sc: ConopsScenario) => sc.status !== 'discarded'
export const retainedScenarios = (c: Pick<ProductConops, 'scenarios'>) => c.scenarios.filter(isRetained)
export const discardedScenarios = (c: Pick<ProductConops, 'scenarios'>) => c.scenarios.filter((sc) => !isRetained(sc))

// Grille de couverture : pour chaque mission qui a une Cible, ses
// scénarios retenus par famille.
export interface CoverageRow {
  mission: Project
  cells: Record<ConopsScenarioKind, ConopsScenario[]>
}

export function scenarioCoverage(product: Product, missions: Project[]): CoverageRow[] {
  const retained = retainedScenarios(product.conops)
  return missions
    .filter((m) => m.target)
    .map((m) => ({
      mission: m,
      cells: Object.fromEntries(KINDS.map((k) => [k, retained.filter((sc) => sc.missionId === m.id && (sc.kind ?? 'nominal') === k)])) as Record<
        ConopsScenarioKind,
        ConopsScenario[]
      >,
    }))
}

// Lot I2 : cases de la grille qu'un CONOPS ne peut pas laisser vides —
// le nominal de chaque mission, et au moins une exception ou une panne (le
// mode dégradé). La case dégradée manquante se propose en « panne ».
export interface CoverageGap {
  mission: Project
  kind: 'nominal' | 'failure'
}
export function coverageGaps(product: Product, missions: Project[]): CoverageGap[] {
  return scenarioCoverage(product, missions).flatMap((row) => [
    ...(row.cells.nominal.length === 0 ? [{ mission: row.mission, kind: 'nominal' as const }] : []),
    ...(row.cells.exception.length + row.cells.failure.length === 0 ? [{ mission: row.mission, kind: 'failure' as const }] : []),
  ])
}

export const DECISION_LABEL: Record<ConopsDecisionShare, string> = {
  human: 'une personne décide',
  system: 'le système décide',
  shared: 'le système propose, une personne valide',
}

export const DECISIONS: ConopsDecisionShare[] = ['human', 'system', 'shared']
export const KINDS: ConopsScenarioKind[] = ['nominal', 'load', 'exception', 'failure', 'maintenance']

interface ScenarioStepView {
  activityId?: string
  activityName?: string
  actor: string
  action: string
  // Lot I4 : seulement le partage SAISI. Le document n'affirme pas
  // « une personne décide » là où personne ne l'a dit (l'audit qualité
  // trouvait ce défaut sous chaque étape) ; l'éditeur et la carte gardent
  // le défaut par type d'acteur, présenté comme tel (effectiveDecision).
  decision?: ConopsDecisionShare
}

export interface ScenarioView {
  id: string
  code: string
  title: string
  kind: ConopsScenarioKind
  missionName?: string
  rationale: string
  trigger: string
  steps: ScenarioStepView[]
  // « Le chef de salle décide, à la réception du refus, sur le motif
  // affiché » — vide si aucun point de décision n'est saisi.
  decisionPoint: string
  outcome: string
  successCriterion: string
  needs: string[]
  // Hypothèses dont ce scénario est le scénario de rechange.
  hypotheses: string[]
  // Codes des SSS liées et des tests qui les vérifient (liens morts ignorés).
  specs: string[]
  tests: string[]
}

const scenarioMission = (sc: ConopsScenario, missions: Project[]) => missions.find((m) => m.id === sc.missionId)

// Qui décide à cette étape : la valeur saisie, sinon le type de l'acteur
// (un système décide seul, une personne décide) — décision validée :
// partage saisi par étape, avec le type d'acteur pour défaut.
export function effectiveDecision(step: ConopsScenarioStep, mission: Project | undefined): ConopsDecisionShare {
  return statedDecision(step) ?? (stepActor(step, mission)?.kind === 'system' ? 'system' : 'human')
}

// Le partage de la décision tel qu'il a été saisi (ou proposé par l'IA).
const statedDecision = (step: ConopsScenarioStep): ConopsDecisionShare | undefined =>
  step.decision && DECISIONS.includes(step.decision) ? step.decision : undefined

// Une étape liée à une activité de la Cible en suit l'état courant : son
// acteur et son libellé sont relus dans la mission à chaque affichage
// (renommer l'acteur ou l'activité met le scénario à jour) ; seule une
// saisie explicite dans l'étape les remplace.
function stepActivity(step: ConopsScenarioStep, mission: Project | undefined): Activity | undefined {
  return step.activityId ? mission?.target?.activities.find((a) => a.id === step.activityId) : undefined
}

function stepActor(step: ConopsScenarioStep, mission: Project | undefined): Actor | undefined {
  const variant = mission?.target ?? mission
  const typed = (step.actor ?? '').trim().toLowerCase()
  if (typed) return variant?.actors.find((a) => a.name.trim().toLowerCase() === typed)
  const activity = stepActivity(step, mission)
  return activity && variant ? actorOf(variant, activity) : undefined
}

export function stepActorName(step: ConopsScenarioStep, mission: Project | undefined): string {
  return step.actor?.trim() || stepActor(step, mission)?.name || ''
}

export function stepActionText(step: ConopsScenarioStep, mission: Project | undefined): string {
  return step.action?.trim() || stepActivity(step, mission)?.name || ''
}

// document : les étapes posées sur une activité hors produit sont retirées.
function decisionPointText(dp: ConopsScenario['decisionPoint']): string {
  const who = dp?.who?.trim()
  if (!who) return ''
  const what = dp?.what?.trim()
  const when = dp?.when?.trim()
  const info = dp?.information?.trim()
  // Lot K4 : « Chef de salle décide de regrouper les appels, au 5e appel… »
  return `${who} décide${what ? ` ${mid(bare(what))}` : ''}${when ? `, ${bare(when)}` : ''}${info ? `, sur la base de : ${bare(info)}` : ''}.`
}

// Lot K1 (2e audit qualité) : étape posée sur une activité qui n'est plus
// sur la carte Cible (activité supprimée, Cible reproposée par l'IA) et
// sans texte saisi — rendue « ? : … » dans le document avant ce lot.
const ORPHAN_STEP_TEXT = 'étape dont l’activité a été retirée de la carte Cible'
function isOrphanStep(step: ConopsScenarioStep, mission: Project | undefined): boolean {
  return Boolean(step.activityId) && !stepActivity(step, mission) && !step.action?.trim()
}

export interface OrphanSteps {
  scenario: ConopsScenario
  stepIds: string[]
}

export function orphanSteps(product: Product, missions: Project[]): OrphanSteps[] {
  return retainedScenarios(product.conops).flatMap((sc) => {
    const mission = scenarioMission(sc, missions)
    if (!mission) return []
    const stepIds = sc.steps.filter((st) => isOrphanStep(st, mission)).map((st) => st.id)
    return stepIds.length > 0 ? [{ scenario: sc, stepIds }] : []
  })
}

// Retire les étapes orphelines (Vérifier, en un clic).
export function withoutOrphanSteps(c: ProductConops, orphans: OrphanSteps[]): ProductConops {
  const drop = new Set(orphans.flatMap((o) => o.stepIds))
  return { ...c, scenarios: c.scenarios.map((sc) => (sc.steps.some((st) => drop.has(st.id)) ? { ...sc, steps: sc.steps.filter((st) => !drop.has(st.id)) } : sc)) }
}

// Lot K2 (2e audit qualité) : deux scénarios retenus qui racontent la
// même chose — même titre, ou même mission, même famille et mêmes étapes
// (l'IA repropose parfois un scénario déjà là sous un autre nom).
const normText = (s: string | undefined) => (s ?? '').trim().toLocaleLowerCase('fr').replace(/\s+/g, ' ')
const stepsKey = (sc: ConopsScenario) => sc.steps.map((st) => st.activityId || normText(st.action)).join('|')
export function duplicateScenarios(c: ProductConops): [ConopsScenario, ConopsScenario][] {
  const retained = retainedScenarios(c)
  const pairs: [ConopsScenario, ConopsScenario][] = []
  retained.forEach((a, i) =>
    retained.slice(i + 1).forEach((b) => {
      const sameTitle = normText(a.title) !== '' && normText(a.title) === normText(b.title)
      const sameStory = a.missionId === b.missionId && (a.kind ?? 'nominal') === (b.kind ?? 'nominal') && a.steps.length >= 2 && stepsKey(a) === stepsKey(b)
      if (sameTitle || sameStory) pairs.push([a, b])
    }),
  )
  return pairs
}

// Lot K2 : une panne ou une exception qui déroule exactement les étapes
// d'un nominal de la même mission ne montre aucun mode dégradé.
export function degradedLikeNominal(c: ProductConops): { scenario: ConopsScenario; nominal: ConopsScenario }[] {
  const retained = retainedScenarios(c)
  return retained.flatMap((sc) => {
    if ((sc.kind !== 'failure' && sc.kind !== 'exception') || sc.steps.length === 0) return []
    const nominal = retained.find((n) => (n.kind ?? 'nominal') === 'nominal' && n.missionId === sc.missionId && stepsKey(n) === stepsKey(sc))
    return nominal ? [{ scenario: sc, nominal }] : []
  })
}

export function scenarioViews(product: Product, missions: Project[], document = false): ScenarioView[] {
  return retainedScenarios(product.conops).map((sc) => {
    const mission = scenarioMission(sc, missions)
    const target = mission?.target
    const steps = document
      ? sc.steps.filter((st) => {
          const a = target?.activities.find((x) => x.id === st.activityId)
          return !a || !isOut(product, a)
        })
      : sc.steps
    const specs = product.specifications.filter((sp) => sc.specificationIds.includes(sp.id))
    const specIds = new Set(specs.map((sp) => sp.id))
    return {
      id: sc.id,
      code: sc.code,
      title: sc.title?.trim() || '(sans titre)',
      kind: sc.kind ?? 'nominal',
      missionName: mission?.name,
      rationale: sc.rationale?.trim() ?? '',
      trigger: sc.trigger?.trim() ?? '',
      steps: steps.map((st) =>
        isOrphanStep(st, mission)
          ? // Lot K1 : l'activité de l'étape a quitté la carte — le document
            // le dit au lieu d'afficher « ? : … ».
            { activityId: st.activityId, actor: '[À compléter]', action: ORPHAN_STEP_TEXT }
          : {
              activityId: st.activityId,
              activityName: target?.activities.find((a) => a.id === st.activityId)?.name,
              actor: stepActorName(st, mission) || '?',
              action: stepActionText(st, mission),
              decision: statedDecision(st),
            },
      ),
      decisionPoint: decisionPointText(sc.decisionPoint),
      outcome: sc.outcome?.trim() ?? '',
      successCriterion: sc.successCriterion?.trim() ?? '',
      needs: (sc.needs ?? []).map((n) => n.text?.trim() ?? '').filter(Boolean),
      hypotheses: statedHypotheses(product.conops)
        .filter((h) => h.scenarioId === sc.id)
        .map((h) => h.code),
      specs: specs.map((sp) => sp.code),
      tests: product.testScenarios.filter((t) => specIds.has(t.specificationId)).map((t) => t.code),
    }
  })
}

// Synthèse « qui décide quoi » par acteur : les points de décision des
// scénarios (qui tranche, dans quel scénario, à quel moment), puis le
// partage saisi étape par étape. Lot I4 : une étape sans partage saisi ne
// compte pas — rien n'est déduit du type de l'acteur.
export function decisionShares(product: Product, missions: Project[], document = false): string[] {
  const byActor = new Map<string, { points: string[]; shares: Record<ConopsDecisionShare, number> }>()
  const row = (actor: string) => {
    const key = actor.trim()
    const r = byActor.get(key) ?? { points: [], shares: { human: 0, system: 0, shared: 0 } }
    byActor.set(key, r)
    return r
  }
  for (const sc of retainedScenarios(product.conops)) {
    const who = sc.decisionPoint?.who?.trim()
    if (who) row(who).points.push(`${sc.code}${sc.decisionPoint?.when?.trim() ? ` (${bare(sc.decisionPoint.when)})` : ''}`)
  }
  for (const v of scenarioViews(product, missions, document)) for (const st of v.steps) if (st.decision) row(st.actor).shares[st.decision]++
  // Lot K3 : deux phrases — les décisions clés, puis le partage aux
  // étapes ; mêlées (« …SCN-006 (avant la relève) ; 4 étapes où… »), on
  // lisait les étapes comme un détail du dernier scénario.
  return [...byActor.entries()].map(([actor, r]) => {
    const shares = DECISIONS.filter((d) => r.shares[d] > 0).map((d) => `${nb(r.shares[d], 'étape')} où ${DECISION_LABEL[d]}`)
    const points = r.points.length > 0 ? `${actor} décide dans ${r.points.join(', ')}.` : ''
    if (shares.length === 0) return points
    return points ? `${points} Aux étapes des scénarios : ${shares.join(' ; ')}.` : `${actor}, aux étapes des scénarios : ${shares.join(' ; ')}.`
  })
}

export const nextScenarioCode = (scenarios: ConopsScenario[]) => nextCode('SCN', scenarios.map((s) => s.code))
export const newHypothesis = (hypotheses: ConopsHypothesis[]): ConopsHypothesis => ({
  id: `hyp_${crypto.randomUUID().slice(0, 8)}`,
  code: nextCode('HYP', hypotheses.map((h) => h.code)),
  status: 'to_check',
})
export const newScenarioId = () => `scn_${crypto.randomUUID().slice(0, 8)}`
export const newStepId = () => `stp_${crypto.randomUUID().slice(0, 8)}`

// --- Modes de fonctionnement (lot D, IEEE 1362 §5.4) ---

export const newModeId = () => `mode_${crypto.randomUUID().slice(0, 8)}`

// Modes proposés d'après les familles des scénarios retenus : normal
// (nominal, charge, exception), dégradé (panne), maintenance — seulement
// ceux qu'un scénario illustre et qui n'existent pas déjà (par leur nom).
export function suggestedModes(scenarios: ConopsScenario[], existing: ConopsMode[] = []): ConopsMode[] {
  const retained = scenarios.filter(isRetained)
  const of = (kinds: ConopsScenarioKind[]) => retained.filter((sc) => kinds.includes(sc.kind ?? 'nominal')).map((sc) => sc.id)
  const candidates = [
    { name: 'Normal', description: 'Fonctionnement courant, y compris en pic d’activité et dans les cas hors norme.', ids: of(['nominal', 'load', 'exception']) },
    { name: 'Dégradé', description: 'Une partie du système est indisponible : la mission continue sans elle.', ids: of(['failure']) },
    { name: 'Maintenance', description: 'Le produit est mis à jour, réparé ou contrôlé.', ids: of(['maintenance']) },
  ]
  const taken = new Set(existing.map((m) => m.name?.trim().toLocaleLowerCase('fr')))
  return candidates
    .filter((c) => c.ids.length > 0 && !taken.has(c.name.toLocaleLowerCase('fr')))
    .map((c) => ({ id: newModeId(), name: c.name, description: c.description, scenarioIds: c.ids }))
}

// Chemin principal de la Cible : les activités dans l'ordre des phases,
// sans celles qu'on n'atteint QUE par une alternative conditionnelle
// (elles relèvent d'un scénario dégradé, pas du nominal).
function mainPath(target: ProjectVariant): Activity[] {
  const incoming = new Map<string, { conditional: number; plain: number }>()
  for (const i of target.interactions) {
    const c = incoming.get(i.toActivityId) ?? { conditional: 0, plain: 0 }
    if (i.condition?.trim()) c.conditional++
    else c.plain++
    incoming.set(i.toActivityId, c)
  }
  return sortedActivities(target).filter((a) => {
    const c = incoming.get(a.id)
    return !c || c.plain > 0 || c.conditional === 0
  })
}

// Scénario nominal pré-rempli depuis le chemin de la mission — un point
// de départ à raconter, pas un scénario fini (déclencheur et résultat à
// écrire par l'équipe avec l'exploitant).
export function scenarioFromPath(mission: Project, existing: ConopsScenario[]): ConopsScenario {
  const target = mission.target
  const steps: ConopsScenarioStep[] = target
    ? mainPath(target).map((a) => ({ id: newStepId(), activityId: a.id }))
    : []
  return {
    id: newScenarioId(),
    code: nextScenarioCode(existing),
    title: `${mission.name} — déroulé nominal`,
    kind: 'nominal',
    missionId: mission.id,
    steps,
    needs: [],
    specificationIds: [],
  }
}

export function emptyScenario(existing: ConopsScenario[], missionId?: string, kind: ConopsScenarioKind = 'exception'): ConopsScenario {
  return { id: newScenarioId(), code: nextScenarioCode(existing), kind, missionId, steps: [], needs: [], specificationIds: [] }
}

export const newNeedId = () => `need_${crypto.randomUUID().slice(0, 8)}`

// SSS tracées par les activités des étapes (Activity.traceLinks) : la
// proposition de liens « depuis le chemin » du scénario.
export function suggestedSpecIds(sc: ConopsScenario, mission: Project | undefined, product: Product): string[] {
  const activityIds = new Set(sc.steps.map((st) => st.activityId).filter(Boolean))
  const ids = new Set((mission?.target?.activities ?? []).filter((a) => activityIds.has(a.id)).flatMap((a) => a.traceLinks))
  return product.specifications.filter((sp) => ids.has(sp.id)).map((sp) => sp.id)
}

// Contexte envoyé à l'IA : la Cible de chaque mission (activités dans
// l'ordre avec leur ref = id, acteur, version), ses alternatives, les
// irritants de l'Actuel, et les scénarios déjà rédigés.
export function conopsScenarioContext(
  product: Product,
  missions: Project[],
  focus?: { missionId: string; kind: ConopsScenarioKind },
): ConopsScenarioContext {
  const focusMission = focus ? missions.find((m) => m.id === focus.missionId) : undefined
  const hypotheses = statedHypotheses(product.conops).map((h) => ({
    code: h.code,
    text: h.text!.trim(),
    ...(h.risk?.trim() ? { risk: h.risk.trim() } : {}),
    status: HYPOTHESIS_STATUS_LABEL[hypothesisStatus(h)],
  }))
  return {
    ...(focusMission && focus ? { focus: { mission: focusMission.name, kind: focus.kind } } : {}),
    ...(hypotheses.length > 0 ? { hypotheses } : {}),
    productName: product.name,
    vision: product.visionStatement?.trim() || undefined,
    problem: product.conops.problem?.trim() || undefined,
    missions: contextMissions(product, missions),
    // Options écartées comprises : l'IA ne doit pas les reproposer.
    existingScenarios: product.conops.scenarios.map(
      (sc) =>
        `${sc.code} — ${sc.title ?? ''} (${scenarioKindLabel(sc.kind)}${scenarioMission(sc, missions) ? `, ${scenarioMission(sc, missions)!.name}` : ''}${
          isRetained(sc) ? '' : ', écartée'
        })`,
    ),
  }
}

export function contextMissions(product: Product, missions: Project[]): ConopsScenarioContext['missions'] {
  return missions
      .filter((m) => m.target)
      .map((m) => {
        const t = m.target!
        return {
          name: m.name,
          activities: sortedActivities(t).map((a) => {
            const actor = actorOf(t, a)
            const state = versionState(a, product.versions)
            return {
              ref: a.id,
              phase: t.phases.find((p) => p.id === a.phaseId)?.name ?? '',
              name: a.name,
              actor: actor?.name ?? '',
              ...(actor?.kind === 'system' ? { actorIsSystem: true } : {}),
              ...(state.kind === 'version' ? { version: versionLabel(state.version) } : state.kind === 'out' ? { version: 'hors produit' } : {}),
            }
          }),
          alternatives: t.interactions
            .filter((i) => i.condition?.trim())
            .map((i) => {
              const from = t.activities.find((a) => a.id === i.fromActivityId)
              const to = t.activities.find((a) => a.id === i.toActivityId)
              return `Si ${i.condition!.trim()} : ${from?.name ?? '?'} → ${to?.name ?? '?'}`
            }),
          painPoints: sortedActivities(m).flatMap((a) => a.painPoints.map((pp) => `${a.name} : ${pp.text}`)),
        }
      })
}
