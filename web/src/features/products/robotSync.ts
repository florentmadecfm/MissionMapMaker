import type { RobotSyncReport } from '../../api/types'

// Compte rendu lisible d'un envoi vers le projet Robot Framework
// (POST /api/products/{id}/robot-sync, internal/robot.SyncReport) : une
// phrase de synthèse, puis les points qui demandent une action (fichiers
// non modifiés et pourquoi, SSS sans test, nouveaux mots-clés à
// implémenter).

function count(n: number, singular: string, plural: string): string {
  return `${n} ${n > 1 ? plural : singular}`
}

export function describeRobotSync(report: RobotSyncReport): { summary: string; details: string[] } {
  const created = report.created ?? []
  const updated = report.updated ?? []
  const unchanged = report.unchanged ?? []
  const deleted = report.deleted ?? []
  const added = report.keywordsAdded ?? []

  const files = [
    created.length > 0 && count(created.length, 'suite créée', 'suites créées'),
    updated.length > 0 && count(updated.length, 'mise à jour', 'mises à jour'),
    unchanged.length > 0 && count(unchanged.length, 'inchangée', 'inchangées'),
    deleted.length > 0 && count(deleted.length, 'obsolète supprimée', 'obsolètes supprimées'),
  ].filter(Boolean)
  const keywords =
    added.length > 0
      ? `${count(added.length, 'nouveau mot-clé à implémenter ajouté', 'nouveaux mots-clés à implémenter ajoutés')} à ${report.resource}`
      : `aucun nouveau mot-clé (${report.resource} inchangé)`
  const summary =
    `Envoyé dans ${report.dir}${report.createdDir ? ' (dossier créé)' : ''} : ` +
    `${files.length > 0 ? files.join(', ') : 'aucune suite'} ; ${keywords} — ${count(report.keywordsTotal, 'mot-clé utilisé', 'mots-clés utilisés')} par les tests.`

  const details: string[] = []
  for (const s of report.skipped ?? []) details.push(`${s.path} non modifié : ${s.reason}.`)
  const empty = report.emptySpecs ?? []
  if (empty.length > 0) details.push(`Sans test ni scénario, donc sans suite : ${empty.join(', ')}.`)
  if (added.length > 0) {
    const shown = added.slice(0, 5).join(' ; ')
    details.push(`À implémenter : ${shown}${added.length > 5 ? ` (et ${added.length - 5} autres)` : ''}.`)
  }
  return { summary, details }
}
