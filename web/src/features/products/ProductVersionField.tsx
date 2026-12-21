import { useState } from 'react'
import type { ProductVersion } from '../../api/types'
import { nextVersionName, OUT_OF_PRODUCT, versionColor, versionLabel } from './productVersions'

const NEW_VERSION = '__new__'

interface SelectProps {
  versions: ProductVersion[]
  // Activity.productVersionId (absent : non précisée).
  value: string | undefined
  onChange: (versionId: string | undefined) => void
  // Crée une version dans le produit (relu juste avant, voir
  // ProjectShell.createProductVersion) et la renvoie — absent : pas de
  // création possible ici (visite guidée).
  onCreateVersion?: (name: string) => Promise<ProductVersion>
  id?: string
  ariaLabel?: string
  // Libellés courts (« V1 » plutôt que « À partir de V1 ») pour une
  // cellule de tableau (onglet Édition).
  compact?: boolean
}

// Sélecteur de version d'une activité (Cible) : à partir de quelle version
// le produit la prend en charge, « Hors produit », ou non précisée. Une
// version manquante se crée sur place (« + Nouvelle version… »), puis est
// aussitôt sélectionnée — et disponible pour toutes les missions du
// produit. Partagé par la fiche d'activité du diagramme et le tableau des
// activités de l'onglet Édition : mêmes choix, même comportement.
export function ProductVersionSelect({ versions, value, onChange, onCreateVersion, id, ariaLabel, compact = false }: SelectProps) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Version tout juste créée, affichée avant que la liste du produit
  // rafraîchie ne la contienne.
  const [pending, setPending] = useState<ProductVersion | null>(null)
  const options = pending && !versions.some((v) => v.id === pending.id) ? [...versions, pending] : versions
  const known = !value || value === OUT_OF_PRODUCT || options.some((v) => v.id === value)
  // Code couleur de la version choisie (liseré gauche du sélecteur).
  const selectedIndex = options.findIndex((v) => v.id === value)

  async function create() {
    if (!onCreateVersion || busy) return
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

  if (creating) {
    return (
      <div className={compact ? 'product-version-create product-version-create-compact' : 'product-version-create'}>
        <input
          aria-label="Nom de la nouvelle version"
          value={name}
          autoFocus
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void create()
            if (e.key === 'Escape') setCreating(false)
          }}
        />
        <button type="button" onClick={() => void create()} disabled={busy} title="Créer la version">
          {busy ? '…' : compact ? '✓' : 'Créer'}
        </button>
        <button type="button" onClick={() => setCreating(false)} disabled={busy} title="Annuler" aria-label="Annuler">
          {compact ? '✕' : 'Annuler'}
        </button>
        {error && <span className="error">{error}</span>}
      </div>
    )
  }

  return (
    <select
      id={id}
      aria-label={ariaLabel}
      className={compact ? 'activity-version-select' : undefined}
      style={selectedIndex >= 0 ? { borderLeft: `6px solid ${versionColor(selectedIndex).fill}` } : undefined}
      title={compact ? 'Version du produit à partir de laquelle il prend en charge cette activité' : undefined}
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
      <option value="">{compact ? '— version —' : 'Non précisée'}</option>
      <option value={OUT_OF_PRODUCT}>{compact ? 'Hors produit' : 'Hors produit (reste manuelle ou faite par un autre outil)'}</option>
      {options.map((v) => (
        <option key={v.id} value={v.id}>
          {compact ? versionLabel(v) : `À partir de ${versionLabel(v)}`}
        </option>
      ))}
      {onCreateVersion && <option value={NEW_VERSION}>+ Nouvelle version…</option>}
    </select>
  )
}

interface FieldProps {
  versions: ProductVersion[]
  value: string | undefined
  onChange: (versionId: string | undefined) => void
  onCreateVersion?: (name: string) => Promise<ProductVersion>
}

// Champ « Version » de la fiche d'activité du diagramme.
export function ProductVersionField(props: FieldProps) {
  return (
    <div className="product-version-field">
      <label className="field-label" htmlFor="activity-product-version">
        Version
      </label>
      <ProductVersionSelect {...props} id="activity-product-version" />
    </div>
  )
}
