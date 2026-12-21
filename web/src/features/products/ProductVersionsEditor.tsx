import { ArrowDown, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import type { Product } from '../../api/types'
import {
  addVersion,
  moveVersion,
  nextVersionName,
  removeVersion,
  renameVersion,
  versionColor,
  versionColorStyle,
  versionLabel,
} from './productVersions'

interface Props {
  product: Product
  // Chaque modification (création, renommage, ordre, suppression) remonte
  // aussitôt : l'appelant l'enregistre (sauvegarde automatique).
  onChange: (product: Product) => void
  // Activités qui utilisent une version, toutes missions liées confondues
  // (confirmation de suppression).
  getUsage: (versionId: string) => Promise<{ activities: number; missionNames: string[] }>
  // Remet ces activités à « non précisée » dans les missions liées, AVANT
  // le retrait de la version du produit : un échec laisse la version en
  // place, rien ne pointe alors vers une version disparue.
  clearMissions: (versionId: string) => Promise<void>
  disabled?: boolean
}

// Versions du produit (V1, V2… ou des noms choisis), dans l'ordre de
// livraison : c'est cet ordre qui définit ce que le produit prend en
// charge « à l'instant t » dans le diagramme. Les activités y renvoient
// par id : renommer ou réordonner se répercute partout sans rien
// réécrire. Utilisé dans Produit › Stratégie et depuis le diagramme
// (« Gérer les versions… »).
export function ProductVersionsEditor({ product, onChange, getUsage, clearMissions, disabled = false }: Props) {
  const [newName, setNewName] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const versions = product.versions

  function add() {
    onChange(addVersion(product, newName).product)
    setNewName('')
  }

  async function remove(id: string) {
    const version = versions.find((v) => v.id === id)
    if (!version) return
    setBusyId(id)
    setError(null)
    try {
      const usage = await getUsage(id)
      const message =
        usage.activities > 0
          ? `Supprimer la version « ${versionLabel(version)} » ? Elle est utilisée par ${usage.activities} activité${usage.activities > 1 ? 's' : ''} (${usage.missionNames.join(', ')}), qui redeviendront « non précisées ».`
          : `Supprimer la version « ${versionLabel(version)} » ?`
      if (!window.confirm(message)) return
      await clearMissions(id)
      onChange(removeVersion(product, id))
    } catch (e) {
      setError(`Suppression impossible : ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="product-versions">
      {versions.length === 0 ? (
        <p className="placeholder">Aucune version pour l'instant.</p>
      ) : (
        <ol className="product-version-list">
          {versions.map((v, i) => (
            <li key={v.id}>
              {/* Numéro dans la couleur de la version (code couleur partagé
                  avec le diagramme et les exports). */}
              <span className="product-version-rank" style={versionColorStyle(versionColor(i))} title="Couleur de la version">
                {i + 1}
              </span>
              <input
                aria-label={`Nom de la version ${i + 1}`}
                value={v.name}
                placeholder="(sans nom)"
                disabled={disabled}
                onChange={(e) => onChange(renameVersion(product, v.id, e.target.value))}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={`Avancer ${versionLabel(v)}`}
                title="Livrée plus tôt"
                disabled={disabled || i === 0}
                onClick={() => onChange(moveVersion(product, v.id, -1))}
              >
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Reculer ${versionLabel(v)}`}
                title="Livrée plus tard"
                disabled={disabled || i === versions.length - 1}
                onClick={() => onChange(moveVersion(product, v.id, 1))}
              >
                <ArrowDown size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Supprimer ${versionLabel(v)}`}
                disabled={disabled || busyId !== null}
                onClick={() => void remove(v.id)}
              >
                {busyId === v.id ? 'Suppression…' : 'supprimer'}
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="add-item-row">
        <input
          aria-label="Nom de la nouvelle version"
          placeholder={`Nouvelle version (ex. ${nextVersionName(versions)})`}
          value={newName}
          disabled={disabled}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" onClick={add} disabled={disabled}>
          Ajouter
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
