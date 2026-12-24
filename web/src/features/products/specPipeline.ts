import { api } from '../../api/client'
import { awaitsSpecification } from './productVersions'
import { DECISION_LABEL, isRetained, scenarioKindLabel } from './conops'
import { classifyGenerationError } from '../../api/generationErrors'
import type {
  ActivityRef,
  ConopsScenario,
  DraftSpecification,
  DraftTestScenario,
  DraftUserStory,
  GherkinUserStory,
  Product,
  Project,
  Specification,
  SpecRef,
  TestScenario,
  UserStoryRef,
  UserStorySpecRef,
} from '../../api/types'
import { nextCode } from './codes'
import { formatUserStoryGherkin } from './gherkin'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { mergeSpecDraftsAcrossMissions } from './mergeSpecDraftsAcrossMissions'
import { mergeTestScenarioDrafts } from './mergeTestScenarioDrafts'
import { mergeUserStoryDrafts } from './mergeUserStoryDrafts'

// Chaîne de génération SSS → User Stories Gherkin → tests V&V, partagée par
// ses deux déclencheurs : automatique à la génération de la Cible d'une
// mission liée à un produit (ProjectShell.tsx) et manuel depuis l'onglet
// "Spécification et VV" du produit (ProductSpecVVPanel.tsx). Fonctions
// pures autour d'appels injectables (generators) : testable sans réseau,
// et sans dépendance à l'état React de l'appelant — c'est lui qui applique
// le résultat (applyProductChanges, withTraceLinks ci-dessous).

export interface SpecPipelineGenerators {
  generateSpecifications: (activities: ActivityRef[], existing: SpecRef[]) => Promise<DraftSpecification[]>
  generateUserStories: (specifications: UserStorySpecRef[]) => Promise<DraftUserStory[]>
  generateTestScenarios: (specifications: SpecRef[], userStories: UserStoryRef[]) => Promise<DraftTestScenario[]>
}

export const apiGenerators: SpecPipelineGenerators = {
  generateSpecifications: api.generateSpecifications,
  generateUserStories: api.generateUserStories,
  generateTestScenarios: api.generateTestScenarios,
}

// Taille des lots envoyés au LLM. Une SSS donne 1 à 3 User Stories de
// plusieurs scénarios chacune, puis plusieurs tests par SSS ET par User
// Story : demander tout en un seul appel pour une mission entière
// dépasserait vite le plafond de jetons de sortie (userStoryMaxTokens côté
// serveur) et le délai d'un appel (longGenerateTimeout) — une réponse
// tronquée serait perdue en entier. Des lots courts, envoyés l'un après
// l'autre (jamais en parallèle : les offres gratuites des fournisseurs
// limitent vite le débit, voir ErrRateLimited), bornent chaque appel,
// donnent une progression visible, et un lot en échec ne fait pas perdre
// les autres.
export const USER_STORY_BATCH_SIZE = 3
export const TEST_BATCH_SIZE = 2

// Pourquoi la chaîne s'est arrêtée avant la fin : clé absente (inutile
// d'insister, chaque lot suivant échouerait pareil) ou limite de débit
// (réessayer plus tard). null : allée au bout, éventuellement avec des
// avertissements pour des lots isolés en échec.
export type PipelineStop = 'not-configured' | 'rate-limited' | null

export type ProductCollections = Pick<Product, 'specifications' | 'userStories' | 'testScenarios'>

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const codesOf = (specs: Specification[]) => specs.map((s) => s.code).join(', ')

// Traduit l'échec d'un lot : avertissement, et motif d'arrêt des lots
// suivants quand insister ne servirait à rien (clé absente : chaque lot
// échouerait pareil ; limite de débit : il faut attendre).
function recordGenerationError(e: unknown, what: string, warnings: string[]): PipelineStop {
  const kind = classifyGenerationError(e)
  if (kind === 'not-configured') return 'not-configured'
  if (kind === 'rate-limited') {
    warnings.push(`limite de débit du fournisseur LLM atteinte pendant ${what} — génération interrompue, réessayez plus tard`)
    return 'rate-limited'
  }
  warnings.push(`${what} en échec (${String(e)})`)
  return null
}

const sameCode = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export interface TestsInput extends ProductCollections {
  // Spécifications à couvrir par des tests de niveau SSS — seulement
  // celles qui n'en ont encore aucun.
  specIds: string[]
  // User Stories à couvrir par des tests de niveau User Story (leur
  // spécification est alors aussi envoyée au LLM, pour contexte).
  storyIds: Set<string>
  generators?: SpecPipelineGenerators
  onProgress?: (message: string) => void
}

export interface TestsResult {
  testScenarios: TestScenario[]
  addedTestCount: number
  warnings: string[]
  stoppedBy: PipelineStop
}

// Étape 3 seule : tests V&V (avec critères d'acceptation) des
// spécifications sans test de niveau SSS et des User Stories désignées —
// aussi appelée directement par l'onglet "Tests V&V" (bouton "tests
// manquants"). Même tolérance aux échecs que generateStoriesAndTests.
export async function generateTestsFor(input: TestsInput): Promise<TestsResult> {
  const generators = input.generators ?? apiGenerators
  const { specifications, userStories, onProgress } = input
  const specsWithSssTests = new Set(input.testScenarios.filter((t) => !t.userStoryId).map((t) => t.specificationId))
  const storiesOf = (spec: Specification) =>
    userStories.filter((us) => us.specificationId === spec.id && input.storyIds.has(us.id))
  // Spécifications ciblées, puis celles qui ne le sont pas mais portent
  // une User Story à couvrir.
  const candidateIds = [...new Set([...input.specIds, ...userStories.filter((us) => input.storyIds.has(us.id)).map((us) => us.specificationId)])]
  const specs = candidateIds
    .map((id) => specifications.find((s) => s.id === id))
    .filter((s): s is Specification => Boolean(s))
    .filter((s) => (input.specIds.includes(s.id) && !specsWithSssTests.has(s.id)) || storiesOf(s).length > 0)

  let testScenarios = input.testScenarios
  let addedTestCount = 0
  const warnings: string[] = []
  let stoppedBy: PipelineStop = null

  const batches = chunk(specs, TEST_BATCH_SIZE)
  for (const [i, batch] of batches.entries()) {
    if (stoppedBy) break
    onProgress?.(`Tests V&V${batches.length > 1 ? ` (lot ${i + 1}/${batches.length})` : ''} : ${codesOf(batch)}…`)
    try {
      const storyRefs: UserStoryRef[] = batch.flatMap((spec) =>
        storiesOf(spec).map((us) => ({
          code: us.code,
          specificationCode: spec.code,
          title: us.title,
          gherkin: formatUserStoryGherkin(us, spec.code),
          acceptanceCriteria: us.acceptanceCriteria,
        })),
      )
      const drafts = await generators.generateTestScenarios(
        batch.map((s) => ({ code: s.code, text: s.text })),
        storyRefs,
      )
      // Tests de niveau SSS gardés seulement pour une spécification
      // ciblée encore sans test de ce niveau : une SSS qui en a déjà (ou
      // envoyée seulement comme contexte de ses User Stories) garde ses
      // tests existants comme référence.
      const kept = drafts.filter((d) => {
        if (d.userStoryCode?.trim()) return true
        const spec = specifications.find((s) => sameCode(s.code, d.specificationCode))
        return !spec || (input.specIds.includes(spec.id) && !specsWithSssTests.has(spec.id))
      })
      const merged = mergeTestScenarioDrafts(specifications, testScenarios, kept, userStories)
      testScenarios = merged.testScenarios
      addedTestCount += merged.addedCount
      if (merged.unmatchedSpecifications.length > 0) {
        warnings.push(`tests ignorés (SSS inconnue : ${merged.unmatchedSpecifications.join(', ')})`)
      }
    } catch (e) {
      stoppedBy = recordGenerationError(e, `la génération des tests de ${codesOf(batch)}`, warnings)
    }
  }

  return { testScenarios, addedTestCount, warnings, stoppedBy }
}

export interface StoriesAndTestsInput extends ProductCollections {
  // Spécifications à couvrir : une User Story n'est demandée que pour
  // celles qui n'en ont encore aucune, des tests de niveau SSS que pour
  // celles qui n'en ont encore aucun — jamais de doublon d'un contenu déjà
  // présent (peut-être retouché à la main).
  specIds: string[]
  // Activités/acteurs qui tracent chaque spécification (rôle "En tant
  // que…" des User Stories) — vide si inconnu.
  activitiesBySpec?: Map<string, ActivityRef[]>
  generators?: SpecPipelineGenerators
  onProgress?: (message: string) => void
}

export interface StoriesAndTestsResult {
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  addedStoryCount: number
  addedTestCount: number
  warnings: string[]
  stoppedBy: PipelineStop
}

// Étapes 2 et 3 : User Stories Gherkin des spécifications ciblées, puis
// leurs tests (niveau SSS + niveau User Story, avec critères
// d'acceptation). Ne lève jamais pour une erreur de génération : un lot
// en échec devient un avertissement, et une erreur "clé absente"/"limite de
// débit" arrête les lots restants (stoppedBy) — ce qui a déjà été généré
// est toujours rendu, jamais jeté.
export async function generateStoriesAndTests(input: StoriesAndTestsInput): Promise<StoriesAndTestsResult> {
  const generators = input.generators ?? apiGenerators
  const { specifications, onProgress } = input
  const targetSpecs = input.specIds
    .map((id) => specifications.find((s) => s.id === id))
    .filter((s): s is Specification => Boolean(s))
  let userStories = input.userStories
  let testScenarios = input.testScenarios
  const addedStoryIds = new Set<string>()
  let addedTestCount = 0
  const warnings: string[] = []
  let stoppedBy: PipelineStop = null

  const handleError = (e: unknown, what: string) => {
    stoppedBy = recordGenerationError(e, what, warnings)
  }

  // --- Étape 2 : User Stories ---
  const specsNeedingStories = targetSpecs.filter((s) => !userStories.some((us) => us.specificationId === s.id))
  const storyBatches = chunk(specsNeedingStories, USER_STORY_BATCH_SIZE)
  for (const [i, batch] of storyBatches.entries()) {
    if (stoppedBy) break
    onProgress?.(
      `User Stories Gherkin${storyBatches.length > 1 ? ` (lot ${i + 1}/${storyBatches.length})` : ''} : ${codesOf(batch)}…`,
    )
    try {
      const drafts = await generators.generateUserStories(
        batch.map((s) => ({ code: s.code, text: s.text, activities: input.activitiesBySpec?.get(s.id) ?? [] })),
      )
      const merged = mergeUserStoryDrafts(specifications, userStories, drafts)
      userStories = merged.userStories
      merged.addedIds.forEach((id) => addedStoryIds.add(id))
      if (merged.unmatchedSpecifications.length > 0) {
        warnings.push(`User Stories ignorées (SSS inconnue : ${merged.unmatchedSpecifications.join(', ')})`)
      }
    } catch (e) {
      handleError(e, `la génération des User Stories de ${codesOf(batch)}`)
    }
  }

  // --- Étape 3 : tests V&V (SSS ciblées + User Stories qui viennent
  // d'être créées) ---
  if (!stoppedBy) {
    const tests = await generateTestsFor({
      specifications,
      userStories,
      testScenarios,
      specIds: targetSpecs.map((s) => s.id),
      storyIds: addedStoryIds,
      generators,
      onProgress,
    })
    testScenarios = tests.testScenarios
    addedTestCount = tests.addedTestCount
    warnings.push(...tests.warnings)
    stoppedBy = tests.stoppedBy
  }

  return { userStories, testScenarios, addedStoryCount: addedStoryIds.size, addedTestCount, warnings, stoppedBy }
}

export interface SpecPipelineInput {
  product: ProductCollections
  // Scénarios opérationnels du CONOPS (Product.conops.scenarios) : passés
  // au LLM avec chaque activité qu'ils parcourent (boucle CONOPS → SSS).
  scenarios?: ConopsScenario[]
  // Activités (Cible) à spécifier — en pratique celles sans traceLinks.
  rows: ActivityRow[]
  generators?: SpecPipelineGenerators
  onProgress?: (message: string) => void
}

export interface SpecPipelineResult extends ProductCollections {
  // Mêmes lignes qu'en entrée, traceLinks complétés (voir
  // mergeSpecDraftsAcrossMissions) — à reporter sur les missions via
  // newTraceLinks/withTraceLinks.
  activityRows: ActivityRow[]
  addedSpecCount: number
  revisedSpecCount: number
  addedStoryCount: number
  addedTestCount: number
  unmatchedActivities: string[]
  warnings: string[]
  stoppedBy: PipelineStop
}

// Scénarios du CONOPS dont une étape parcourt l'activité : une ligne par
// étape, « SCN-002 (Exception) « Paiement refusé » — Caisse : refuse le
// paiement (le système décide) ».
// Étape sans acteur ni action saisis : ceux de l'activité (row), comme à
// l'écran (stepActorName/stepActionText).
export function scenarioHints(scenarios: ConopsScenario[], activityId: string, actorName = '', activityName = ''): string[] {
  return scenarios.filter(isRetained).flatMap((sc) =>
    sc.steps
      .filter((st) => st.activityId === activityId)
      .map(
        (st) =>
          `${sc.code} (${scenarioKindLabel(sc.kind)}) « ${sc.title?.trim() || 'sans titre'} » — ${st.actor?.trim() || actorName || '?'} : ${st.action?.trim() || activityName || '…'}${
            st.decision ? ` (${DECISION_LABEL[st.decision]})` : ''
          }`,
      ),
  )
}

// Chaîne complète. L'étape 1 (SSS) LÈVE en cas d'échec — rien n'a encore
// été produit, l'appelant affiche l'erreur comme avant ce lot ; les
// étapes 2-3 n'interrompent jamais la chaîne (voir
// generateStoriesAndTests).
export async function runSpecPipeline(input: SpecPipelineInput): Promise<SpecPipelineResult> {
  const generators = input.generators ?? apiGenerators
  const { product, rows, onProgress, scenarios = [] } = input

  onProgress?.(`SSS (référentiel INCOSE) pour ${rows.length} activité${rows.length > 1 ? 's' : ''}…`)
  const drafts = await generators.generateSpecifications(
    rows.map((r) => {
      const hints = scenarioHints(scenarios, r.activity.id, r.actorName, r.activity.name)
      return { name: r.activity.name, actorName: r.actorName, ...(hints.length > 0 ? { scenarios: hints } : {}) }
    }),
    product.specifications.map((s) => ({ code: s.code, text: s.text })),
  )
  const specResult = mergeSpecDraftsAcrossMissions(product.specifications, rows, drafts)
  const newSpecIds = specResult.specifications.slice(product.specifications.length).map((s) => s.id)

  // Une SSS révisée repasse en brouillon (mergeSpecDraftsAcrossMissions) ;
  // ses User Stories et ses tests aussi — écrits pour l'ancien texte, ils
  // sont à relire, jamais réécrits sans demande explicite.
  const revised = new Set(specResult.revisedSpecIds)
  const userStories = product.userStories.map((us) =>
    revised.has(us.specificationId) && us.status !== 'draft' ? { ...us, status: 'draft' as const } : us,
  )
  const testScenarios = product.testScenarios.map((t) =>
    revised.has(t.specificationId) && t.status !== 'draft' ? { ...t, status: 'draft' as const } : t,
  )

  const activitiesBySpec = new Map<string, ActivityRef[]>()
  for (const row of specResult.activityRows) {
    for (const specId of row.activity.traceLinks) {
      const list = activitiesBySpec.get(specId) ?? []
      list.push({ name: row.activity.name, actorName: row.actorName })
      activitiesBySpec.set(specId, list)
    }
  }

  const rest = await generateStoriesAndTests({
    specifications: specResult.specifications,
    userStories,
    testScenarios,
    specIds: [...newSpecIds, ...specResult.revisedSpecIds],
    activitiesBySpec,
    generators,
    onProgress,
  })

  return {
    specifications: specResult.specifications,
    userStories: rest.userStories,
    testScenarios: rest.testScenarios,
    activityRows: specResult.activityRows,
    addedSpecCount: specResult.addedCount,
    revisedSpecCount: specResult.revisedCount,
    addedStoryCount: rest.addedStoryCount,
    addedTestCount: rest.addedTestCount,
    unmatchedActivities: specResult.unmatchedActivities,
    warnings: rest.warnings,
    stoppedBy: rest.stoppedBy,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

// Résumé d'une génération, affiché tel quel à l'utilisateur — un compteur
// absent (étape non exécutée par cet appelant) n'est pas mentionné.
export function describePipelineResult(result: {
  addedSpecCount?: number
  revisedSpecCount?: number
  addedStoryCount?: number
  addedTestCount: number
  unmatchedActivities?: string[]
  warnings: string[]
  stoppedBy: PipelineStop
}): string {
  const parts: string[] = []
  if (result.addedSpecCount !== undefined) parts.push(plural(result.addedSpecCount, 'SSS proposée', 'SSS proposées'))
  if (result.revisedSpecCount) {
    parts.push(
      `${plural(result.revisedSpecCount, 'SSS existante révisée', 'SSS existantes révisées')} (repassée${result.revisedSpecCount > 1 ? 's' : ''} en brouillon avec ses User Stories et tests, à revalider)`,
    )
  }
  if (result.addedStoryCount !== undefined) {
    parts.push(plural(result.addedStoryCount, 'User Story Gherkin', 'User Stories Gherkin'))
  }
  parts.push(plural(result.addedTestCount, 'test V&V', 'tests V&V'))
  if (result.unmatchedActivities && result.unmatchedActivities.length > 0) {
    parts.push(`${result.unmatchedActivities.length} activité(s) non reconnue(s) : ${result.unmatchedActivities.join(', ')}`)
  }
  if (result.stoppedBy === 'not-configured') {
    parts.push("génération interrompue : aucune clé API n'est configurée (Paramètres)")
  }
  parts.push(...result.warnings)
  return parts.join(' — ')
}

// --- Application du résultat ---

// Fusionne une collection calculée à partir de `baseline` dans sa version
// la plus récente (`latest`) : la chaîne dure de quelques secondes à
// plusieurs minutes, pendant lesquelles l'utilisateur continue d'éditer le
// produit — remplacer la collection entière par le résultat effacerait
// ces modifications. Ajoute ce qui est nouveau, remplace ce que la chaîne
// a modifié (s'il existe encore), ne supprime jamais rien, et ne
// ressuscite pas un élément supprimé entre-temps.
function mergeCollection<T extends { id: string; code: string }>(latest: T[], baseline: T[], computed: T[]): T[] {
  const baseById = new Map(baseline.map((x) => [x.id, x]))
  const latestIds = new Set(latest.map((x) => x.id))
  const changed = new Map<string, T>()
  const added: T[] = []
  for (const item of computed) {
    const base = baseById.get(item.id)
    if (!base) {
      if (!latestIds.has(item.id)) added.push(item)
    } else if (JSON.stringify(base) !== JSON.stringify(item)) {
      changed.set(item.id, item)
    }
  }
  const result = latest.map((x) => changed.get(x.id) ?? x)
  // Un code ajouté à la main entre-temps pourrait coïncider avec celui
  // attribué par la chaîne : renumérote l'élément ajouté plutôt que de
  // laisser deux fois le même code (le LLM résout par code).
  for (const item of added) {
    const codes = result.map((x) => x.code)
    const prefix = /^([A-Za-z]+)-\d+$/.exec(item.code)?.[1]
    result.push(prefix && codes.includes(item.code) ? { ...item, code: nextCode(prefix, codes) } : item)
  }
  return result
}

export function applyProductChanges<P extends ProductCollections>(
  latest: P,
  baseline: ProductCollections,
  computed: ProductCollections,
): P {
  const specifications = mergeCollection(latest.specifications, baseline.specifications, computed.specifications)
  const specIds = new Set(specifications.map((s) => s.id))
  // Références pendantes (spécification/User Story supprimée pendant la
  // génération) retirées plutôt qu'envoyées : Product.Validate refuserait
  // toute la sauvegarde.
  const userStories = mergeCollection(latest.userStories, baseline.userStories, computed.userStories).filter((us) =>
    specIds.has(us.specificationId),
  )
  const storyIds = new Set(userStories.map((us) => us.id))
  const testScenarios = mergeCollection(latest.testScenarios, baseline.testScenarios, computed.testScenarios)
    .filter((t) => specIds.has(t.specificationId))
    .map((t) => (t.userStoryId && !storyIds.has(t.userStoryId) ? { ...t, userStoryId: undefined } : t))
  return { ...latest, specifications, userStories, testScenarios }
}

// Liens de traçabilité ajoutés par la chaîne, par mission puis par
// activité — `before` et `after` sont les mêmes lignes, dans le même ordre
// (voir SpecPipelineResult.activityRows).
export function newTraceLinks(before: ActivityRow[], after: ActivityRow[]): Map<string, Map<string, string[]>> {
  const byMission = new Map<string, Map<string, string[]>>()
  after.forEach((row, i) => {
    const previous = new Set(before[i]?.activity.traceLinks ?? [])
    const added = row.activity.traceLinks.filter((id) => !previous.has(id))
    if (added.length === 0) return
    const byActivity = byMission.get(row.missionId) ?? new Map<string, string[]>()
    byActivity.set(row.activity.id, [...(byActivity.get(row.activity.id) ?? []), ...added])
    byMission.set(row.missionId, byActivity)
  })
  return byMission
}

// Ajoute (union, jamais de retrait) ces liens aux activités CIBLE d'une
// mission, dans sa version la plus récente — une activité supprimée ou un
// lien vers une spécification qui n'existe plus (validSpecIds) sont
// ignorés.
export function withTraceLinks(project: Project, links: Map<string, string[]>, validSpecIds?: Set<string>): Project {
  if (!project.target) return project
  let changed = false
  const activities = project.target.activities.map((a) => {
    const add = (links.get(a.id) ?? []).filter((id) => !a.traceLinks.includes(id) && (!validSpecIds || validSpecIds.has(id)))
    if (add.length === 0) return a
    changed = true
    return { ...a, traceLinks: [...a.traceLinks, ...new Set(add)] }
  })
  return changed ? { ...project, target: { ...project.target, activities } } : project
}

// Retire le lien vers cette spécification de toutes les activités CIBLE
// (spécification supprimée) — même projet si aucune ne la référence.
export function withoutTraceLink(project: Project, specId: string): Project {
  if (!project.target || !project.target.activities.some((a) => a.traceLinks.includes(specId))) return project
  const activities = project.target.activities.map((a) =>
    a.traceLinks.includes(specId) ? { ...a, traceLinks: a.traceLinks.filter((id) => id !== specId) } : a,
  )
  return { ...project, target: { ...project.target, activities } }
}

// Coche ou décoche le lien d'une activité CIBLE vers une spécification —
// même projet si l'activité n'existe plus.
export function toggledTraceLink(project: Project, activityId: string, specId: string): Project {
  if (!project.target || !project.target.activities.some((a) => a.id === activityId)) return project
  const activities = project.target.activities.map((a) => {
    if (a.id !== activityId) return a
    const linked = a.traceLinks.includes(specId)
    return { ...a, traceLinks: linked ? a.traceLinks.filter((id) => id !== specId) : [...a.traceLinks, specId] }
  })
  return { ...project, target: { ...project.target, activities } }
}

// Activités Cible d'une mission encore sans spécification — l'entrée de
// la chaîne automatique (ProjectShell.tsx).
export function untracedTargetRows(project: Project): ActivityRow[] {
  const target = project.target
  if (!target) return []
  return target.activities
    .filter(awaitsSpecification)
    .map((activity) => ({
      missionId: project.id,
      missionName: project.name,
      actorName: target.actors.find((a) => a.id === activity.actorId)?.name ?? '',
      activity,
    }))
}
