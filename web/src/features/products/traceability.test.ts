import { describe, expect, it } from 'vitest'
import type { Product } from '../../api/types'
import { mergeScoped, traceForSpecIds, userStoriesCountLabel, userStoriesCountTitle } from './traceability'

type Item = { id: string; v: string }
const item = (id: string, v = id): Item => ({ id, v })

describe('mergeScoped', () => {
  it('reporte modifications, suppressions et ajouts de la vue restreinte sans toucher au reste', () => {
    const full = [item('a'), item('b'), item('c'), item('d')]
    // Vue de la mission : b et c seulement.
    const before = [item('b'), item('c')]
    const after = [item('c', 'c modifié'), item('e')]
    expect(mergeScoped(full, before, after)).toEqual([item('a'), item('c', 'c modifié'), item('d'), item('e')])
  })

  it('ne supprime rien hors de la vue, même absent de la nouvelle version', () => {
    const full = [item('a'), item('b')]
    expect(mergeScoped(full, [item('b')], [item('b')])).toEqual(full)
  })
})

describe('traceForSpecIds', () => {
  const product = {
    specifications: [
      { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: '', status: 'draft', priority: 'must' },
      { id: 's2', code: 'SSS-002', type: 'StakeholderNeed', text: '', status: 'draft', priority: 'must' },
    ],
    userStories: [{ id: 'u1', specificationId: 's2' }],
    testScenarios: [
      { id: 't1', specificationId: 's1' },
      { id: 't2', specificationId: 's2', userStoryId: 'u1' },
    ],
  } as unknown as Pick<Product, 'specifications' | 'userStories' | 'testScenarios'>

  it('suit SSS → User Stories → tests, dans l’ordre du produit, sans lien pendant', () => {
    const trace = traceForSpecIds(product, ['s2', 'supprimée', 's2'])
    expect(trace.specs.map((s) => s.id)).toEqual(['s2'])
    expect(trace.userStories.map((us) => us.id)).toEqual(['u1'])
    expect(trace.tests.map((t) => t.id)).toEqual(['t2'])
  })

  it('rien sans produit ou sans lien', () => {
    expect(traceForSpecIds(undefined, ['s1']).specs).toEqual([])
    expect(traceForSpecIds(product, []).tests).toEqual([])
  })
})

describe('userStoriesCountLabel', () => {
  it('distingue le nombre de User Stories du nombre de SSS couvertes', () => {
    const stories = ['s1', 's1', 's2', 's3', 's3'].map((specificationId) => ({ specificationId }))
    expect(userStoriesCountLabel(stories)).toBe(' (5 · 3 SSS)')
    expect(userStoriesCountTitle(stories)).toBe('5 User Stories couvrant 3 SSS')
    expect(userStoriesCountLabel([])).toBe('')
  })
})
