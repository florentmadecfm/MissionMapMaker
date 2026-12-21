import { useState } from 'react'
import type { ProductVersion } from '../../api/types'
import { nextVersionName, OUT_OF_PRODUCT, versionLabel } from './productVersions'

const NEW_VERSION = '__new__'

interface Props {
  versions: ProductVersion[]
  // Activity.productVersionId (absent : non précisée).
  value: string | undefined
  onChange: (versionId: string | undefined) => void
  // Crée une version dans le produit (relu juste avant, voir
  // ProjectShell.createProductVersion) et la renvoie — absent : pas de
  // création possible ici (visite guidée).
  onCreateVersion?: (name: string) => Promise<ProductVersion>
}

// Champ « Version » d'une activité (Cible) : à partir de quelle version le
// produit la prend en charge, « Hors produit », ou non précisée. Une
// version manquante se crée sans quitter la fiche (« + Nouvelle
// version… »), puis est aussitôt sélectionnée — et disponible pour toutes
// les missions du produit.
export function ProductVersionField({ versions, value, onChange, onCreateVersion }: Props) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Version tout juste créée, affichée avant que la liste du produit
  // rafraîchie ne la contienne.
  const [pending, setPending] = useState<ProductVersion | null>(null)
  const options = pending && !versions.some((v) => v.id === pending.id) ? [...versions, pending] : versions
  const known = !value || value === OUT_OF_PRODUCT || options.some((v) => v.id === value)

  async function create() {
    if (!onCreateVersion) return
    setBusy(true)
    setError(null)
    try {
      const version = await onCreateVersion(name.trim() || nextVersionName(options))
      setPending(version)
      onChange(version.id)
      setCreating(false)
      setName('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="product-version-field">
      <label className="field-label" htmlFor="activity-product-version">
        Version
      </label>
      <select
        id="activity-product-version"
        value={known ? (value ?? '') : ''}
        onChange={(e) => {
          if (e.target.value === NEW_VERSION) {
            setCreating(true)
            setName(nextVersionName(options))
            return
          }
          onChange(e.target.value || undefined)
        }}
      >
        <option value="">Non précisée</option>
        <option value={OUT_OF_PRODUCT}>Hors produit (reste manuelle ou faite par un autre outil)</option>
        {options.map((v) => (
          <option key={v.id} value={v.id}>
            À partir de {versionLabel(v)}
          </option>
        ))}
        {onCreateVersion && <option value={NEW_VERSION}>+ Nouvelle version…</option>}
      </select>
      {creating && (
        <div className="item-add">
          <input
            aria-label="Nom de la nouvelle version"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void create()
              if (e.key === 'Escape') setCreating(false)
            }}
          />
          <button type="button" onClick={() => void create()} disabled={busy}>
            {busy ? 'Création…' : 'Créer'}
          </button>
          <button type="button" onClick={() => setCreating(false)} disabled={busy}>
            Annuler
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
