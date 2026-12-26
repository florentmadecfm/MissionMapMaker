import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ConflictError, normalizeProject } from '../../api/client'
import type { Project, ProjectSummary } from '../../api/types'

// Modification d'une mission : fonction pure appliquée à sa version la
// plus récente connue (jamais à une copie capturée plus tôt).
export type MissionUpdate = (mission: Project) => Project

// Fournie par le shell : applique la modification à la mission ouverte
// dans son espace de travail et l'enregistre par sa sauvegarde — false si
// cette mission n'y est pas ouverte.
export type WriteOpenMission = (missionId: string, update: MissionUpdate) => Promise<boolean>

// Missions à relire : celles dont la copie en mémoire n'a pas la date de
// modification annoncée par la liste des missions. La mission ouverte dans
// l'espace de travail n'est jamais relue : sa version en cours d'édition
// est la plus récente.
export function staleMissionIds(linked: ProjectSummary[], cache: Record<string, Project>, liveId: string | null): string[] {
  return linked.filter((s) => s.id !== liveId && cache[s.id]?.updatedAt !== s.updatedAt).map((s) => s.id)
}

// Missions rattachées, dans l'ordre de la liste : la mission ouverte telle
// qu'elle est en train d'être modifiée, les autres depuis le cache. Une
// mission pas encore chargée est absente (elle apparaît à son arrivée).
export function linkedMissionList(linked: ProjectSummary[], cache: Record<string, Project>, live: Project | null): Project[] {
  return linked.flatMap((s) => {
    const mission = live && live.id === s.id ? live : cache[s.id]
    return mission ? [mission] : []
  })
}

interface Options {
  productId: string | null
  // Résumés des missions rattachées au produit (liste du shell).
  linked: ProjectSummary[]
  // Mission ouverte dans l'espace de travail du shell (Cartographier).
  live?: Project | null
  writeOpen?: WriteOpenMission
  // Rafraîchit la liste des missions après un enregistrement.
  onSaved: () => void
  // Visite guidée : missions de démonstration, jamais chargées ni écrites.
  demo?: Project[]
}

export interface LinkedMissions {
  // null tant que les missions de ce produit n'ont jamais été chargées.
  list: Project[] | null
  loading: boolean
  error: string | null
  // Modifie une mission et l'enregistre : par l'espace de travail si elle
  // y est ouverte, sinon directement (affichage immédiat, retour arrière
  // si l'enregistrement échoue).
  write: (missionId: string, update: MissionUpdate) => Promise<void>
}

// Source unique des missions d'un produit pour tout le parcours CONOPS
// (étapes, document, indicateurs) et l'étape Exiger (lot A de l'audit) :
// une seule copie par mission, relue seulement quand sa date de
// modification change — plus de rechargement complet à chaque
// enregistrement ni au retour sur la fenêtre, plus de copies divergentes
// entre le parcours, l'espace de travail et Exiger.
export function useLinkedMissions({ productId, linked, live = null, writeOpen, onSaved, demo }: Options): LinkedMissions {
  const [cache, setCache] = useState<Record<string, Project>>({})
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cacheRef = useRef(cache)
  cacheRef.current = cache
  const linkedRef = useRef(linked)
  linkedRef.current = linked
  const writeOpenRef = useRef(writeOpen)
  writeOpenRef.current = writeOpen
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  const liveId = live?.id ?? null
  const key = linked.map((s) => `${s.id}@${s.updatedAt}`).join(',')

  useEffect(() => {
    if (demo || !productId) return
    const stale = staleMissionIds(linkedRef.current, cacheRef.current, liveId)
    if (stale.length === 0) {
      setLoadedFor(productId)
      setLoading(false)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all(stale.map((id) => api.getProject(id)))
      .then((projects) => {
        if (cancelled) return
        setCache((prev) => ({ ...prev, ...Object.fromEntries(projects.map((p) => [p.id, p])) }))
        setLoadedFor(productId)
      })
      .catch((e) => {
        if (!cancelled) setError(String(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [productId, key, liveId, demo])

  // La mission ouverte entre au cache à son ouverture et après chaque
  // enregistrement (sa date de modification change) — pas à chaque frappe :
  // quand une autre mission s'ouvre, elle n'a donc pas à être relue.
  const liveUpdatedAt = live?.updatedAt
  useEffect(() => {
    if (!live) return
    setCache((prev) => (prev[live.id] === live ? prev : { ...prev, [live.id]: live }))
    // live : seulement à l'ouverture et à l'enregistrement (voir ci-dessus).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveId, liveUpdatedAt])

  const write = useCallback(
    async (missionId: string, update: MissionUpdate) => {
      if (demo) return
      if (writeOpenRef.current && (await writeOpenRef.current(missionId, update))) return
      const summary = linkedRef.current.find((s) => s.id === missionId)
      const cached = cacheRef.current[missionId]
      const base = summary && cached && cached.updatedAt === summary.updatedAt ? cached : await api.getProject(missionId)
      const next = update(base)
      if (next === base) return
      setCache((prev) => ({ ...prev, [missionId]: next }))
      try {
        const saved = await api.saveProject(next)
        setCache((prev) => ({ ...prev, [saved.id]: saved }))
        onSavedRef.current()
      } catch (e) {
        // Lot E1 : modifiée ailleurs entre-temps — on montre la version
        // enregistrée (pas la nôtre, refusée) et on le dit.
        if (e instanceof ConflictError && e.current) {
          const current = normalizeProject(e.current as Project)
          setCache((prev) => ({ ...prev, [missionId]: current }))
          onSavedRef.current()
          throw new Error('Mission modifiée ailleurs (un autre onglet ou une autre personne) : sa version enregistrée est affichée, refaites votre modification.')
        }
        setCache((prev) => (prev[missionId] === next ? { ...prev, [missionId]: base } : prev))
        throw e
      }
    },
    [demo],
  )

  // Tableau stable entre deux rendus tant que rien ne change : le document
  // CONOPS et les indicateurs sont mémoïsés sur cette liste.
  const ready = productId !== null && (loadedFor === productId || staleMissionIds(linked, cache, liveId).length === 0)
  const list = useMemo(() => demo ?? (ready ? linkedMissionList(linked, cache, live) : null), [demo, ready, linked, cache, live])
  return { list, loading, error, write }
}
