import { describe, expect, it } from 'vitest'
import type { ConopsComment } from '../../api/types'
import { allApproved, canSubmit, changesRequested, openComments, recordDecision, reviewOf, submitForReview } from './conopsReview'

// Lot E1 de l'audit : circuit de relecture et commentaires.
describe('circuit de relecture', () => {
  it('par défaut : un relecteur par rôle, à nommer, en brouillon', () => {
    const review = reviewOf({})
    expect(review.status).toBe('draft')
    expect(review.reviewers.map((r) => r.role)).toEqual(['exploitant', 'moa', 'moe'])
    expect(canSubmit(review)).toBe(false)
  })

  it('soumis puis approuvé par tous les relecteurs nommés (l’exploitant au moins)', () => {
    let review = reviewOf({ review: { reviewers: [{ role: 'exploitant', name: 'Chef de salle' }, { role: 'moe', name: 'Intégrateur' }] } })
    expect(canSubmit(review)).toBe(true)
    review = submitForReview(review, '2026-12-24')
    expect(review.status).toBe('in_review')
    // Les rôles non sollicités (MOA ici) ne sont pas attendus.
    expect(review.reviewers.map((r) => r.decision)).toEqual(['pending', undefined, 'pending'])
    review = recordDecision(review, 'exploitant', 'approved', '', '2026-12-24')
    expect(allApproved(review)).toBe(false)
    review = recordDecision(review, 'moe', 'changes', 'Préciser le mode dégradé', '2026-12-24')
    expect(changesRequested(review).map((r) => r.name)).toEqual(['Intégrateur'])
    review = recordDecision(review, 'moe', 'approved', '', '2026-12-25')
    expect(allApproved(review)).toBe(true)
    // Resoumettre remet les avis à zéro.
    expect(allApproved(submitForReview(review, '2026-12-26'))).toBe(false)
  })

  it('sans exploitant nommé, rien n’est approuvé', () => {
    const review = recordDecision(submitForReview(reviewOf({ review: { reviewers: [{ role: 'moa', name: 'DSI' }] } }), 'x'), 'moa', 'approved', '', 'x')
    expect(allApproved(review)).toBe(false)
  })
})

describe('commentaires', () => {
  it('compte les commentaires en suspens, par section', () => {
    const comments: ConopsComment[] = [
      { id: '1', sectionId: 'concept', text: 'a' },
      { id: '2', sectionId: 'concept', text: 'b', resolved: true },
      { id: '3', sectionId: 'mission', text: 'c' },
    ]
    expect(openComments(comments).length).toBe(2)
    expect(openComments(comments, 'concept').map((c) => c.id)).toEqual(['1'])
    expect(openComments(undefined).length).toBe(0)
  })
})
