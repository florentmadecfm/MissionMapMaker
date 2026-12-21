import { createContext, useContext } from 'react'
import { classifyGenerationError } from '../../api/generationErrors'
import type { ActivityRef, Product, Project } from '../../api/types'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import {
  applyProductChanges,
  describePipelineResult,
  generateStoriesAndTests,
  generateTestsFor,
  newTraceLinks,
  type ProductCollections,
  runSpecPipeline,
  type SpecPipelineGenerators,
  untracedTargetRows,
  withTraceLinks,
} from './specPipeline'

// Générations d'exigences exécutées EN TÂCHE DE FOND, hors de tout onglet
// (demande utilisateur : « même si on change d'onglet, le processus de
// génération doit continuer ») : lancées depuis n'importe quel écran, elles
// sont portées par le shell (ProjectShell.runSpecJob) qui survit aux
// changements d'onglet, de vue et de mission, et appliquent leur résultat
// directement au produit enregistré (relu puis fusionné), jamais à l'état
// d'un composant qui a pu être démonté entre-temps.

export type SpecJob =
  // Cible d'une mission : ses activités encore sans spécification.
  | { kind: 'mission'; productId: string; mission: Project }
  // Activités Cible choisies parmi les missions du produit (bouton
  // « Proposer les SSS… » et bandeau d'impact du produit).
  | { kind: 'activities'; productId: string; rows: ActivityRow[] }
  // User Stories (puis leurs tests) des spécifications sans User Story.
  | { kind: 'stories'; productId: string; specIds: string[]; activitiesBySpec: Map<string, ActivityRef[]> }
  // Tests des spécifications / User Stories sans test.
  | { kind: 'tests'; productId: string; specIds: string[]; storyIds: string[] }

export type SpecLinks = Map<string, Map<string, string[]>>

export interface SpecJobDeps {
  getProduct: (id: string) => Promise<Product>
  saveProduct: (product: Product) => Promise<Product>
  getProject: (id: string) => Promise<Project>
  saveProject: (project: Project) => Promise<Project>
  // Ajoute des liens à la mission si elle est ouverte dans le shell (son
  // état et sa sauvegarde automatique font foi) ; false sinon — la mission
  // est alors relue et enregistrée directement.
  applyLinksToOpenMission: (missionId: string, links: Map<string, string[]>, validSpecIds: Set<string>) => boolean
  generators?: SpecPipelineGenerators
  onProgress: (message: string) => void
}

export interface SpecJobOutcome {
  kind: 'done' | 'warning' | 'error' | 'info'
  summary: string
  // Produit tel qu'enregistré juste avant le résultat, et après : les
  // brouillons ouverts (écran Produits, onglet de mission) y rebasent leurs
  // modifications non encore enregistrées.
  before?: Product
  after?: Product
  links: SpecLinks
}

const NOT_CONFIGURED =
  "aucune clé API n'est configurée — ouvrez Paramètres (en bas de la barre latérale), puis relancez la génération"
const RATE_LIMITED = 'le fournisseur LLM limite temporairement le nombre d’appels (429) — relancez dans quelques instants'

const collections = (p: Product): ProductCollections => ({
  specifications: p.specifications,
  userStories: p.userStories,
  testScenarios: p.testScenarios,
})

export async function executeSpecJob(job: SpecJob, deps: SpecJobDeps): Promise<SpecJobOutcome> {
  const links: SpecLinks = new Map()
  try {
    const baseline = await deps.getProduct(job.productId)
    let computed: ProductCollections
    let summary: string
    let warn: boolean
    let pending = baseline.pendingImpactReviewMissionIds

    if (job.kind === 'mission' || job.kind === 'activities') {
      const rows = job.kind === 'mission' ? untracedTargetRows(job.mission) : job.rows
      if (rows.length === 0) {
        return { kind: 'info', summary: 'toutes les activités Cible ont déjà une spécification : aucune SSS à générer.', links }
      }
      const result = await runSpecPipeline({ product: collections(baseline), scenarios: baseline.conops?.scenarios, rows, generators: deps.generators, onProgress: deps.onProgress })
      newTraceLinks(rows, result.activityRows).forEach((byActivity, missionId) => links.set(missionId, byActivity))
      computed = result
      summary = describePipelineResult(result)
      warn = result.warnings.length > 0 || result.stoppedBy !== null
      // Analyse faite : la mission traitée (ou toutes, depuis le produit)
      // sort de la liste "à analyser" du produit.
      pending = job.kind === 'mission' ? pending.filter((id) => id !== job.mission.id) : []
    } else if (job.kind === 'stories') {
      const result = await generateStoriesAndTests({
        ...collections(baseline),
        specIds: job.specIds,
        activitiesBySpec: job.activitiesBySpec,
        generators: deps.generators,
        onProgress: deps.onProgress,
      })
      if (result.stoppedBy === 'not-configured' && result.addedStoryCount === 0) {
        return { kind: 'error', summary: `User Stories non générées : ${NOT_CONFIGURED}.`, links }
      }
      computed = { specifications: baseline.specifications, userStories: result.userStories, testScenarios: result.testScenarios }
      summary = describePipelineResult(result)
      warn = result.warnings.length > 0 || result.stoppedBy !== null
    } else {
      const result = await generateTestsFor({
        ...collections(baseline),
        specIds: job.specIds,
        storyIds: new Set(job.storyIds),
        generators: deps.generators,
        onProgress: deps.onProgress,
      })
      if (result.stoppedBy === 'not-configured' && result.addedTestCount === 0) {
        return { kind: 'error', summary: `tests non générés : ${NOT_CONFIGURED}.`, links }
      }
      computed = { specifications: baseline.specifications, userStories: baseline.userStories, testScenarios: result.testScenarios }
      summary = describePipelineResult(result)
      warn = result.warnings.length > 0 || result.stoppedBy !== null
    }

    // Relu juste avant l'enregistrement : tout ce qui a été modifié pendant
    // la génération (ailleurs dans l'app) est conservé.
    const before = await deps.getProduct(job.productId)
    const merged = applyProductChanges(before, collections(baseline), computed)
    // Missions retirées de la liste "à analyser" par CETTE génération ; une
    // mission ajoutée à la liste pendant la génération y reste.
    const analysed = new Set(baseline.pendingImpactReviewMissionIds.filter((id) => !pending.includes(id)))
    const after = await deps.saveProduct({
      ...merged,
      pendingImpactReviewMissionIds: merged.pendingImpactReviewMissionIds.filter((id) => !analysed.has(id)),
    })

    // Liens de traçabilité APRÈS le produit : jamais de lien vers une SSS
    // qui n'aurait finalement pas été enregistrée.
    const validSpecIds = new Set(after.specifications.map((s) => s.id))
    for (const [missionId, byActivity] of links) {
      if (deps.applyLinksToOpenMission(missionId, byActivity, validSpecIds)) continue
      const fresh = await deps.getProject(missionId)
      const updated = withTraceLinks(fresh, byActivity, validSpecIds)
      if (updated !== fresh) await deps.saveProject(updated)
    }

    return { kind: warn ? 'warning' : 'done', summary: `${summary}.`, before, after, links }
  } catch (e) {
    const kind = classifyGenerationError(e)
    return {
      kind: 'error',
      summary:
        kind === 'not-configured'
          ? `génération impossible : ${NOT_CONFIGURED}.`
          : kind === 'rate-limited'
            ? `génération interrompue : ${RATE_LIMITED}.`
            : `échec de la génération : ${String(e)}`,
      links,
    }
  }
}

// Les modifications d'un brouillon ouvert (non encore enregistrées) sont
// rebasées sur le résultat d'une génération plutôt qu'écrasées par lui —
// ou que l'inverse : le brouillon, enregistré ensuite, contient les deux.
export function rebaseOnGeneration(draft: Product, before: Product, after: Product): Product {
  const merged = applyProductChanges(draft, collections(before), collections(after))
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])
  return {
    ...merged,
    pendingImpactReviewMissionIds: same(draft.pendingImpactReviewMissionIds, before.pendingImpactReviewMissionIds)
      ? after.pendingImpactReviewMissionIds
      : draft.pendingImpactReviewMissionIds,
  }
}

export interface GenerationEvent {
  productId: string
  before: Product
  after: Product
  links: SpecLinks
}

export interface SpecGenerationApi {
  // Produit dont une génération est en cours (une seule à la fois), null
  // sinon.
  runningProductId: string | null
  // `label` : ce qui est généré, en clair, pour le bandeau de progression.
  start: (job: SpecJob, label: string) => void
  // Prévenu après chaque génération enregistrée.
  subscribe: (listener: (event: GenerationEvent) => void) => () => void
}

export const SpecGenerationContext = createContext<SpecGenerationApi>({
  runningProductId: null,
  start: () => undefined,
  subscribe: () => () => undefined,
})

export const useSpecGeneration = () => useContext(SpecGenerationContext)
