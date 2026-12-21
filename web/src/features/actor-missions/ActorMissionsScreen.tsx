import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { ActorSummary, Product, Project } from '../../api/types'
import { ActorDetail } from '../actor-view/ActorDetail'
import { ActorProfileModal } from '../actor-view/ActorProfileModal'
import { fromWorkingProject, toWorkingProject } from '../project-shell/activeVariant'

interface Props {
  // Index acteur -> missions, tenu à jour par ProjectShell.tsx (rafraîchi
  // après chaque sauvegarde de projet, voir handleSaved) — null tant que
  // le premier chargement n'a pas répondu. Reçu en prop plutôt que chargé
  // ici : garantit que l'écran affiche toujours les dernières données
  // sauvegardées sans action manuelle de l'utilisateur (ADR-046).
  actors: ActorSummary[] | null
  error: string | null
  // Ouvre ce projet dans la vue "projet" habituelle (onglet Vue par
  // acteur, avec cet acteur présélectionné) — remonté par le bouton
  // "Ouvrir cette mission" de chaque section.
  onOpenProject: (projectId: string, actorId: string, variant?: 'target') => void
  // Tous les produits (ProjectShell.tsx) — chaque mission où cette
  // persona apparaît peut être rattachée à un produit DIFFÉRENT (ou
  // aucun) : résolu par mission ci-dessous, jamais un seul produit global
  // pour tout l'écran (angle "Produit → Persona", plan Produit/KPI/
  // Missions). null tant que le premier chargement n'a pas répondu.
  products?: Product[] | null
}

// Écran indépendant de tout projet ouvert (voir ProjectShell.tsx, état
// `view`) : liste les acteurs par NOM à travers toutes les missions
// stockées (rapprochement par nom, insensible à la casse — voir
// ADR-041, aucun catalogue d'acteurs global), et pour l'acteur
// sélectionné, rappelle son implication dans chacune en réutilisant
// ActorDetail (même rendu que l'onglet Vue par acteur d'un projet).
export function ActorMissionsScreen({ actors, error, onOpenProject, products }: Props) {
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const [missionProjects, setMissionProjects] = useState<Record<string, Project>>({})
  const [loadingMissions, setLoadingMissions] = useState(false)
  const [missionsError, setMissionsError] = useState<string | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null)
  const [profileSavedAt, setProfileSavedAt] = useState<string | null>(null)

  // Garde l'acteur déjà sélectionné s'il existe toujours à chaque
  // rafraîchissement de `actors` ; sinon (première charge, ou acteur
  // disparu) retombe sur le premier.
  useEffect(() => {
    if (!actors) return
    setSelectedName((current) => (current && actors.some((a) => a.name === current) ? current : actors[0]?.name ?? null))
  }, [actors])

  const selected = actors?.find((a) => a.name === selectedName) ?? null

  useEffect(() => {
    const current = actors?.find((a) => a.name === selectedName)
    if (!current) return
    setLoadingMissions(true)
    setMissionsError(null)
    Promise.all(current.projects.map((ref) => api.getProject(ref.projectId)))
      .then((projects) => {
        setMissionProjects(Object.fromEntries(projects.map((p) => [p.id, p])))
      })
      .catch((e) => setMissionsError(String(e)))
      .finally(() => setLoadingMissions(false))
  }, [selectedName, actors])

  // Change d'acteur sélectionné : referme la fiche et efface le statut de
  // sauvegarde précédent plutôt que de les laisser flotter sur un acteur
  // différent.
  useEffect(() => {
    setProfileOpen(false)
    setProfileSaveError(null)
    setProfileSavedAt(null)
  }, [selectedName])

  // La fiche persona étant partagée par nom entre missions (ADR-056),
  // peu importe laquelle des missions de cet acteur sert de support à la
  // modale — la mission la plus récente (projects[0], déjà triée par
  // recency par ListActors) sert de mission "porteuse" pour l'édition et
  // la sauvegarde.
  const primaryRef = selected?.projects[0] ?? null
  const primaryProject = primaryRef ? missionProjects[primaryRef.projectId] : null
  // Persona créé dans la Cible seulement : la fiche et le détail portent
  // sur la variante Cible de la mission (sinon l'acteur est introuvable
  // et la fiche ne s'ouvre pas).
  const variantOf = (ref: { variant?: 'target' }) => (ref.variant === 'target' ? 'target' : 'current')

  async function handleProfileSave() {
    if (!primaryProject) return
    setSavingProfile(true)
    setProfileSaveError(null)
    try {
      const saved = await api.saveProject(primaryProject)
      setMissionProjects((prev) => ({ ...prev, [saved.id]: saved }))
      setProfileSavedAt(new Date().toLocaleTimeString())
    } catch (e) {
      setProfileSaveError(String(e))
    } finally {
      setSavingProfile(false)
    }
  }

  if (error) {
    return <p className="error">{error}</p>
  }
  if (!actors) {
    return <p>Chargement…</p>
  }
  if (actors.length === 0) {
    return <p className="placeholder">Aucun persona pour l'instant — ajoutez-en dans une mission (sauvegardé automatiquement).</p>
  }

  return (
    <div className="actor-missions-screen">
      <div className="actor-select-row">
        <select
          className="actor-select"
          value={selectedName ?? ''}
          onChange={(e) => setSelectedName(e.target.value)}
        >
          {actors.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name} ({a.projects.length} mission{a.projects.length > 1 ? 's' : ''})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="actor-profile-button"
          onClick={() => setProfileOpen(true)}
          disabled={!primaryProject}
        >
          Voir la fiche
        </button>
      </div>

      <div className="actor-missions-detail">
        {selected && (
          <>
            {loadingMissions && <p>Chargement des missions…</p>}
            {missionsError && <p className="error">{missionsError}</p>}
            {!loadingMissions &&
              selected.projects.map((ref) => {
                const project = missionProjects[ref.projectId]
                return (
                  <section key={ref.projectId} className="actor-mission-section">
                    <header className="actor-mission-header">
                      <span className="actor-dot" style={{ background: ref.color }} />
                      <h3>{ref.projectName}</h3>
                      <button type="button" onClick={() => onOpenProject(ref.projectId, ref.actorId, ref.variant)}>
                        Ouvrir cette mission
                      </button>
                    </header>
                    {ref.description && <p className="actor-mission-description">{ref.description}</p>}
                    {project ? (
                      <ActorDetail
                        project={toWorkingProject(project, variantOf(ref))}
                        actorId={ref.actorId}
                        product={products?.find((p) => p.id === project.productId)}
                      />
                    ) : (
                      <p className="placeholder">— indisponible —</p>
                    )}
                  </section>
                )
              })}
            {profileOpen && primaryProject && primaryRef && (
              <ActorProfileModal
                project={toWorkingProject(primaryProject, variantOf(primaryRef))}
                actorId={primaryRef.actorId}
                onChange={(updated) =>
                  setMissionProjects((prev) => ({ ...prev, [updated.id]: fromWorkingProject(prev[updated.id] ?? primaryProject, updated, variantOf(primaryRef)) }))
                }
                onClose={() => setProfileOpen(false)}
                onSave={handleProfileSave}
                saving={savingProfile}
                saveError={profileSaveError}
                savedAt={profileSavedAt}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}
