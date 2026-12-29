import type { ConopsComment, ConopsHypothesis, ConopsSource, DraftBrief, Product, ProductConops, Project } from '../../api/types'
import { newCommentId } from './conopsReview'
import { AI_FIELD } from './conopsDraft'
import { newHypothesis } from './conopsScenarios'
import { nb } from './conopsShared'
import type { StageResult } from './conopsAutopilot'
import { AI_CONCURRENCY, runPool } from './pool'

// Lot G3 de l'audit « simplifier, automatiser, favoriser l'IA » : partir
// d'un brief (note, compte rendu d'entretien, cahier des charges) plutôt
// que d'une page blanche. L'IA en tire le cadrage et les missions ; chaque
// mission est cartographiée (état Actuel, avec ses irritants), puis la
// préparation par l'IA (G4) enchaîne Cible, scénarios, revue, champs et
// relecture. Tout arrive « à relire ».

export const AI_HYPOTHESIS = (id: string) => `hypothesis:${id}`

const CADRAGE: (keyof DraftBrief & keyof ProductConops)[] = ['problem', 'exclusions', 'limitations', 'changeReasons', 'changePriorities']

// Le cadrage tiré du brief ne remplace jamais ce qui est déjà saisi.
export function applyBrief(product: Product, brief: DraftBrief, source?: { kind: ConopsSource['kind']; text: string; at?: Date }): Product {
  const c = product.conops
  const patch: Partial<ProductConops> = {}
  const pending: string[] = []
  const evidence: Record<string, string> = {}
  const quoteOf = new Map((brief.evidence ?? []).map((e) => [e.field, e.quote?.trim() ?? '']))
  for (const key of CADRAGE) {
    const value = (brief[key] as string | undefined)?.trim()
    if (!value || (c[key] as string | undefined)?.trim()) continue
    ;(patch as Record<string, string>)[key] = value
    pending.push(AI_FIELD(key))
    if (quoteOf.get(key)) evidence[AI_FIELD(key)] = quoteOf.get(key)!
  }
  const hypotheses: ConopsHypothesis[] = [...(c.hypotheses ?? [])]
  for (const h of brief.hypotheses ?? []) {
    if (!h.text.trim() || hypotheses.some((x) => x.text?.trim().toLowerCase() === h.text.trim().toLowerCase())) continue
    const fresh = { ...newHypothesis(hypotheses), text: h.text.trim(), risk: h.risk?.trim() || undefined, verification: h.verification?.trim() || undefined }
    hypotheses.push(fresh)
    pending.push(AI_HYPOTHESIS(fresh.id))
    if (h.evidence?.trim()) evidence[AI_HYPOTHESIS(fresh.id)] = h.evidence.trim()
  }
  if (hypotheses.length !== (c.hypotheses ?? []).length) patch.hypotheses = hypotheses
  // Lot H4 : le brief est gardé comme source du CONOPS (annexe E) ; chaque
  // proposition qu'il fonde garde sa citation, vérifiée contre lui.
  if (source?.text.trim()) patch.sources = [...(c.sources ?? []), newSource(source.kind, source.text, source.at)]
  if (Object.keys(evidence).length > 0) patch.aiEvidence = { ...(c.aiEvidence ?? {}), ...evidence }
  return { ...product, conops: { ...c, ...patch, aiPending: [...(c.aiPending ?? []), ...pending.filter((k) => !(c.aiPending ?? []).includes(k))] } }
}

const SOURCE_KIND_LABEL: Record<ConopsSource['kind'], string> = { brief: 'Brief', interview: 'Compte rendu d’entretien' }

function newSource(kind: ConopsSource['kind'], text: string, at = new Date()): ConopsSource {
  return { id: `src_${crypto.randomUUID().slice(0, 8)}`, kind, title: `${SOURCE_KIND_LABEL[kind]} du ${at.toLocaleDateString('fr-FR')}`, text: text.trim(), addedAt: at.toISOString() }
}

// Une citation est retrouvée si elle figure dans une source, à la casse,
// aux espaces, aux apostrophes et aux guillemets près.
const flat = (s: string) =>
  s
    .toLocaleLowerCase('fr')
    .replace(/[’'`]/g, "'")
    .replace(/[«»“”"]/g, '')
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/^[\s.,;:!?…-]+|[\s.,;:!?…-]+$/g, '')
    .trim()
export function quoteFound(sources: ConopsSource[] | undefined, quote: string): boolean {
  const q = flat(quote)
  return q.length > 0 && (sources ?? []).some((src) => flat(src.text).includes(q))
}

const norm = (s: string) => s.trim().toLocaleLowerCase('fr').replace(/[’']/g, ' ').replace(/\s+/g, ' ')
// Racine d'un mot (sans accents, 6 premières lettres) : « transfert » et
// « transférer » se rejoignent.
const stems = (s: string) =>
  new Set(
    norm(s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 5)
      .map((w) => w.slice(0, 6)),
  )

// Irritants du brief rattachés aux activités de la carte générée : par nom
// (l'un contient l'autre), sinon à l'activité qui partage le plus de
// racines de mots. Lot H4 : un irritant sans activité reconnue n'est plus
// perdu en silence — il est rendu à l'appelant, qui le signale.
export function placePainPoints(project: Project, painPoints: { activity: string; text: string }[]): { project: Project; unplaced: { activity: string; text: string }[] } {
  const activities = project.activities.map((a) => ({ ...a, painPoints: [...a.painPoints] }))
  const unplaced: { activity: string; text: string }[] = []
  for (const p of painPoints) {
    const key = norm(p.activity)
    const wanted = stems(p.activity)
    const shared = (name: string) => [...stems(name)].filter((x) => wanted.has(x)).length
    const best = [...activities].sort((x, y) => shared(y.name) - shared(x.name))[0]
    const match = activities.find((a) => norm(a.name).includes(key) || key.includes(norm(a.name))) ?? (best && shared(best.name) > 0 ? best : undefined)
    if (!match) {
      if (p.text.trim()) unplaced.push({ activity: p.activity.trim(), text: p.text.trim() })
      continue
    }
    if (match.painPoints.some((x) => norm(x.text) === norm(p.text))) continue
    match.painPoints.push({ id: `pp_${crypto.randomUUID().slice(0, 8)}`, text: p.text.trim() })
  }
  return { project: { ...project, activities }, unplaced }
}

export const attachPainPoints = (project: Project, painPoints: { activity: string; text: string }[]): Project => placePainPoints(project, painPoints).project

// --- Lot H1 de l'audit « mission CONOPS » : des cartes sans casse ---
// Avant : chaque mission était créée AVANT que l'IA ne dessine sa carte —
// une panne laissait une mission vide « Sans produit » et arrêtait les
// suivantes ; une mission que le brief citait et qui existait déjà était
// recréée (doublon). Désormais : la carte d'abord, la mission ensuite ;
// une panne ne concerne que sa mission (les autres continuent, elle reste
// à réessayer) ; une mission existante est complétée, jamais dupliquée.
export type BriefMission = DraftBrief['missions'][number]

export interface BriefMapsIo {
  // Carte de la mission dessinée par l'IA d'après sa description.
  generateMap: (mission: Project, text: string) => Promise<Project>
  createProject: (name: string) => Promise<Project>
  saveProject: (project: Project) => Promise<Project>
  errorMessage: (e: unknown) => string
  // Lot H5 : avancement, carte par carte.
  onProgress?: (done: number, total: number) => void
  // Lot J1 : une mission vient d'être cartographiée (créée ou complétée) —
  // sa Cible peut partir sans attendre les autres cartes.
  onMapped?: (project: Project) => void
}

export interface BriefMapsResult {
  created: Project[]
  // Missions déjà là : carte dessinée si elle était vide, irritants ajoutés.
  enriched: Project[]
  failed: { mission: BriefMission; error: string }[]
  // Missions déjà cartographiées, laissées telles quelles.
  kept: string[]
  // Lot H4 : irritants du brief qu'aucune activité de la carte ne reconnaît.
  unplaced: { mission: string; activity: string; text: string }[]
}

const emptyMission = (name: string) => ({ id: '', name, actors: [], phases: [], activities: [], interactions: [] }) as unknown as Project
const painCount = (p: Project) => p.activities.reduce((n, a) => n + a.painPoints.length, 0)

export async function mapBriefMissions(io: BriefMapsIo, missions: BriefMission[], existing: Project[], productId: string): Promise<BriefMapsResult> {
  // Un nom répété dans le brief ne compte qu'une fois.
  const seen = new Set<string>()
  const unique = missions.filter((m) => {
    const key = norm(m.name ?? '')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
  type Outcome = ({ kind: 'created' | 'enriched'; project: Project } | { kind: 'kept'; name: string } | { kind: 'failed'; mission: BriefMission; error: string }) & {
    unplaced?: { activity: string; text: string }[]
  }
  let done = 0
  // Lot H5 : les cartes partent en parallèle, quelques-unes à la fois.
  const outcomes = await runPool(unique, AI_CONCURRENCY, async (m): Promise<Outcome> => {
    const current = existing.find((p) => norm(p.name) === norm(m.name))
    try {
      if (current && current.activities.length > 0) {
        // Carte déjà dessinée (peut-être à la main) : on n'y touche pas,
        // on y place seulement les irritants du brief.
        const { project: withPains, unplaced } = placePainPoints(current, m.painPoints ?? [])
        if (painCount(withPains) > painCount(current)) return { kind: 'enriched', project: await io.saveProject(withPains), unplaced }
        return { kind: 'kept', name: current.name, unplaced }
      }
      const generated = await io.generateMap(current ?? emptyMission(m.name), m.description)
      if (generated.activities.length === 0) throw new Error('la carte proposée par l’IA ne contient aucune activité')
      const { project: mapped, unplaced } = placePainPoints(generated, m.painPoints ?? [])
      if (current) {
        const enriched = await io.saveProject({ ...mapped, productId })
        io.onMapped?.(enriched)
        return { kind: 'enriched', project: enriched, unplaced }
      }
      const created = await io.createProject(m.name)
      const { actors, phases, activities, interactions } = mapped
      const saved = await io.saveProject({ ...created, actors, phases, activities, interactions, productId })
      io.onMapped?.(saved)
      return { kind: 'created', project: saved, unplaced }
    } catch (e) {
      return { kind: 'failed', mission: m, error: io.errorMessage(e) }
    } finally {
      io.onProgress?.(++done, unique.length)
    }
  })
  const result: BriefMapsResult = { created: [], enriched: [], failed: [], kept: [], unplaced: [] }
  outcomes.forEach((o, i) => result.unplaced.push(...(o.unplaced ?? []).map((p) => ({ mission: unique[i].name, ...p }))))
  for (const o of outcomes) {
    if (o.kind === 'failed') result.failed.push({ mission: o.mission, error: o.error })
    else if (o.kind === 'kept') result.kept.push(o.name)
    else (o.kind === 'created' ? result.created : result.enriched).push(o.project)
  }
  return result
}

// Compte rendu de l'étape « Cartes des missions » : en échec si une carte
// manque (elle se réessaie), avec ce qui a abouti.
export function mapsStageResult(r: BriefMapsResult): StageResult {
  const parts: string[] = []
  if (r.created.length > 0) parts.push(nb(r.created.length, 'carte dessinée', 'cartes dessinées'))
  if (r.enriched.length > 0) parts.push(nb(r.enriched.length, 'mission existante complétée', 'missions existantes complétées'))
  if (r.kept.length > 0) parts.push(nb(r.kept.length, 'mission déjà cartographiée', 'missions déjà cartographiées'))
  if (r.unplaced.length > 0) parts.push(`${nb(r.unplaced.length, 'irritant à placer', 'irritants à placer')} (commentaire, §2)`)
  if (r.failed.length > 0)
    return { stage: 'maps', status: 'error', detail: [...parts, ...r.failed.map((f) => `pas de carte pour « ${f.mission.name} » : ${f.error}`)].join(' ; ') }
  if (parts.length === 0) return { stage: 'maps', status: 'skipped', detail: 'le brief ne décrit aucune mission' }
  return { stage: 'maps', status: 'done', detail: parts.join(', ') }
}

// Missions du produit après les cartes : les nouvelles ajoutées, les
// complétées remplacées.
export function withMappedMissions(missions: Project[], r: Pick<BriefMapsResult, 'created' | 'enriched'>): Project[] {
  const byId = new Map(r.enriched.map((p) => [p.id, p]))
  return [...missions.map((m) => byId.get(m.id) ?? m), ...r.created]
}

// Lot H4 : la carte d'une mission se dessine d'après sa description ET le
// brief d'origine (le détail que le résumé d'une ligne perdait), en ne
// retenant que cette mission.
export function missionMapText(name: string, description: string, brief?: string): string {
  if (!brief?.trim()) return description
  const head = `${description.trim()}\n\n### Brief d’origine — pour le détail ; ne dessine que la mission « ${name.trim()} »\n`
  return head + brief.trim().slice(0, Math.max(0, 19000 - head.length))
}

// Lot H4 : un irritant du brief qu'aucune activité ne reconnaît devient un
// commentaire de relecture (§2) — il bloque « prêt à valider » tant que
// personne ne l'a placé ou écarté, au lieu d'être perdu en silence.
export const BRIEF_READER = 'Lecture du brief'
export function unplacedComments(unplaced: BriefMapsResult['unplaced'], now = new Date()): ConopsComment[] {
  return unplaced.map((u) => ({
    id: newCommentId(),
    sectionId: 'current',
    author: BRIEF_READER,
    text: `Irritant du brief non placé sur la carte de « ${u.mission} » : « ${u.text} » (activité citée : « ${u.activity} »). À placer sur l’activité concernée, ou à écarter.`,
    createdAt: now.toISOString(),
  }))
}
