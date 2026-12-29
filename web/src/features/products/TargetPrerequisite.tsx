import { useState } from 'react'
import type { Project } from '../../api/types'

// Lot B de l'audit (« assouplir la dépendance à la Cible ») : une étape qui
// a besoin de la Cible d'une mission ne reste plus vide ou grisée — elle
// dit ce qui manque et propose de le faire sur place. La Cible reste
// l'ancrage des scénarios (ils décrivent le système futur) : on enlève le
// blocage, pas la règle.
//
// createTarget : crée la Cible d'une mission (copie complète de son état
// Actuel, à faire évoluer ensuite), fournie par le shell — absente pendant
// la visite guidée ou en lecture seule.
export function TargetPrerequisite({
  missions,
  why,
  createTarget,
  proposeTarget,
  onGoToCartographier,
}: {
  // Missions du produit encore sans Cible.
  missions: Project[]
  // Ce que la Cible débloque ici (une phrase).
  why: string
  createTarget?: (missionId: string) => Promise<void>
  // Lot G2 : la Cible proposée par l'IA, à relire sur la carte.
  proposeTarget?: (missionId: string) => Promise<void>
  onGoToCartographier?: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (missions.length === 0) return null

  async function create(missionId: string, how: 'copy' | 'ai' = 'copy') {
    const run = how === 'ai' ? proposeTarget : createTarget
    if (!run) return
    setBusy(`${how}:${missionId}`)
    setError(null)
    try {
      await run(missionId)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="target-prereq" role="note">
      <p>
        <strong>À faire après la Cible.</strong> {why}
      </p>
      {(createTarget || proposeTarget) && (
        <ul className="target-prereq-list">
          {missions.map((m) => (
            <li key={m.id}>
              {proposeTarget && (
                <button type="button" className="ai-action" disabled={busy !== null || m.activities.length === 0} onClick={() => void create(m.id, 'ai')}>
                  {busy === `ai:${m.id}` ? 'L’IA propose la Cible…' : `✨ Proposer la Cible de « ${m.name} » (IA)`}
                </button>
              )}
              {createTarget && (
                <button type="button" disabled={busy !== null} onClick={() => void create(m.id)}>
                  {busy === `copy:${m.id}` ? 'Création…' : `Créer la Cible de « ${m.name} »`}
                </button>
              )}
              <span className="conops-hint">
                {proposeTarget ? ' l’IA part de l’Actuel, des irritants et du cadrage ; ou une copie de l’Actuel, à faire évoluer' : ' copie de son état Actuel, à faire évoluer ensuite'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {onGoToCartographier && (
        <button type="button" className="target-prereq-carto" onClick={onGoToCartographier}>
          Aller à l’étape 2, Cartographier
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
