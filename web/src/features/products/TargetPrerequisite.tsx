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
  onGoToCartographier,
}: {
  // Missions du produit encore sans Cible.
  missions: Project[]
  // Ce que la Cible débloque ici (une phrase).
  why: string
  createTarget?: (missionId: string) => Promise<void>
  onGoToCartographier?: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (missions.length === 0) return null

  async function create(missionId: string) {
    if (!createTarget) return
    setBusy(missionId)
    setError(null)
    try {
      await createTarget(missionId)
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
      {createTarget && (
        <ul className="target-prereq-list">
          {missions.map((m) => (
            <li key={m.id}>
              <button type="button" disabled={busy !== null} onClick={() => void create(m.id)}>
                {busy === m.id ? 'Création…' : `Créer la Cible de « ${m.name} »`}
              </button>
              <span className="conops-hint"> copie de son état Actuel, à faire évoluer ensuite</span>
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
