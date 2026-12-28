import type { ConopsHypothesis, DraftBrief, Product, ProductConops, Project } from '../../api/types'
import { AI_FIELD } from './conopsDraft'
import { newHypothesis } from './conopsScenarios'

// Lot G3 de l'audit « simplifier, automatiser, favoriser l'IA » : partir
// d'un brief (note, compte rendu d'entretien, cahier des charges) plutôt
// que d'une page blanche. L'IA en tire le cadrage et les missions ; chaque
// mission est cartographiée (état Actuel, avec ses irritants), puis la
// préparation par l'IA (G4) enchaîne Cible, scénarios, revue, champs et
// relecture. Tout arrive « à relire ».

export const AI_HYPOTHESIS = (id: string) => `hypothesis:${id}`

const CADRAGE: (keyof DraftBrief & keyof ProductConops)[] = ['problem', 'exclusions', 'limitations', 'changeReasons', 'changePriorities']

// Le cadrage tiré du brief ne remplace jamais ce qui est déjà saisi.
export function applyBrief(product: Product, brief: DraftBrief): Product {
  const c = product.conops
  const patch: Partial<ProductConops> = {}
  const pending: string[] = []
  for (const key of CADRAGE) {
    const value = (brief[key] as string | undefined)?.trim()
    if (!value || (c[key] as string | undefined)?.trim()) continue
    ;(patch as Record<string, string>)[key] = value
    pending.push(AI_FIELD(key))
  }
  const hypotheses: ConopsHypothesis[] = [...(c.hypotheses ?? [])]
  for (const h of brief.hypotheses ?? []) {
    if (!h.text.trim() || hypotheses.some((x) => x.text?.trim().toLowerCase() === h.text.trim().toLowerCase())) continue
    const fresh = { ...newHypothesis(hypotheses), text: h.text.trim(), risk: h.risk?.trim() || undefined, verification: h.verification?.trim() || undefined }
    hypotheses.push(fresh)
    pending.push(AI_HYPOTHESIS(fresh.id))
  }
  if (hypotheses.length !== (c.hypotheses ?? []).length) patch.hypotheses = hypotheses
  return { ...product, conops: { ...c, ...patch, aiPending: [...(c.aiPending ?? []), ...pending.filter((k) => !(c.aiPending ?? []).includes(k))] } }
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
// racines de mots. Un irritant sans activité reconnue est perdu plutôt que
// mal placé.
export function attachPainPoints(project: Project, painPoints: { activity: string; text: string }[]): Project {
  const activities = project.activities.map((a) => ({ ...a, painPoints: [...a.painPoints] }))
  for (const p of painPoints) {
    const key = norm(p.activity)
    const wanted = stems(p.activity)
    const shared = (name: string) => [...stems(name)].filter((x) => wanted.has(x)).length
    const best = [...activities].sort((x, y) => shared(y.name) - shared(x.name))[0]
    const match = activities.find((a) => norm(a.name).includes(key) || key.includes(norm(a.name))) ?? (best && shared(best.name) > 0 ? best : undefined)
    if (!match || match.painPoints.some((x) => norm(x.text) === norm(p.text))) continue
    match.painPoints.push({ id: `pp_${crypto.randomUUID().slice(0, 8)}`, text: p.text.trim() })
  }
  return { ...project, activities }
}
