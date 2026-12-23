import { useId, useState, type ReactNode } from 'react'
import type { Product, Project } from '../../api/types'
import { ReadOnlyProcessDiagram } from '../process-diagram/ReadOnlyProcessDiagram'
import { toWorkingProject } from '../project-shell/activeVariant'

// Choix d'affichage mémorisé pour ce navigateur (confort de lecture) :
// le dernier choix devient celui par défaut des autres blocs.
const VIEW_KEY = 'mmm-conops-map-or-table'
export type MapView = 'diagram' | 'table'
type View = MapView

export function storedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'diagram'
  } catch {
    return 'diagram'
  }
}

export function storeView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, view)
  } catch {
    // Stockage indisponible (navigation privée) : le choix vaut pour cette page.
  }
}

interface Props {
  caption: string
  mission: Project | undefined
  variant: 'current' | 'target'
  product: Product
  // Le tableau, rendu comme les autres tableaux du CONOPS.
  table: ReactNode
}

// Onglet CONOPS : une mission en tableau ou en diagramme (demande
// utilisateur : « inclus les diagrammes avec les tableaux, avec un bouton
// radio pour passer de l'un à l'autre »). Le diagramme est le rendu en
// lecture seule de la mission (variante Actuel ou Cible, étiquettes de
// version comprises), toujours à jour puisque relu avec les missions.
export function ConopsMapOrTable({ caption, mission, variant, product, table }: Props) {
  const [view, setView] = useState<View>(storedView)
  const name = useId()
  const choose = (next: View) => {
    setView(next)
    storeView(next)
  }
  return (
    <div className="conops-map-or-table">
      <div className="conops-view-switch" role="radiogroup" aria-label={`Affichage — ${caption}`}>
        <label>
          <input type="radio" name={name} checked={view === 'table'} onChange={() => choose('table')} /> Tableau
        </label>
        <label>
          <input type="radio" name={name} checked={view === 'diagram'} onChange={() => choose('diagram')} /> Diagramme
        </label>
      </div>
      {view === 'table' ? (
        table
      ) : mission && (variant === 'current' || mission.target) ? (
        <figure className="conops-diagram">
          <div className="conops-diagram-canvas">
            <ReadOnlyProcessDiagram project={toWorkingProject(mission, variant)} product={product} embedded />
          </div>
          <figcaption className="conops-hint">{caption}</figcaption>
        </figure>
      ) : (
        <p className="conops-missing">À compléter — carte indisponible.</p>
      )}
    </div>
  )
}

// Tableau du CONOPS (même rendu que les autres tableaux de l'onglet).
export function ConopsTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="conops-table-wrap">
      <table className="conops-table">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
