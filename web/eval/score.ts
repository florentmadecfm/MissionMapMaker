import type { Product, Project } from '../src/api/types'
import { buildConops } from '../src/features/products/conopsDocument'
import { conopsChecklist } from '../src/features/products/conopsChecklist'
import { countAiHoles, sectionPlainText } from '../src/features/products/conopsText'
import { pendingProposals } from '../src/features/products/conopsTarget'
import { quoteFound } from '../src/features/products/conopsBrief'
import type { StageResult } from '../src/features/products/conopsAutopilot'

// Lot H6 de l'audit « mission CONOPS » : la qualité du CONOPS que l'IA
// prépare, mesurée par les contrôles de l'application elle-même — ce que
// l'équipe trouvera en ouvrant « Vérifier ». Aucune note inventée : des
// comptes, que l'on compare d'un modèle ou d'un prompt à l'autre.

// Essentiels qu'une personne seule peut régler : l'IA n'en est pas jugée.
const HUMAN_ONLY = new Set(['aiReviewed', 'comments', 'reviewApproved', 'validation', 'review'])

// Racines de mots (6 lettres, sans accents) : « livreurs » et « livreur »,
// « régulation » et « régulateur » se rejoignent.
const stems = (s: string) =>
  new Set(
    s
      .toLocaleLowerCase('fr')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 5)
      .map((w) => w.slice(0, 6)),
  )

export interface EvalScore {
  missions: number
  essentials: { ok: number; total: number; failing: string[] }
  // Essentiels que l'IA peut préparer (hors relecture, revue, validation).
  preparable: { ok: number; total: number; failing: string[] }
  recommended: { ok: number; total: number }
  holes: number
  pending: number
  citations: { total: number; found: number }
  // Acteurs dont aucun mot ne figure dans le brief : inventés, ou nommés
  // autrement — à vérifier.
  unsupportedActors: string[]
  expectedActorsFound: { found: string[]; missing: string[] }
  unplacedPainPoints: number
  // Lot J5 : durée de chaque étape (ms), pour comparer deux lancements.
  stages: { stage: string; status: string; detail: string; durationMs?: number }[]
}

export function scoreConops(input: { product: Product; missions: Project[]; brief: string; expectedActors: string[]; stages: StageResult[] }): EvalScore {
  const { product, missions, brief, expectedActors, stages } = input
  const doc = buildConops(product, missions, { document: true })
  const checks = conopsChecklist(product, missions, doc)
  const essential = checks.filter((c) => c.level === 'essential')
  const preparable = essential.filter((c) => !HUMAN_ONLY.has(c.id))
  const recommended = checks.filter((c) => c.level === 'recommended')
  const text = doc.sections.map((s) => sectionPlainText(s, product.conops)).join('\n')
  const quotes = Object.values(product.conops.aiEvidence ?? {})
  const briefStems = stems(brief)
  const actorNames = [...new Set(missions.flatMap((m) => [...m.actors, ...(m.target?.actors ?? [])].map((a) => a.name.trim())))]
  const actorStems = new Set(actorNames.flatMap((n) => [...stems(n)]))
  const expected = expectedActors.map((e) => ({ e, ok: [...stems(e)].some((x) => actorStems.has(x)) }))
  return {
    missions: missions.length,
    essentials: { ok: essential.filter((c) => c.ok).length, total: essential.length, failing: essential.filter((c) => !c.ok).map((c) => c.id) },
    preparable: { ok: preparable.filter((c) => c.ok).length, total: preparable.length, failing: preparable.filter((c) => !c.ok).map((c) => c.id) },
    recommended: { ok: recommended.filter((c) => c.ok).length, total: recommended.length },
    holes: countAiHoles(text),
    pending: pendingProposals(product.conops, missions, product.kpis).length,
    citations: { total: quotes.length, found: quotes.filter((q) => quoteFound(product.conops.sources, q)).length },
    unsupportedActors: actorNames.filter((n) => ![...stems(n)].some((x) => briefStems.has(x))),
    expectedActorsFound: { found: expected.filter((x) => x.ok).map((x) => x.e), missing: expected.filter((x) => !x.ok).map((x) => x.e) },
    unplacedPainPoints: (product.conops.comments ?? []).filter((c) => c.author === 'Lecture du brief').length,
    stages: stages.map((s) => ({ stage: s.stage, status: s.status, detail: s.detail, ...(s.durationMs !== undefined ? { durationMs: s.durationMs } : {}) })),
  }
}

export interface EvalRun {
  id: string
  title: string
  score?: EvalScore
  error?: string
  llmCalls: number
  durationMs: number
}

const pct = (a: number, b: number) => (b === 0 ? '—' : `${a}/${b}`)
const seconds = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`

export function reportMarkdown(runs: EvalRun[], meta: { provider: string; model: string; date: string }): string {
  const lines = [
    `# Évaluation CONOPS — ${meta.provider} ${meta.model} — ${meta.date}`,
    '',
    'Parcours complet par brief : lecture, cartes, Cible, scénarios, fiches, revue, rôles, mesures, champs, relecture. Mesures tirées des contrôles de l’application.',
    '',
    '| Brief | Préparables | Essentiels | Recommandés | Trous | À relire | Citations retrouvées | Acteurs attendus | Acteurs sans appui | Appels IA | Durée |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of runs) {
    const s = r.score
    if (!s) {
      lines.push(`| ${r.title} | échec : ${r.error ?? '?'} | | | | | | | | ${r.llmCalls} | ${Math.round(r.durationMs / 1000)} s |`)
      continue
    }
    lines.push(
      `| ${r.title} | ${pct(s.preparable.ok, s.preparable.total)} | ${pct(s.essentials.ok, s.essentials.total)} | ${pct(s.recommended.ok, s.recommended.total)} | ${s.holes} | ${s.pending} | ${pct(s.citations.found, s.citations.total)} | ${pct(s.expectedActorsFound.found.length, s.expectedActorsFound.found.length + s.expectedActorsFound.missing.length)} | ${s.unsupportedActors.length} | ${r.llmCalls} | ${Math.round(r.durationMs / 1000)} s |`,
    )
  }
  for (const r of runs) {
    if (!r.score) continue
    const s = r.score
    lines.push('', `## ${r.title}`, '')
    lines.push(`- Essentiels préparables manquants : ${s.preparable.failing.join(', ') || 'aucun'}`)
    lines.push(`- Acteurs attendus absents : ${s.expectedActorsFound.missing.join(', ') || 'aucun'} ; acteurs sans appui dans le brief : ${s.unsupportedActors.join(', ') || 'aucun'}`)
    lines.push(`- Irritants non placés : ${s.unplacedPainPoints}`)
    lines.push('- Étapes :')
    for (const st of s.stages) lines.push(`  - ${st.stage} — ${st.status}${st.durationMs !== undefined ? ` (${seconds(st.durationMs)})` : ''}${st.detail ? ` : ${st.detail}` : ''}`)
  }
  return lines.join('\n') + '\n'
}
