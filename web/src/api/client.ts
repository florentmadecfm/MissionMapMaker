import type {
  ActivityRef,
  ActorSummary,
  ConopsHypothesis,
  ConopsRisk,
  ConopsDraftContext,
  TargetProposalContext,
  ConopsBriefContext,
  ConopsProofreadContext,
  ConopsReviewContext,
  ConopsScenarioContext,
  ConopsScenarioKind,
  DraftConopsChallenge,
  DraftConopsField,
  DraftTarget,
  DraftBrief,
  DraftConopsRemark,
  DraftConopsScenario,
  DraftKpiSuggestion,
  DraftPainPointSolution,
  DraftProcess,
  DraftSpecification,
  DraftTestScenario,
  DraftUserStory,
  DraftVisionRefinement,
  LegacyImportRequest,
  LegacyImportResult,
  PainPointContext,
  PainPointResolution,
  Product,
  ProductVisionContext,
  Project,
  ProjectSummary,
  ProjectVersion,
  PromptSettings,
  PromptSettingsResponse,
  Provider,
  RobotSyncReport,
  Settings,
  SpecRef,
  UserStoryRef,
  UserStorySpecRef,
} from './types'

// Lot E1 de l'audit (travail à plusieurs, sans comptes) : chaque onglet
// s'identifie auprès du serveur, et dit sur quelle version il a travaillé.
// Si quelqu'un d'autre (un autre onglet, une autre personne) a enregistré
// entre-temps, le serveur refuse (409) au lieu d'écraser en silence — voir
// internal/api/concurrency.go.
const CLIENT_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random())

// Enregistrement refusé : `current` est la version enregistrée par
// l'autre, pour choisir entre la recharger et garder la sienne.
export class ConflictError<T = unknown> extends Error {
  readonly current: T
  constructor(current: T) {
    super('Modifié ailleurs (un autre onglet ou une autre personne) depuis votre dernière lecture.')
    this.name = 'ConflictError'
    this.current = current
  }
}

// Réponse en erreur du serveur, avec son statut HTTP : l'interface en tire
// un message lisible (voir features/products/aiErrors.ts) au lieu
// d'afficher « Error: HTTP 502 ».
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export interface SaveOptions {
  // « Garder ma version » : écrase la version enregistrée par l'autre.
  force?: boolean
}

function writeHeaders(updatedAt: string | undefined, options?: SaveOptions): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Client-Id': CLIENT_ID,
    ...(updatedAt ? { 'X-Base-Updated-At': updatedAt } : {}),
    ...(options?.force ? { 'X-Force-Overwrite': '1' } : {}),
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (res.status === 409) throw new ConflictError(await res.json().catch(() => null))
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(res.status, body.error ?? `HTTP ${res.status}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// Filet de sécurité côté client, en écho à domain.Project.Normalize côté
// serveur : un backend pas encore redémarré après un déploiement (donc
// servant une version antérieure à un champ collection récent, ex.
// testScenarios) renverrait ce champ absent plutôt que vide, ce qui ferait
// planter tout composant qui suppose toujours un tableau — arrivé en
// pratique (voir ADR-022). On complète ici par une valeur vide plutôt que
// de faire confiance à la forme exacte de la réponse réseau.
export function normalizeProject(project: Project): Project {
  return {
    ...project,
    actors: (project.actors ?? []).map((a) => ({
      ...a,
      about: a.about ?? '',
      bio: a.bio ?? '',
      goals: a.goals ?? [],
      painPoints: a.painPoints ?? [],
      backstage: a.backstage ?? false,
    })),
    phases: (project.phases ?? []).map((p) => ({ ...p, kpiLinks: p.kpiLinks ?? [] })),
    activities: (project.activities ?? []).map((a) => ({
      ...a,
      offsetX: a.offsetX ?? 0,
      offsetY: a.offsetY ?? 0,
      userStories: a.userStories ?? [],
      traceLinks: a.traceLinks ?? [],
      painPoints: a.painPoints ?? [],
      kpiLinks: a.kpiLinks ?? [],
    })),
    interactions: project.interactions ?? [],
  }
}

// Lot 2 de la refonte CONOPS : les anciennes hypothèses (une ligne de
// texte chacune) deviennent des hypothèses qualifiées « à vérifier »
// (HYP-001…), à compléter (risque, vérification) à l'étape Cadrer. La
// reprise a lieu à la lecture et vide `assumptions` : le premier
// enregistrement la rend définitive, sans doublon aux lectures suivantes.
// Identifiants déterministes : deux lectures avant enregistrement donnent
// les mêmes.
export function migrateHypotheses(
  hypotheses: ConopsHypothesis[] | undefined,
  assumptions: string[] | undefined,
): { hypotheses: ConopsHypothesis[]; assumptions: string[] } {
  const legacy = (assumptions ?? []).map((a) => a.trim()).filter(Boolean)
  if ((hypotheses ?? []).length > 0 || legacy.length === 0) return { hypotheses: hypotheses ?? [], assumptions: [] }
  return {
    hypotheses: legacy.map((text, i) => ({ id: `hyp_m${i + 1}`, code: `HYP-${String(i + 1).padStart(3, '0')}`, text, status: 'to_check' })),
    assumptions: [],
  }
}

// Lot K5 du 2e audit qualité : un risque d'avant (simple chaîne) devient
// un risque à qualifier (conséquence, parade), avec un id et un code
// stables d'une lecture à l'autre. Le serveur fait de même
// (domain.normalizeRisks) : ceci ne sert qu'aux données qui ne sont pas
// passées par lui.
export function migrateRisks(risks: readonly unknown[] | undefined): ConopsRisk[] {
  const read = (risks ?? []).map((r): Partial<ConopsRisk> => (typeof r === 'string' ? { text: r.trim() } : ((r ?? {}) as Partial<ConopsRisk>)))
  const codes = new Set(read.flatMap((r) => (r.code ? [r.code] : [])))
  let n = 1
  return read.map((r, i) => {
    let code = r.code
    if (!code) {
      while (codes.has(`RSQ-${String(n).padStart(3, '0')}`)) n++
      code = `RSQ-${String(n).padStart(3, '0')}`
      codes.add(code)
    }
    return { ...r, id: r.id || `risk_m${i + 1}`, code }
  })
}

// Lot 3 : familles d'un CONOPS système. Les anciens types « dégradé » et
// « exceptionnel » deviennent « exception » (cas hors norme) — la panne
// d'un moyen, désormais distinguée, se requalifie à la main ; une valeur
// inconnue (IA, données anciennes) devient nominal.
const SCENARIO_KINDS: ConopsScenarioKind[] = ['nominal', 'load', 'exception', 'failure', 'maintenance']
export function normalizeScenarioKind(kind: string | undefined): ConopsScenarioKind | undefined {
  if (kind === undefined) return undefined
  if (kind === 'degraded' || kind === 'exceptional') return 'exception'
  return SCENARIO_KINDS.includes(kind as ConopsScenarioKind) ? (kind as ConopsScenarioKind) : 'nominal'
}

// Même filet de sécurité que normalizeProject ci-dessus, pour un produit —
// specifications/testScenarios inclus depuis leur déplacement ici depuis
// Project (voir types.ts).
export function normalizeProduct(product: Product): Product {
  return {
    ...product,
    differentiators: product.differentiators ?? [],
    pillars: product.pillars ?? [],
    kpis: product.kpis ?? [],
    specifications: product.specifications ?? [],
    testScenarios: (product.testScenarios ?? []).map((t) => ({
      ...t,
      steps: t.steps ?? [],
      acceptanceCriteria: t.acceptanceCriteria ?? [],
    })),
    userStories: (product.userStories ?? []).map((us) => ({
      ...us,
      acceptanceCriteria: us.acceptanceCriteria ?? [],
      scenarios: (us.scenarios ?? []).map((sc) => ({
        ...sc,
        given: sc.given ?? [],
        when: sc.when ?? [],
        then: sc.then ?? [],
      })),
    })),
    pendingImpactReviewMissionIds: product.pendingImpactReviewMissionIds ?? [],
    pendingScopeReviewMissionIds: product.pendingScopeReviewMissionIds ?? [],
    versions: product.versions ?? [],
    conops: {
      ...product.conops,
      ...migrateHypotheses(product.conops?.hypotheses, product.conops?.assumptions),
      challenges: product.conops?.challenges ?? [],
      risks: migrateRisks(product.conops?.risks),
      decisions: product.conops?.decisions ?? [],
      snapshots: product.conops?.snapshots ?? [],
      scenarios: (product.conops?.scenarios ?? []).map((sc) => ({
        ...sc,
        kind: normalizeScenarioKind(sc.kind),
        steps: sc.steps ?? [],
        needs: sc.needs ?? [],
        specificationIds: sc.specificationIds ?? [],
      })),
    },
  }
}

export const api = {
  listProjects: () => request<ProjectSummary[]>('/projects'),
  listActors: () => request<ActorSummary[]>('/actors'),
  createProject: (name: string) =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify({ name }) }).then(normalizeProject),
  getProject: (id: string) => request<Project>(`/projects/${id}`).then(normalizeProject),
  saveProject: (project: Project, options?: SaveOptions) =>
    request<Project>(`/projects/${project.id}`, { method: 'PUT', headers: writeHeaders(project.updatedAt, options), body: JSON.stringify(project) }).then(
      normalizeProject,
    ),
  deleteProject: (id: string) => request<void>(`/projects/${id}`, { method: 'DELETE' }),
  listProducts: () => request<Product[]>('/products').then((list) => list.map(normalizeProduct)),
  createProduct: (name: string) =>
    request<Product>('/products', { method: 'POST', body: JSON.stringify({ name }) }).then(normalizeProduct),
  getProduct: (id: string) => request<Product>(`/products/${id}`).then(normalizeProduct),
  saveProduct: (product: Product, options?: SaveOptions) =>
    request<Product>(`/products/${product.id}`, { method: 'PUT', headers: writeHeaders(product.updatedAt, options), body: JSON.stringify(product) }).then(
      normalizeProduct,
    ),
  deleteProduct: (id: string) => request<void>(`/products/${id}`, { method: 'DELETE' }),
  // Dossier data d'une version précédente → un produit (LegacyImportModal).
  importLegacy: (body: LegacyImportRequest) =>
    request<LegacyImportResult>('/import/legacy', { method: 'POST', body: JSON.stringify(body) }).then((r) => ({
      product: normalizeProduct(r.product),
      imported: r.imported ?? [],
      skipped: r.skipped ?? [],
      added: r.added ?? {},
      filled: r.filled ?? [],
      dropped: r.dropped ?? [],
    })),
  // Export Robot Framework (internal/robot) du produit TEL QU'AFFICHÉ (une
  // modification de moins de 900 ms n'est pas encore enregistrée) : archive
  // zip, éventuellement restreinte au périmètre d'une mission.
  exportRobotFramework: async (product: Product, scope?: { specIds: string[]; missionName: string }) => {
    const res = await fetch(`/api/products/${product.id}/robot-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product, ...scope }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new ApiError(res.status, body.error ?? `HTTP ${res.status}`)
    }
    const filename = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'robot-framework.zip'
    return { blob: await res.blob(), filename }
  },
  // Connecteur « dossier local » : écrit les suites dans le dossier du
  // projet Robot Framework (dir, sinon product.robotFrameworkDir).
  syncRobotFramework: (product: Product, dir?: string) =>
    request<RobotSyncReport>(`/products/${product.id}/robot-sync`, { method: 'POST', body: JSON.stringify({ product, dir }) }),
  listVersions: (id: string) => request<ProjectVersion[]>(`/projects/${id}/versions`),
  getVersion: (id: string, versionId: string) =>
    request<Project>(`/projects/${id}/versions/${versionId}`).then(normalizeProject),
  restoreVersion: (id: string, versionId: string) =>
    request<Project>(`/projects/${id}/versions/${versionId}/restore`, { method: 'POST' }).then(normalizeProject),
  generateFromText: (text: string) =>
    request<DraftProcess>('/generate', { method: 'POST', body: JSON.stringify({ text }) }),
  // existingSpecifications (défaut []) : les spécifications déjà rédigées
  // du produit, pour que le LLM puisse proposer une révision de l'une
  // d'elles (DraftSpecification.revisesCode) plutôt qu'un doublon quand une
  // activité recoupe un besoin déjà couvert — voir
  // mergeSpecDraftsAcrossMissions.ts.
  generateSpecifications: (activities: ActivityRef[], existingSpecifications: SpecRef[] = []) =>
    request<DraftSpecification[]>('/generate-specifications', {
      method: 'POST',
      body: JSON.stringify({ activities, existingSpecifications }),
    }),
  // userStories (optionnel) : les User Stories déjà rédigées de ces
  // spécifications — le LLM propose alors aussi des tests ciblant chacune.
  generateTestScenarios: (specifications: SpecRef[], userStories: UserStoryRef[] = []) =>
    request<DraftTestScenario[]>('/generate-test-scenarios', {
      method: 'POST',
      body: JSON.stringify({ specifications, userStories }),
    }),
  generateUserStories: (specifications: UserStorySpecRef[]) =>
    request<DraftUserStory[]>('/generate-user-stories', {
      method: 'POST',
      body: JSON.stringify({ specifications }),
    }),
  // ADR-066 : flux en 2 temps de résolution d'un point de friction — 5
  // propositions de solutions structurelles, puis (une fois l'une d'elles
  // choisie) la SSS + le scénario de test correspondant.
  generatePainPointSolutions: (context: PainPointContext) =>
    request<DraftPainPointSolution[]>('/generate-painpoint-solutions', {
      method: 'POST',
      body: JSON.stringify(context),
    }),
  generatePainPointResolution: (context: PainPointContext, chosenSolution: DraftPainPointSolution) =>
    request<PainPointResolution>('/generate-painpoint-resolution', {
      method: 'POST',
      body: JSON.stringify({ ...context, chosenSolution }),
    }),
  // Phase 2 du plan Produit/Vision/KPI : affinage de la vision produit et
  // suggestion de KPI à partir de cette vision (VisionRefinementModal.tsx).
  generateVisionRefinement: (context: ProductVisionContext) =>
    request<DraftVisionRefinement>('/generate-vision', { method: 'POST', body: JSON.stringify(context) }),
  generateKpiSuggestions: (context: ProductVisionContext) =>
    request<DraftKpiSuggestion[]>('/generate-kpi-suggestions', { method: 'POST', body: JSON.stringify(context) }),
  generateConopsScenarios: (context: ConopsScenarioContext) =>
    request<DraftConopsScenario[]>('/generate-conops-scenarios', { method: 'POST', body: JSON.stringify(context) }),
  reviewConops: (context: ConopsReviewContext) =>
    request<DraftConopsChallenge[]>('/review-conops', { method: 'POST', body: JSON.stringify(context) }),
  // Lot F : relecture du document (remarques par section).
  proofreadConops: (context: ConopsProofreadContext) =>
    request<DraftConopsRemark[]>('/proofread-conops', { method: 'POST', body: JSON.stringify(context) }),
  // Lot G1 : premier jet des champs rédigés du CONOPS.
  draftConopsFields: (context: ConopsDraftContext) =>
    request<DraftConopsField[]>('/draft-conops-fields', { method: 'POST', body: JSON.stringify(context) }),
  // Lot G2 : Cible d'une mission proposée par l'IA.
  proposeTarget: (context: TargetProposalContext) => request<DraftTarget>('/propose-target', { method: 'POST', body: JSON.stringify(context) }),
  // Lot G3 : cadrage et missions tirés d'un brief.
  readBrief: (context: ConopsBriefContext) => request<DraftBrief>('/read-brief', { method: 'POST', body: JSON.stringify(context) }),
  getSettings: () => request<Settings>('/settings'),
  saveApiKey: (provider: Provider, apiKey: string, model?: string, baseUrl?: string) =>
    request<Settings>('/settings', { method: 'PUT', body: JSON.stringify({ provider, apiKey, model, baseUrl }) }),
  clearApiKey: () => request<void>('/settings', { method: 'DELETE' }),
  getPrompts: () => request<PromptSettingsResponse>('/settings/prompts'),
  savePrompts: (prompts: PromptSettings) =>
    request<PromptSettingsResponse>('/settings/prompts', { method: 'PUT', body: JSON.stringify(prompts) }),
  // Génération d'image (ADR-073/ADR-075) : connexion dédiée
  // (fournisseur/clé/modèle/URL de base), indépendante de celle ci-dessus
  // (génération de texte) — voir SettingsModal.tsx.
  saveImageGenerationApiKey: (provider: Provider, apiKey: string, model?: string, baseUrl?: string) =>
    request<{ imageGenerationConfigured: boolean; imageGenerationProvider: string; imageGenerationModel: string; imageGenerationBaseUrl: string }>(
      '/settings/image-generation',
      { method: 'PUT', body: JSON.stringify({ provider, apiKey, model, baseUrl }) },
    ),
  clearImageGenerationApiKey: () => request<void>('/settings/image-generation', { method: 'DELETE' }),
  generatePersonaPortrait: (context: { name: string; about: string; bio: string; goals: string[]; painPoints: string[] }) =>
    request<{ imageDataUrl: string }>('/generate-persona-portrait', { method: 'POST', body: JSON.stringify(context) }),
  generateDiagramSketch: (context: {
    missionName: string
    actorNames: string[]
    phaseNames: string[]
    activityNames: string[]
  }) => request<{ imageDataUrl: string }>('/generate-diagram-sketch', { method: 'POST', body: JSON.stringify(context) }),
}
