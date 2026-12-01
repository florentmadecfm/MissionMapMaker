import { useState } from 'react'
import type { Product, Project } from '../../api/types'
import type { OpenProductItem } from '../products/traceability'
import { ActorDetail } from './ActorDetail'
import { ActorProfileModal } from './ActorProfileModal'

interface Props {
  project: Project
  onChange: (project: Project) => void
  // Acteur à présélectionner à l'ouverture — utilisé quand on arrive sur
  // cet onglet depuis "Ouvrir cette mission" de l'écran transverse Acteurs
  // (ActorMissionsScreen.tsx), pour continuer sur le même acteur plutôt
  // que de retomber sur le premier de la liste.
  initialActorId?: string
  // Tous les produits (ProjectShell.tsx, déjà chargés pour l'ensemble de
  // l'app) — résolu ci-dessous en LE produit de cette mission
  // (project.productId) pour ActorDetail.tsx (angle "Produit → Persona",
  // plan Produit/KPI/Missions). null tant que le premier chargement n'a
  // pas répondu, comme partout ailleurs où `products` est reçu.
  products?: Product[] | null
  // Transmis tels quels à ActorDetail.tsx (voir ce fichier).
  onOpenProductItem?: OpenProductItem
  traceHint?: string
}

// Sauvegarde automatique (ProjectShell.tsx) : cet onglet ne persiste plus
// lui-même, il se contente de remonter chaque changement via onChange.
export function ActorView({ project, onChange, initialActorId, products, onOpenProductItem, traceHint }: Props) {
  const [actorId, setActorId] = useState<string | null>(initialActorId ?? project.actors[0]?.id ?? null)
  const [profileOpen, setProfileOpen] = useState(false)

  if (project.actors.length === 0) {
    return <p className="placeholder">Ajoutez au moins un persona pour voir cette vue.</p>
  }

  const actor = project.actors.find((a) => a.id === actorId) ?? project.actors[0]
  const product = products?.find((p) => p.id === project.productId)

  return (
    <div className="actor-view">
      <header className="editor-header">
        <p className="nl-hint" style={{ flex: 1 }}>
          Cliquez sur "Voir la fiche" pour consulter et compléter la fiche du persona sélectionné (à propos,
          bio, objectifs, points de friction du métier).
        </p>
      </header>

      <div className="actor-select-row">
        <select
          className="actor-select"
          value={actor.id}
          onChange={(e) => setActorId(e.target.value)}
        >
          {project.actors.map((a) => (
            <option key={a.id} value={a.id} style={{ color: a.color }}>
              {a.name}
            </option>
          ))}
        </select>
        <button type="button" className="actor-profile-button" onClick={() => setProfileOpen(true)}>
          Voir la fiche
        </button>
      </div>

      <ActorDetail
        project={project}
        actorId={actor.id}
        product={product}
        onOpenProductItem={onOpenProductItem}
        traceHint={traceHint}
      />

      {profileOpen && (
        <ActorProfileModal
          project={project}
          actorId={actor.id}
          onChange={onChange}
          onClose={() => setProfileOpen(false)}
        />
      )}
    </div>
  )
}
