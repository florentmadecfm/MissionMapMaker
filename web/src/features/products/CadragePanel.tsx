import type { Product, ProductConops } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { LinesTextarea } from '../../components/LinesTextarea'

interface Props {
  product: Product
  onChange: (product: Product) => void
  readOnly?: boolean
}

// Étape 1 — Cadrer : ce que le CONOPS tient pour vrai et ce qu'il
// s'interdit (problème à résoudre, exclusions, hypothèses, risques), saisi
// ici et nulle part ailleurs — le document (étape 5) le reprend en lecture.
export function CadragePanel({ product, onChange, readOnly = false }: Props) {
  const conops = product.conops
  const update = (patch: Partial<ProductConops>) => onChange({ ...product, conops: { ...conops, ...patch } })
  return (
    <section className="actor-mission-section cadrage conops">
      <h3>Cadrage du CONOPS</h3>
      <label className="conops-field">
        <span>Problème à résoudre</span>
        <AutoGrowTextarea
          value={conops.problem ?? ''}
          disabled={readOnly}
          placeholder="Du point de vue de l’exploitant, sans solution technique. Ex. De nuit, à la suite d’une alarme, l’opérateur de garde doit confirmer ou lever le doute sans envoyer personne en zone dangereuse."
          onChange={(e) => update({ problem: e.target.value })}
        />
      </label>
      <label className="conops-field">
        <span>Exclusions</span>
        <AutoGrowTextarea
          value={conops.exclusions ?? ''}
          disabled={readOnly}
          placeholder="Ce que le produit ne fera pas, même plus tard."
          onChange={(e) => update({ exclusions: e.target.value })}
        />
      </label>
      <div className="conops-field">
        <span>Hypothèses</span>
        <LinesTextarea
          value={conops.assumptions}
          onChange={(next) => update({ assumptions: next })}
          placeholder="Une hypothèse par ligne (ex. le réseau est disponible en salle)."
          aria-label="Hypothèses"
        />
      </div>
      <div className="conops-field">
        <span>Risques</span>
        <LinesTextarea
          value={conops.risks}
          onChange={(next) => update({ risks: next })}
          placeholder="Un risque par ligne (ex. refus du personnel de saisir sur tablette)."
          aria-label="Risques"
        />
      </div>
    </section>
  )
}
