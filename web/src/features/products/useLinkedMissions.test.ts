import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, ProjectSummary } from '../../api/types'
import { linkedMissionList, staleMissionIds, useLinkedMissions } from './useLinkedMissions'

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client')
  return { ...actual, api: { getProject: vi.fn(), saveProject: vi.fn() } }
})
import { api, ConflictError } from '../../api/client'

const mission = (id: string, updatedAt: string, extra: Partial<Project> = {}): Project =>
  ({ id, name: id, createdAt: '', updatedAt, actors: [], phases: [], activities: [], interactions: [], ...extra }) as Project
const summary = (id: string, updatedAt: string): ProjectSummary => ({ id, name: id, updatedAt, productId: 'p1' })

const getProject = vi.mocked(api.getProject)
const saveProject = vi.mocked(api.saveProject)

beforeEach(() => {
  getProject.mockReset()
  saveProject.mockReset()
})

describe('staleMissionIds / linkedMissionList', () => {
  it('ne relit que les missions dont la date de modification a changé, jamais la mission ouverte', () => {
    const cache = { a: mission('a', 't1'), b: mission('b', 't1') }
    const linked = [summary('a', 't1'), summary('b', 't2'), summary('c', 't1'), summary('d', 't9')]
    expect(staleMissionIds(linked, cache, 'd')).toEqual(['b', 'c'])
  })

  it('montre la mission ouverte telle qu’elle est modifiée, dans l’ordre de la liste', () => {
    const live = mission('b', 't1', { name: 'en cours' })
    const list = linkedMissionList([summary('a', 't1'), summary('b', 't1'), summary('z', 't1')], { a: mission('a', 't1'), b: mission('b', 't1') }, live)
    expect(list.map((m) => m.id)).toEqual(['a', 'b'])
    expect(list[1]).toBe(live)
  })
})

describe('useLinkedMissions', () => {
  it('charge les missions une fois, puis seulement celle qui a changé', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    const onSaved = vi.fn()
    const { result, rerender } = renderHook((props: { linked: ProjectSummary[] }) => useLinkedMissions({ productId: 'p1', onSaved, ...props }), {
      initialProps: { linked: [summary('a', 't1'), summary('b', 't1')] },
    })
    expect(result.current.list).toBeNull()
    await waitFor(() => expect(result.current.list?.map((m) => m.id)).toEqual(['a', 'b']))
    expect(getProject).toHaveBeenCalledTimes(2)

    // Nouvelle liste, mêmes dates : aucune relecture.
    rerender({ linked: [summary('a', 't1'), summary('b', 't1')] })
    // Mission b modifiée ailleurs : elle seule est relue.
    getProject.mockImplementation(async (id: string) => mission(id, 't2', { name: 'b modifiée' }))
    rerender({ linked: [summary('a', 't1'), summary('b', 't2')] })
    await waitFor(() => expect(result.current.list?.[1].name).toBe('b modifiée'))
    expect(getProject).toHaveBeenCalledTimes(3)
    expect(getProject).toHaveBeenLastCalledWith('b')
  })

  it('lit la mission ouverte dans l’espace de travail sans la relire', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    const live = mission('b', 't1', { name: 'en cours de modification' })
    const { result } = renderHook(() =>
      useLinkedMissions({ productId: 'p1', linked: [summary('a', 't1'), summary('b', 't1')], live, onSaved: vi.fn() }),
    )
    await waitFor(() => expect(result.current.list).not.toBeNull())
    expect(getProject).toHaveBeenCalledTimes(1)
    expect(result.current.list?.[1]).toBe(live)
  })

  it('écrit une mission non ouverte : affichage immédiat, enregistrement, puis liste rafraîchie', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    saveProject.mockImplementation(async (p: Project) => ({ ...p, updatedAt: 't2' }))
    const onSaved = vi.fn()
    const writeOpen = vi.fn(async () => false)
    const { result } = renderHook(() => useLinkedMissions({ productId: 'p1', linked: [summary('a', 't1')], writeOpen, onSaved }))
    await waitFor(() => expect(result.current.list).toHaveLength(1))
    await act(() => result.current.write('a', (p) => ({ ...p, name: 'renommée' })))
    expect(writeOpen).toHaveBeenCalledWith('a', expect.any(Function))
    expect(saveProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', name: 'renommée' }))
    expect(result.current.list?.[0]).toMatchObject({ name: 'renommée', updatedAt: 't2' })
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('revient en arrière si l’enregistrement échoue', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    saveProject.mockRejectedValue(new Error('réseau'))
    const { result } = renderHook(() => useLinkedMissions({ productId: 'p1', linked: [summary('a', 't1')], onSaved: vi.fn() }))
    await waitFor(() => expect(result.current.list).toHaveLength(1))
    await act(async () => {
      await expect(result.current.write('a', (p) => ({ ...p, name: 'renommée' }))).rejects.toThrow('réseau')
    })
    expect(result.current.list?.[0].name).toBe('a')
  })

  it('modifiée ailleurs (409) : montre la version enregistrée et le dit', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    saveProject.mockRejectedValue(new ConflictError(mission('a', 't9', { name: 'par quelqu’un d’autre' })))
    const onSaved = vi.fn()
    const { result } = renderHook(() => useLinkedMissions({ productId: 'p1', linked: [summary('a', 't1')], onSaved }))
    await waitFor(() => expect(result.current.list).toHaveLength(1))
    await act(async () => {
      await expect(result.current.write('a', (p) => ({ ...p, name: 'ma version' }))).rejects.toThrow('modifiée ailleurs')
    })
    expect(result.current.list?.[0].name).toBe('par quelqu’un d’autre')
    expect(onSaved).toHaveBeenCalled()
  })

  it('confie à l’espace de travail l’écriture de la mission qui y est ouverte', async () => {
    getProject.mockImplementation(async (id: string) => mission(id, 't1'))
    const writeOpen = vi.fn(async () => true)
    const { result } = renderHook(() =>
      useLinkedMissions({ productId: 'p1', linked: [summary('a', 't1')], live: mission('a', 't1'), writeOpen, onSaved: vi.fn() }),
    )
    await waitFor(() => expect(result.current.list).toHaveLength(1))
    await act(() => result.current.write('a', (p) => ({ ...p, name: 'renommée' })))
    expect(writeOpen).toHaveBeenCalledTimes(1)
    expect(saveProject).not.toHaveBeenCalled()
  })

  it('visite guidée : missions de démonstration, ni lecture ni écriture', async () => {
    const demo = [mission('demo', 't0')]
    const { result } = renderHook(() => useLinkedMissions({ productId: 'p1', linked: [], demo, onSaved: vi.fn() }))
    expect(result.current.list).toBe(demo)
    await act(() => result.current.write('demo', (p) => ({ ...p, name: 'x' })))
    expect(getProject).not.toHaveBeenCalled()
    expect(saveProject).not.toHaveBeenCalled()
  })
})
