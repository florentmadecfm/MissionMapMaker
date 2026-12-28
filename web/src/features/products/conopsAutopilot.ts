import type {
  ConopsDraftContext,
  ConopsProofreadContext,
  ConopsReviewContext,
  ConopsScenarioContext,
  DraftConopsChallenge,
  DraftConopsField,
  DraftConopsRemark,
  DraftConopsScenario,
  DraftTarget,
  Product,
  ProductConops,
  Project,
  ProjectVariant,
  TargetProposalContext,
} from '../../api/types'
import { buildConops } from './conopsDocument'
import { retainedScenarios, conopsScenarioContext, suggestedSpecIds } from './conopsScenarios'
import { challengesFromDrafts, conopsReviewContext, scenariosFromDrafts } from './conopsChallenges'
import { applyDrafts, conopsDraftContext, missingFields } from './conopsDraft'
import { conopsProofreadContext, withAiRemarks } from './conopsText'
import { markTargetPending, targetFromProposal, targetProposalContext } from './conopsTarget'
import { nb } from './conopsShared'
import { aiErrorMessage } from './aiErrors'

// Lot G4 de l'audit « simplifier, automatiser, favoriser l'IA » : les
// générations existaient, chacune derrière son bouton, dans son étape,
// avec ses prérequis — la personne était l'orchestrateur. « Tout préparer
// par l'IA » les enchaîne dans l'ordre où elles dépendent les unes des
// autres, en tâche de fond ; chaque étape ne tourne que si elle a un sens,
// et tout ce qu'elle produit arrive « à relire » (file « À valider »).

export const AI_SCENARIO = (scenarioId: string) => `scenario:${scenarioId}`

// brief et maps : étapes de « Partir d'un brief » (G3), avant les autres.
export type AutopilotStage = 'brief' | 'maps' | 'target' | 'scenarios' | 'review' | 'fields' | 'proofread'

export const STAGES: { id: AutopilotStage; label: string }[] = [
  { id: 'brief', label: 'Lecture du brief (cadrage, hypothèses, missions)' },
  { id: 'maps', label: 'Cartes des missions (état actuel)' },
  { id: 'target', label: 'Cible des missions' },
  { id: 'scenarios', label: 'Scénarios opérationnels' },
  { id: 'review', label: 'Revue contradictoire' },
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
}

export interface AutopilotIo {
  api: AutopilotApi
  // Le produit le plus récent (l'utilisateur peut continuer à travailler).
  getProduct: () => Product
  setProduct: (p: Product) => void
  missions: Project[]
  saveTarget: (missionId: string, target: ProjectVariant) => Promise<void>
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
    for (const m of todo) {
      const product = io.getProduct()
      const { target, newVersions } = targetFromProposal(product, m, await io.api.proposeTarget(targetProposalContext(product, m)))
      if (target.activities.length === 0) continue
      await io.saveTarget(m.id, target)
      missions = missions.map((x) => (x.id === m.id ? { ...x, target } : x))
      const latest = io.getProduct()
      io.setProduct({
        ...latest,
        versions: [...latest.versions, ...newVersions.filter((v) => !latest.versions.some((x) => x.id === v.id))],
        conops: markTargetPending(latest.conops, m.id),
      })
      done++
    }
    return { status: 'done', detail: `${nb(done, 'Cible proposée', 'Cibles proposées')}` }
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
