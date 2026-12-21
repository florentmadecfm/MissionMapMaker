import { api } from '../../api/client'
import type { Project } from '../../api/types'
import { clearVersionFromProject } from './productVersions'

// Missions non ouvertes : relues depuis le serveur (version la plus
// récente) — la mission ouverte dans le shell, elle, est passée par
// l'appelant depuis son état (plus récent que le serveur tant que sa
// sauvegarde automatique n'est pas partie).
export function loadMissions(ids: string[]): Promise<Project[]> {
  return Promise.all(ids.map((id) => api.getProject(id)))
}

// Version supprimée : ses activités redeviennent « non précisées » dans
// chaque mission (relue juste avant, pour ne rien écraser), enregistrée
// seulement si elle change. Même patron que la suppression d'une SSS
// (ProjectShell.removeSpecFromOtherMissions).
export async function clearVersionInMissions(ids: string[], versionId: string): Promise<void> {
  for (const id of ids) {
    const mission = await api.getProject(id)
    const cleared = clearVersionFromProject(mission, versionId)
    if (cleared !== mission) await api.saveProject(cleared)
  }
}
