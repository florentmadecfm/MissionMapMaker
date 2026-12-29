import type {
  ConopsDraftContext,
  ConopsProofreadContext,
  ConopsReviewContext,
  ConopsScenarioContext,
  DraftConopsChallenge,
  DraftConopsField,
  DraftConopsRemark,
  DraftConopsScenario,
  DraftKpiSuggestion,
  DraftTarget,
  Product,
  ProductConops,
  Project,
  ProjectVariant,
  ProductVisionContext,
  TargetProposalContext,
} from '../../api/types'
import { buildConops } from './conopsDocument'
import { coverageGaps, retainedScenarios, conopsScenarioContext, suggestedSpecIds } from './conopsScenarios'
import { challengesFromDrafts, conopsReviewContext, scenariosFromDrafts } from './conopsChallenges'
import { applyDrafts, conopsDraftContext, missingFields } from './conopsDraft'
import { conopsProofreadContext, withAiRemarks } from './conopsText'
import { markTargetPending, targetFromProposal, targetProposalContext } from './conopsTarget'
import { nb } from './conopsShared'
import { aiErrorMessage, isRateLimited } from './aiErrors'
import { AI_CONCURRENCY, runPool, type Limiter } from './pool'
import { applyScenarioDetails, kpiContext, roleContext, rolesFromDrafts, scenarioDetailContext, withKpiSuggestions, withRoles } from './conopsEssentials'

// Lot G4 de l'audit « simplifier, automatiser, favoriser l'IA » : les
// générations existaient, chacune derrière son bouton, dans son étape,
// avec ses prérequis — la personne était l'orchestrateur. « Tout préparer
// par l'IA » les enchaîne dans l'ordre où elles dépendent les unes des
// autres, en tâche de fond ; chaque étape ne tourne que si elle a un sens,
// et tout ce qu'elle produit arrive « à relire » (file « À valider »).

export const AI_SCENARIO = (scenarioId: string) => `scenario:${scenarioId}`

// brief et maps : étapes de « Partir d'un brief » (G3), avant les autres.
export type AutopilotStage = 'brief' | 'maps' | 'target' | 'scenarios' | 'coverage' | 'details' | 'review' | 'roles' | 'kpis' | 'fields' | 'proofread'

export const STAGES: { id: AutopilotStage; label: string }[] = [
  { id: 'brief', label: 'Lecture du brief (cadrage, hypothèses, missions)' },
  { id: 'maps', label: 'Cartes des missions (état actuel)' },
  { id: 'target', label: 'Cible des missions' },
  { id: 'scenarios', label: 'Scénarios opérationnels' },
  { id: 'coverage', label: 'Modes dégradés (un nominal et une panne ou exception par mission)' },
  { id: 'details', label: 'Fiches des scénarios (déclencheur, décision, résultat, critère de succès)' },
  { id: 'review', label: 'Revue contradictoire' },
  { id: 'roles', label: 'Rôles des acteurs' },
  { id: 'kpis', label: 'Mesures d’efficacité' },
  { id: 'fields', label: 'Champs du document' },
  { id: 'proofread', label: 'Relecture du document' },
]

export interface StageResult {
  stage: AutopilotStage
  status: 'running' | 'done' | 'skipped' | 'error'
  detail: string
  // Lot J5 : durée de l'étape une fois terminée (millisecondes).
  durationMs?: number
}

export interface AutopilotApi {
  proposeTarget: (c: TargetProposalContext) => Promise<DraftTarget>
  generateConopsScenarios: (c: ConopsScenarioContext) => Promise<DraftConopsScenario[]>
  reviewConops: (c: ConopsReviewContext) => Promise<DraftConopsChallenge[]>
  draftConopsFields: (c: ConopsDraftContext) => Promise<DraftConopsField[]>
  proofreadConops: (c: ConopsProofreadContext) => Promise<DraftConopsRemark[]>
  generateKpiSuggestions: (c: ProductVisionContext) => Promise<DraftKpiSuggestion[]>
}

export interface AutopilotIo {
  api: AutopilotApi
  // Le produit le plus récent (l'utilisateur peut continuer à travailler).
  getProduct: () => Product
  setProduct: (p: Product) => void
  missions: Project[]
  saveTarget: (missionId: string, target: ProjectVariant) => Promise<void>
  // Lot H3 : rôles proposés, écrits sur les acteurs des missions.
  saveRoles: (roles: { key: string; text: string }[]) => Promise<void>
  onProgress: (results: StageResult[]) => void
  // Étapes à lancer (toutes par défaut).
  only?: AutopilotStage[]
  // Lot J1 : Cibles déjà lancées, mission par mission, dès que leur carte
  // était prête (voir targetLauncher) ; l'étape « Cible » les attend au
  // lieu de les redemander.
  targetsInFlight?: Map<string, Promise<TargetOutcome>>
}

// --- Cible d'une mission (lot J1 : réutilisable hors de l'étape) ---

type TargetIo = Pick<AutopilotIo, 'api' | 'getProduct' | 'setProduct' | 'saveTarget'>
export type TargetOutcome = { kind: 'done'; target: ProjectVariant } | { kind: 'empty' } | { kind: 'failed'; error: string; rateLimited: boolean }

// La même demande et la même application que l'étape « Cible » depuis le
// lot H5 : lire le produit, calculer la Cible et l'appliquer d'un seul
// tenant (deux réponses ne créent pas deux fois la même version).
async function proposeAndApplyTarget(io: TargetIo, m: Project, limit?: Limiter): Promise<TargetOutcome> {
  try {
    const ask = () => io.api.proposeTarget(targetProposalContext(io.getProduct(), m))
    const proposal = await (limit ? limit(ask) : ask())
    const latest = io.getProduct()
    const { target, newVersions } = targetFromProposal(latest, m, proposal)
    if (target.activities.length === 0) return { kind: 'empty' }
    io.setProduct({
      ...latest,
      versions: [...latest.versions, ...newVersions.filter((v) => !latest.versions.some((x) => x.id === v.id))],
      conops: markTargetPending(latest.conops, m.id),
    })
    await io.saveTarget(m.id, target)
    return { kind: 'done', target }
  } catch (e) {
    return { kind: 'failed', error: aiErrorMessage(e), rateLimited: isRateLimited(e) }
  }
}

// Lot J1 : la Cible d'une mission part dès que sa carte est prête, sans
// attendre les cartes des autres missions. Même demande que l'étape
// « Cible » ; `limit` partage le plafond d'appels simultanés avec les cartes.
export function targetLauncher(io: TargetIo, limit: Limiter) {
  const inFlight = new Map<string, Promise<TargetOutcome>>()
  return {
    inFlight,
    start: (m: Project) => {
      if (m.target || m.activities.length === 0 || inFlight.has(m.id)) return
      inFlight.set(m.id, proposeAndApplyTarget(io, m, limit))
    },
  }
}

// 5 scénarios retenus suffisent à la bonne pratique « 5 à 10 » : au-delà,
// on n'en ajoute pas.
const ENOUGH_SCENARIOS = 5

const withConops = (p: Product, conops: ProductConops): Product => ({ ...p, conops })

export async function runAutopilot(io: AutopilotIo): Promise<StageResult[]> {
  const results: StageResult[] = []
  let missions = io.missions
  // Lot J1 : dès que le fournisseur limite le débit (429), la suite de la
  // préparation passe en série, et ce qui a été refusé est redemandé une
  // fois, seul.
  let serial = false
  const lanes = () => (serial ? 1 : AI_CONCURRENCY)
  const throttled = new Set<AutopilotStage>()
  const report = (r: StageResult) => {
    const i = results.findIndex((x) => x.stage === r.stage)
    if (i >= 0) results[i] = r
    else results.push(r)
    io.onProgress([...results])
  }
  const stage = async (id: AutopilotStage, run: () => Promise<Omit<StageResult, 'stage'>>) => {
    if (io.only && !io.only.includes(id)) return
    report({ stage: id, status: 'running', detail: '' })
    const started = Date.now()
    try {
      report({ stage: id, ...(await run()), durationMs: Date.now() - started })
    } catch (e) {
      if (isRateLimited(e)) {
        serial = true
        throttled.add(id)
      }
      report({ stage: id, status: 'error', detail: aiErrorMessage(e), durationMs: Date.now() - started })
    }
  }
  // Étapes indépendantes : en même temps (en série si le débit est limité).
  const group = async (stages: [AutopilotStage, () => Promise<Omit<StageResult, 'stage'>>][]) => {
    if (serial) for (const [id, run] of stages) await stage(id, run)
    else await Promise.all(stages.map(([id, run]) => stage(id, run)))
    for (const [id, run] of stages)
      if (throttled.delete(id)) await stage(id, run)
  }

  await stage('target', async () => {
    const todo = missions.filter((m) => !m.target && m.activities.length > 0)
    if (todo.length === 0)
      return { status: 'skipped', detail: missions.length === 0 ? 'aucune mission' : 'chaque mission décrite a déjà sa Cible' }
    let done = 0
    let finished = 0
    const failures: string[] = []
    const retry: Project[] = []
    const settle = (m: Project, outcome: TargetOutcome) => {
      if (outcome.kind === 'done') {
        missions = missions.map((x) => (x.id === m.id ? { ...x, target: outcome.target } : x))
        done++
      } else if (outcome.kind === 'failed') {
        // Lot J1 : débit limité — redemandée une fois, en série.
        if (outcome.rateLimited) {
          serial = true
          retry.push(m)
        } else failures.push(`« ${m.name} » : ${outcome.error}`)
      }
    }
    // Lot H5 : les Cibles partent en parallèle ; chaque réponse s'applique
    // au produit le plus récent dès qu'elle arrive. Lot J1 : celles déjà
    // lancées dès leur carte sont attendues, pas redemandées.
    await runPool(todo, lanes(), async (m) => {
      try {
        settle(m, await (io.targetsInFlight?.get(m.id) ?? proposeAndApplyTarget(io, m)))
      } finally {
        finished++
        if (todo.length > 1) report({ stage: 'target', status: 'running', detail: `${finished}/${todo.length}` })
      }
    })
    for (const m of retry) {
      const outcome = await proposeAndApplyTarget(io, m)
      if (outcome.kind === 'failed') failures.push(`« ${m.name} » : ${outcome.error}`)
      else settle(m, outcome)
    }
    const detail = nb(done, 'Cible proposée', 'Cibles proposées')
    if (failures.length > 0) return { status: 'error', detail: [detail, ...failures.map((f) => `pas de Cible pour ${f}`)].join(' ; ') }
    return { status: 'done', detail }
  })

  await stage('scenarios', async () => {
    const product = io.getProduct()
    const retained = retainedScenarios(product.conops).length
    if (!missions.some((m) => m.target)) return { status: 'skipped', detail: 'aucune mission n’a de Cible' }
    if (retained >= ENOUGH_SCENARIOS) return { status: 'skipped', detail: `déjà ${retained} scénarios retenus` }
    const drafts = await io.api.generateConopsScenarios(conopsScenarioContext(product, missions))
    const latest = io.getProduct()
    const created = scenariosFromDrafts(drafts, missions, latest.conops.scenarios).map((sc) => ({
      ...sc,
      specificationIds: suggestedSpecIds(sc, missions.find((m) => m.id === sc.missionId), latest),
    }))
    io.setProduct(
      withConops(latest, {
        ...latest.conops,
        scenarios: [...latest.conops.scenarios, ...created],
        aiPending: [...(latest.conops.aiPending ?? []), ...created.map((sc) => AI_SCENARIO(sc.id))],
      }),
    )
    return { status: 'done', detail: nb(created.length, 'scénario proposé', 'scénarios proposés') }
  })

  // Lot I2 (audit qualité : un CONOPS validé ne décrivait que le nominal et
  // la charge) : chaque mission a son nominal et au moins une exception ou
  // une panne. La case qui manque est demandée à l'IA, une génération
  // ciblée par case, en parallèle ; la grille seule décide, pas le nombre
  // de scénarios déjà retenus.
  await stage('coverage', async () => {
    const gaps = coverageGaps(io.getProduct(), missions)
    if (gaps.length === 0)
      return { status: 'skipped', detail: missions.some((m) => m.target) ? 'chaque mission a son nominal et un mode dégradé' : 'aucune mission n’a de Cible' }
    let added = 0
    const failures: string[] = []
    const retry: typeof gaps = []
    const ask = async (gap: (typeof gaps)[number], again: boolean) => {
      try {
        const drafts = await io.api.generateConopsScenarios(conopsScenarioContext(io.getProduct(), missions, { missionId: gap.mission.id, kind: gap.kind }))
        const latest = io.getProduct()
        const created = scenariosFromDrafts(drafts, missions, latest.conops.scenarios).map((sc) => {
          const missionId = sc.missionId ?? gap.mission.id
          return { ...sc, missionId, specificationIds: suggestedSpecIds(sc, missions.find((m) => m.id === missionId), latest) }
        })
        if (created.length === 0) return
        io.setProduct(
          withConops(latest, {
            ...latest.conops,
            scenarios: [...latest.conops.scenarios, ...created],
            aiPending: [...(latest.conops.aiPending ?? []), ...created.map((sc) => AI_SCENARIO(sc.id))],
          }),
        )
        added += created.length
      } catch (e) {
        // Lot J1 : débit limité — redemandé une fois, en série.
        if (!again && isRateLimited(e)) {
          serial = true
          retry.push(gap)
        } else failures.push(`« ${gap.mission.name} » (${gap.kind === 'nominal' ? 'nominal' : 'mode dégradé'}) : ${aiErrorMessage(e)}`)
      }
    }
    await runPool(gaps, lanes(), (gap) => ask(gap, false))
    for (const gap of retry) await ask(gap, true)
    const detail = nb(added, 'scénario proposé', 'scénarios proposés')
    if (failures.length > 0) return { status: 'error', detail: [detail, ...failures].join(' ; ') }
    const left = coverageGaps(io.getProduct(), missions).length
    return { status: 'done', detail: left > 0 ? `${detail} ; ${nb(left, 'case reste', 'cases restent')} à couvrir` : detail }
  })

  // Lot H3 : les fiches incomplètes des scénarios retenus (déclencheur,
  // point de décision, résultat, critère de succès), avant leur revue.
  await stage('details', async () => {
    const product = io.getProduct()
    const context = scenarioDetailContext(product, missions)
    if (!context) return { status: 'skipped', detail: retainedScenarios(product.conops).length === 0 ? 'aucun scénario retenu' : 'chaque fiche est complète' }
    const drafts = await io.api.draftConopsFields(context)
    const latest = io.getProduct()
    const { conops, completed } = applyScenarioDetails(latest.conops, drafts)
    if (completed.length > 0) io.setProduct(withConops(latest, conops))
    return { status: 'done', detail: nb(completed.length, 'fiche complétée', 'fiches complétées') }
  })

  // Lot J1 de l'audit « mutualiser les appels » : la revue contradictoire,
  // les rôles et les mesures d'efficacité ne lisent rien de ce que les deux
  // autres produisent — la revue ne lit ni rôles ni mesures, et ses
  // objections, encore « à trancher », n'apparaissent pas dans le texte du
  // document que lisent les rôles ; les mesures ne lisent que le cadrage et
  // les critères de succès. Ils partent donc ensemble, chacun avec
  // exactement ce qu'il recevait quand ils se suivaient (testé).
  // Lot H3 : le rôle de chaque acteur qui n'en a pas (§3) ; les mesures
  // d'efficacité (§9), tirées du cadrage — une valeur que personne n'a
  // donnée reste « [à chiffrer] ».
  await group([
    [
      'review',
      async () => {
        const product = io.getProduct()
        if (retainedScenarios(product.conops).length === 0) return { status: 'skipped', detail: 'aucun scénario à éprouver' }
        if ((product.conops.challenges ?? []).length > 0) return { status: 'skipped', detail: 'revue déjà menée' }
        const drafts = await io.api.reviewConops(conopsReviewContext(product, missions))
        const latest = io.getProduct()
        const created = challengesFromDrafts(drafts, latest.conops.challenges ?? [])
        io.setProduct(withConops(latest, { ...latest.conops, challenges: [...(latest.conops.challenges ?? []), ...created] }))
        return { status: 'done', detail: `${nb(created.length, 'objection', 'objections')} à trancher` }
      },
    ],
    [
      'roles',
      async () => {
        const context = roleContext(io.getProduct(), missions)
        if (!context) return { status: 'skipped', detail: missions.length === 0 ? 'aucune mission' : 'chaque acteur a son rôle' }
        const roles = rolesFromDrafts(await io.api.draftConopsFields(context))
        if (roles.length > 0) {
          await io.saveRoles(roles)
          missions = missions.map((m) => withRoles(m, roles))
          const latest = io.getProduct()
          io.setProduct(withConops(latest, { ...latest.conops, aiPending: [...new Set([...(latest.conops.aiPending ?? []), ...roles.map((r) => r.key)])] }))
        }
        return { status: 'done', detail: nb(roles.length, 'rôle proposé', 'rôles proposés') }
      },
    ],
    [
      'kpis',
      async () => {
        const product = io.getProduct()
        if (product.kpis.length > 0) return { status: 'skipped', detail: 'mesures d’efficacité déjà définies' }
        const suggestions = await io.api.generateKpiSuggestions(kpiContext(product, missions))
        const { product: next, added } = withKpiSuggestions(io.getProduct(), suggestions)
        if (added.length > 0) io.setProduct(next)
        return { status: 'done', detail: nb(added.length, 'mesure proposée', 'mesures proposées') }
      },
    ],
  ])

  await stage('fields', async () => {
    const product = io.getProduct()
    const fields = missingFields(buildConops(product, missions), product.conops)
    if (fields.length === 0) return { status: 'skipped', detail: 'aucun champ vide' }
    const drafts = await io.api.draftConopsFields(conopsDraftContext(product, missions, fields))
    const latest = io.getProduct()
    const { conops, applied } = applyDrafts(latest.conops, fields, drafts)
    if (applied.length > 0) io.setProduct(withConops(latest, conops))
    return { status: 'done', detail: nb(applied.length, 'champ proposé', 'champs proposés') }
  })

  await stage('proofread', async () => {
    const product = io.getProduct()
    const remarks = await io.api.proofreadConops(conopsProofreadContext(product, missions))
    const latest = io.getProduct()
    io.setProduct(withConops(latest, { ...latest.conops, comments: withAiRemarks(latest.conops.comments, remarks) }))
    return { status: 'done', detail: `${nb(remarks.length, 'remarque', 'remarques')} en commentaires` }
  })

  return results
}
