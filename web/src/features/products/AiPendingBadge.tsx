import type { Product } from '../../api/types'
import { acceptAi, isAiPending } from './conopsDraft'

// Lot G1 : un champ rédigé par l'IA reste signalé tant qu'il n'est pas
// relu — le modifier, ou « Valider », le fait sien.
export function AiPendingBadge({ product, field, onChange, readOnly }: { product: Product; field: string; onChange: (p: Product) => void; readOnly?: boolean }) {
  if (!isAiPending(product.conops, field)) return null
  return (
    <span className="ai-pending" data-ai-pending={field}>
      ✨ Proposé par l’IA — à relire
      {!readOnly && (
        <button type="button" className="conops-edit-link" onClick={() => onChange({ ...product, conops: acceptAi(product.conops, [field]) })}>
          Valider
        </button>
      )}
    </span>
  )
}
