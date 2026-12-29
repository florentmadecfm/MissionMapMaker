import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../src/api/types'
import { normalizeProduct } from '../src/api/client'
import { emergencyMission, emergencyProduct } from '../src/features/help/emergencyExample'
import { applyBrief } from '../src/features/products/conopsBrief'
import { EVAL_CASES } from './cases'
import { reportMarkdown, scoreConops } from './score'

// Lot H6 : la notation de l'évaluation, sur l'exemple 112 (sans appel à
// un fournisseur) — elle ne doit compter que ce que l'application mesure.
const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const mission = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project
const brief = EVAL_CASES.find((c) => c.id === 'urgence-112')!.brief

describe('notation de l’évaluation', () => {
  it('compte essentiels, trous, citations et acteurs à partir des contrôles de l’application', () => {
    const product = applyBrief(
      normalizeProduct({ ...emergencyProduct(base, 'm1'), conops: { ...emergencyProduct(base, 'm1').conops, problem: '' } }),
      { problem: 'L’appelant répète tout ; délai de [à chiffrer] s.', hypotheses: [], missions: [], evidence: [{ field: 'problem', quote: "l'appelant doit alors tout répéter" }] },
      { kind: 'brief', text: brief },
    )
    const score = scoreConops({ product, missions: [mission], brief, expectedActors: ['appelant', 'opérateur', 'pompier'], stages: [{ stage: 'brief', status: 'done', detail: '' }] })
    expect(score.missions).toBe(1)
    expect(score.holes).toBe(1)
    expect(score.pending).toBe(1)
    expect(score.citations).toEqual({ total: 1, found: 1 })
    expect(score.preparable.failing).toContain('aiHoles')
    expect(score.essentials.failing).toEqual(expect.arrayContaining(['aiReviewed', 'aiHoles']))
    expect(score.preparable.total).toBeLessThan(score.essentials.total)
    expect(score.expectedActorsFound).toEqual({ found: ['appelant', 'opérateur'], missing: ['pompier'] })
    expect(score.unsupportedActors.length).toBeGreaterThan(0)

    const md = reportMarkdown(
      [
        { id: 'urgence-112', title: 'Centre 112', score, llmCalls: 12, durationMs: 95_400 },
        { id: 'x', title: 'Autre', error: 'Le fournisseur d’IA a mis trop de temps à répondre : réessayez.', llmCalls: 3, durationMs: 180_000 },
      ],
      { provider: 'mistral', model: 'mistral-large', date: '2026-12-28 21:00' },
    )
    expect(md).toContain('# Évaluation CONOPS — mistral mistral-large — 2026-12-28 21:00')
    expect(md).toContain(`| Centre 112 | ${score.preparable.ok}/${score.preparable.total} | ${score.essentials.ok}/${score.essentials.total} |`)
    expect(md).toContain('| 1 | 1 | 1/1 | 2/3 |')
    expect(md).toContain('| Autre | échec : Le fournisseur d’IA a mis trop de temps à répondre : réessayez. |')
    expect(md).toContain('- Acteurs attendus absents : pompier')
  })

  it('les briefs de référence sont complets', () => {
    expect(EVAL_CASES.map((c) => c.id)).toEqual(['restaurant', 'urgence-112', 'livraison'])
    for (const c of EVAL_CASES) {
      expect(c.brief.length).toBeGreaterThan(600)
      expect(c.brief.length).toBeLessThan(20000)
      expect(c.expectedActors.length).toBeGreaterThanOrEqual(3)
    }
  })
})
