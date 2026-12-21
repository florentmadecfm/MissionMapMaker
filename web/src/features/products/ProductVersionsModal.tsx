import type { Product } from '../../api/types'
import { ProductVersionsEditor } from './ProductVersionsEditor'
import { useProductAutosave } from './useProductAutosave'

interface Props {
  product: Product
  // Après chaque sauvegarde du produit (rafraîchit la liste du shell, donc
  // le diagramme).
  onSaved: () => void
  getUsage: (versionId: string) => Promise<{ activities: number; missionNames: string[] }>
  clearMissions: (versionId: string) => Promise<void>
  onClose: () => void
}

// « Gérer les versions… » depuis le diagramme : même éditeur que Produit ›
// Stratégie, sur un brouillon du produit sauvegardé automatiquement
// (useProductAutosave : une frappe de renommage ne déclenche pas une
// requête par caractère, et rien n'est perdu à la fermeture).
export function ProductVersionsModal({ product, onSaved, getUsage, clearMissions, onClose }: Props) {
  const { draft, update, saving, saveError } = useProductAutosave(product, onSaved)
  if (!draft) return null
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal product-versions-modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Versions du produit « {draft.name} »</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>
        <p className="product-versions-hint">
          Dans l'ordre de livraison : le filtre « Version » du diagramme montre ce que le produit prend en charge à
          chacune. Partagées par toutes les missions du produit.
        </p>
        <ProductVersionsEditor product={draft} onChange={update} getUsage={getUsage} clearMissions={clearMissions} />
        <p className="mission-specs-save" aria-live="polite">
          {saving ? 'Enregistrement…' : saveError ? `Échec : ${saveError}` : ''}
        </p>
      </div>
    </div>
  )
}
