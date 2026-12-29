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
import { aiErrorMessage } from './aiErrors'
import { AI_CONCURRENCY, runPool } from './pool'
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
}

// 5 scénarios retenus suffisent à la bonne pratique « 5 à 10 » : au-delà,
// on n'en ajoute pas.
const ENOUGH_SCENARIOS = 5

const withConops = (p: Product, conops: ProductConops): Product => ({ ...p, conops })

export async function runAutopilot(io: AutopilotIo): Promise<StageResult[]> {
  const results: StageResult[] = []
  let missions = io.missions
  const report = (r: StageResult) => {
    const i = results.findIndex((x) => x.stage === r.stage)
    if (i >= 0) results[i] = r
    else results.push(r)
    io.onProgress([...results])
  }
  const stage = async (id: AutopilotStage, run: () => Promise<Omit<StageResult, 'stage'>>) => {
    if (io.only && !io.only.includes(id)) return
    report({ stage: id, status: 'running', detail: '' })
    try {
      report({ stage: id, ...(await run()) })
    } catch (e) {
      report({ stage: id, status: 'error', detail: aiErrorMessage(e) })
    }
  }

  await stage('target', async () => {
    const todo = missions.filter((m) => !m.target && m.activities.length > 0)
    if (todo.length === 0)
      return { status: 'skipped', detail: missions.length === 0 ? 'aucune mission' : 'chaque mission décrite a déjà sa Cible' }
    let done = 0
    let finished = 0
    const failures: string[] = []
    // Lot H5 : les Cibles partent en parallèle ; chaque réponse s'applique
    // au produit le plus récent dès qu'elle arrive.
    await runPool(todo, AI_CONCURRENCY, async (m) => {
      try {
        const proposal = await io.api.proposeTarget(targetProposalContext(io.getProduct(), m))
        // Lire le produit, calculer la Cible et l'appliquer d'un seul tenant :
        // deux réponses ne créent pas deux fois la même version.
        const latest = io.getProduct()
        const { target, newVersions } = targetFromProposal(latest, m, proposal)
        if (target.activities.length === 0) return
        io.setProduct({
          ...latest,
          versions: [...latest.versions, ...newVersions.filter((v) => !latest.versions.some((x) => x.id === v.id))],
          conops: markTargetPending(latest.conops, m.id),
        })
        await io.saveTarget(m.id, target)
        missions = missions.map((x) => (x.id === m.id ? { ...x, target } : x))
        done++
      } catch (e) {
        failures.push(`« ${m.name} » : ${aiErrorMessage(e)}`)
      } finally {
        finished++
        if (todo.length > 1) report({ stage: 'target', status: 'running', detail: `${finished}/${todo.length}` })
      }
    })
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
    await runPool(gaps, AI_CONCURRENCY, async (gap) => {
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
        failures.push(`« ${gap.mission.name} » (${gap.kind === 'nominal' ? 'nominal' : 'mode dégradé'}) : ${aiErrorMessage(e)}`)
      }
    })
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

  await stage('review', async () => {
    const product = io.getProduct()
    if (retainedScenarios(product.conops).length === 0) return { status: 'skipped', detail: 'aucun scénario à éprouver' }
    if ((product.conops.challenges ?? []).length > 0) return { status: 'skipped', detail: 'revue déjà menée' }
    const drafts = await io.api.reviewConops(conopsReviewContext(product, missions))
    const latest = io.getProduct()
    const created = challengesFromDrafts(drafts, latest.conops.challenges ?? [])
    io.setProduct(withConops(latest, { ...latest.conops, challenges: [...(latest.conops.challenges ?? []), ...created] }))
    return { status: 'done', detail: `${nb(created.length, 'objection', 'objections')} à trancher` }
  })

  // Lot H5 : rôles et mesures d'efficacité sont indépendants — en même temps.
  // Lot H3 : le rôle de chaque acteur qui n'en a pas (§3).
  const rolesStage = stage('roles', async () => {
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
  })

  // Lot H3 : les mesures d'efficacité (§9), tirées du cadrage ; une valeur
  // que personne n'a donnée reste « [à chiffrer] ».
  const kpisStage = stage('kpis', async () => {
    const product = io.getProduct()
    if (product.kpis.length > 0) return { status: 'skipped', detail: 'mesures d’efficacité déjà définies' }
    const suggestions = await io.api.generateKpiSuggestions(kpiContext(product, missions))
    const { product: next, added } = withKpiSuggestions(io.getProduct(), suggestions)
    if (added.length > 0) io.setProduct(next)
    return { status: 'done', detail: nb(added.length, 'mesure proposée', 'mesures proposées') }
  })
  await Promise.all([rolesStage, kpisStage])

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
