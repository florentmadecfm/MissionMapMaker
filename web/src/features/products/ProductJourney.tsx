import { TargetPrerequisite } from './TargetPrerequisite'
import { useState, type ReactNode } from 'react'
import type { Product, Project } from '../../api/types'
import type { OpenProductItem } from './traceability'
import { ConopsMapOrTable, ConopsTable } from './ConopsMapOrTable'
import { currentMapTable, targetMapTable, type ConopsDocument } from './conops'
import { JOURNEY_STEPS, stepDef, type JourneyStep, type StepStatus } from './journey'
import { versionState } from './productVersions'
import type { WriteOpenMission } from './useLinkedMissions'
import { StepHelp } from '../help/StepHelp'

// Éléments produits par une étape (hypothèses, missions, scénarios…).
export interface JourneyItems {
  count: number
  // Libellé (« 2 scénarios ») et infobulle (la liste : « SCN-001, … »).
  label: string
  title: string
}

// Barre du parcours dessinée comme un graphe git, en lecture linéaire
// (demandes utilisateur : « les nœuds / gates / ronds sont les étapes »,
// puis « enlève les branches, on garde une lecture linéaire ») : un tronc,
// chaque étape est un nœud (rond ; losange pour la gate de revue
// « Éprouver »), les CONOPS figés sont des tags de version sur
// « Rédiger ». État d'un nœud : vide (rien de tenu), entamé (n/m), plein
// ✓ (toutes ses bonnes pratiques tenues), halo = étape affichée. Garde la
// classe .tabs (repères des anciens onglets).
export function JourneyNav({
  current,
  onSelect,
  status,
  items,
  tags,
  alerts,
}: {
  current: JourneyStep
  onSelect: (step: JourneyStep) => void
  status: Record<JourneyStep, StepStatus> | null
  items?: Partial<Record<JourneyStep, JourneyItems>>
  // Tags de version posés sur le nœud « Rédiger » (CONOPS figés).
  tags?: string[]
  // Alerte à signaler par une pastille rouge sur le nœud d'une étape
  // (hypothèse tombée → Cadrer) ; le texte en infobulle.
  alerts?: Partial<Record<JourneyStep, string>>
}) {
  const last = JOURNEY_STEPS.length - 1
  const isComplete = (id: JourneyStep) => {
    const st = status?.[id]
    return Boolean(st && st.total > 0 && st.done === st.total)
  }
  return (
    <nav className="tabs journey-nav journey-graph" aria-label="Parcours CONOPS du produit">
      {JOURNEY_STEPS.map((s, i) => {
        const st = status?.[s.id]
        const complete = Boolean(st && st.total > 0 && st.done === st.total)
        const state = complete ? 'complete' : st && st.done > 0 ? 'started' : 'todo'
        const produced = items?.[s.id]
        const stepTags = s.id === 'rediger' ? (tags ?? []) : []
        return (
          <button
            key={s.id}
            type="button"
            className={`journey-step step-${s.id} state-${state}${current === s.id ? ' active' : ''}${complete ? ' complete' : ''}`}
            aria-current={current === s.id ? 'step' : undefined}
            onClick={() => onSelect(s.id)}
          >
            <span className="journey-rail" aria-hidden="true">
              {/* Le tronc en deux moitiés par étape, chacune dans sa propre
                  cellule : le fond de l'étape affichée ou survolée ne
                  masque jamais la ligne (demande utilisateur : « toute la
                  ligne horizontale doit être visible »). Une moitié est
                  verte quand l'étape qui la précède est tenue. */}
              {i > 0 && <span className={`journey-trunk in${isComplete(JOURNEY_STEPS[i - 1].id) ? ' done' : ''}`} />}
              {i < last && <span className={`journey-trunk out${complete ? ' done' : ''}`} />}
              <span className={`journey-node${s.gate ? ' gate' : ''}`}>
                <span>{complete ? '✓' : s.number}</span>
              </span>
              {alerts?.[s.id] && (
                <span className="journey-alert-dot" role="img" aria-label={alerts[s.id]} title={alerts[s.id]} />
              )}
              {stepTags.length > 0 && (
                <span className="journey-tags">
                  {stepTags.slice(-2).map((t) => (
                    <span key={t} className="journey-tag">
                      {t}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className="journey-label">{s.label}</span>
            <small className="journey-subtitle">{s.subtitle}</small>
            <small className="journey-meta">
              {produced && produced.count > 0 && (
                <span className="journey-count" title={produced.title}>
                  {produced.label}
                </span>
              )}
              {st && st.total > 0 && !complete && (
                <span className="journey-progress" title="Bonnes pratiques tenues pour cette étape">
                  {st.done}/{st.total}
                </span>
              )}
            </small>
          </button>
        )
      })}
    </nav>
  )
}

// « 3 scénarios », infobulle « SCN-001, SCN-002, SCN-003 ».
export function itemsOf(list: string[], singular: string, plural: string): JourneyItems {
  const n = list.length
  return { count: n, label: `${n} ${n > 1 ? plural : singular}`, title: list.slice(0, 8).join(', ') + (n > 8 ? '…' : '') }
}

// La question de l'étape, sur une ligne discrète : le nœud actif du
// parcours dit déjà où l'on est, la question dit ce qu'on y fait.
export function StepIntro({ step }: { step: JourneyStep }) {
  const s = stepDef(step)
  return (
    <div className="journey-intro">
      <p className="journey-question">
        <span className="journey-question-step">Étape {s.number} ·</span> {s.question}
      </p>
      {/* Lot C : ce que l'étape produit et un exemple, repliés. */}
      <StepHelp step={step} />
    </div>
  )
}

export function StepFooter({ step, onSelect }: { step: JourneyStep; onSelect: (step: JourneyStep) => void }) {
  const i = JOURNEY_STEPS.findIndex((s) => s.id === step)
  const prev = JOURNEY_STEPS[i - 1]
  const next = JOURNEY_STEPS[i + 1]
  return (
    <div className="journey-footer">
      {prev ? (
        <button type="button" onClick={() => onSelect(prev.id)}>
          ← {prev.number}. {prev.label}
        </button>
      ) : (
        <span />
      )}
      {next && (
        <button type="button" className="btn-primary" onClick={() => onSelect(next.id)}>
          {next.number}. {next.label} →
        </button>
      )}
    </div>
  )
}

// Espace de travail d'une mission fourni par le shell (ProjectShell) :
// diagramme et édition de la mission, avec son état (variante Actuel/Cible,
// sauvegarde automatique), rendus DANS le parcours — demande utilisateur :
// Édition et Diagramme en sous-menus de « Cartographier » plutôt qu'un
// bouton qui fait quitter le parcours.
export type MissionWorkspaceMode = 'diagram' | 'edition' | 'personas'

export interface MissionWorkspace {
  // Mission actuellement chargée dans l'espace de travail.
  loadedId: string | null
  // Cette mission telle qu'elle est en train d'être modifiée : le parcours
  // la lit d'ici plutôt que d'une copie relue (useLinkedMissions.ts).
  live: Project | null
  // Modifie la mission ouverte et l'enregistre (false si elle n'est pas
  // ouverte) — les écritures du parcours sur cette mission passent par là.
  writeOpen: WriteOpenMission
  // Crée la Cible d'une mission (copie de son Actuel) depuis une étape du
  // parcours — lot B : Scénariser, Éprouver, fiche d'un scénario.
  createTarget: (missionId: string) => Promise<void>
  load: (missionId: string) => void | Promise<void>
  render: (
    mode: MissionWorkspaceMode,
    opts: { onOpenScenario: (scenarioId: string) => void; onOpenProductItem: OpenProductItem },
  ) => ReactNode
}

// Étape 2 — Cartographier (refonte ergonomique, demandes utilisateur) :
// un onglet par mission ; dans chaque mission, des sous-onglets pour la
// VOIR (Carte, en lecture, Actuel ou Cible dans le même espace par un
// bouton) et la MODIFIER (Diagramme, Édition : l'espace de travail de la
// mission, fourni par le shell) sans quitter le parcours. Rattacher ou
// délier des missions se fait dans un panneau repliable.
// Carte et Diagramme fusionnés (demande utilisateur) : « Carte » est le
// diagramme éditable de la mission, avec une vue Tableau ; Édition reste
// le formulaire complet.
export type CartoMode = 'map' | 'edition' | 'personas'

const CARTO_LABEL: Record<CartoMode, string> = { map: 'Carte', edition: 'Édition', personas: 'Personas' }

export function CartographierStep({
  product,
  missions,
  doc,
  missionTabs,
  selectedId,
  onSelect,
  mode,
  onMode,
  workspace,
  admin,
  onCreateMission,
  proposeTarget,
}: {
  product: Product
  // Missions complètes (lecture : carte, tableau, résumé) ; null au chargement.
  missions: Project[] | null
  doc: ConopsDocument | null
  // Missions rattachées (onglets), même avant leur chargement complet.
  missionTabs: { id: string; name: string }[]
  selectedId: string | null
  onSelect: (missionId: string) => void
  mode: CartoMode
  onMode: (mode: CartoMode) => void
  // Diagramme / Édition de la mission sélectionnée (absent : visite guidée).
  workspace?: ReactNode
  // Rattacher / délier des missions (absent pendant la visite guidée).
  admin: MissionsAdmin | null
  // « + Nouvelle mission » : crée une mission (son diagramme) rattachée au
  // produit — absent pendant la visite guidée.
  onCreateMission?: (name: string) => Promise<void>
  // Lot G2 : Cible proposée par l'IA (absent pendant la visite guidée).
  proposeTarget?: (missionId: string) => Promise<void>
}) {
  const mission = missions?.find((m) => m.id === selectedId) ?? null
  // Panneau « Missions du produit » (demande utilisateur : la création et
  // le rattachement au même endroit, au bout des onglets de missions —
  // plus de panneau « Gérer les missions rattachées » relégué à droite).
  // Ouvert d'office tant que le produit n'a aucune mission.
  const [panelOpen, setPanelOpen] = useState(false)
  const showPanel = panelOpen || missionTabs.length === 0
  const modes: CartoMode[] = workspace === undefined ? ['map'] : ['map', 'edition', 'personas']
  return (
    <div className="journey-step-body carto">
      <div className="carto-missions-bar">
        <div className="carto-missions-left">
          {missionTabs.length > 0 && (
            <div className="carto-mission-tabs" role="tablist" aria-label="Missions du produit">
              {missionTabs.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={m.id === selectedId}
                  className={m.id === selectedId ? 'active' : ''}
                  onClick={() => onSelect(m.id)}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
          {missionTabs.length > 0 && (
            <button
              type="button"
              className="carto-missions-toggle"
              aria-expanded={showPanel}
              onClick={() => setPanelOpen((v) => !v)}
            >
              + Ajouter une mission
            </button>
          )}
        </div>
      </div>

      {showPanel && (
        <MissionsPanel
          first={missionTabs.length === 0}
          linked={missionTabs}
          admin={admin}
          onCreateMission={
            onCreateMission
              ? async (name) => {
                  await onCreateMission(name)
                  setPanelOpen(false)
                }
              : undefined
          }
          onLinked={() => setPanelOpen(false)}
          onClose={missionTabs.length > 0 ? () => setPanelOpen(false) : undefined}
        />
      )}

      {missionTabs.length > 0 && selectedId && (
        <section className="carto-mission" data-mission={selectedId}>
          <div className="carto-toolbar">
            <div className="journey-subnav" role="tablist" aria-label="Voir ou modifier la mission">
              {modes.map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'active' : ''} onClick={() => onMode(m)}>
                  {CARTO_LABEL[m]}
                </button>
              ))}
            </div>
          </div>
          {proposeTarget && mission && !mission.target && (
            <TargetPrerequisite
              missions={[mission]}
              why="La Cible décrit la mission avec le produit : ce que chacun fera autrement, ce qui disparaît, ce qui apparaît."
              proposeTarget={proposeTarget}
            />
          )}
          {workspace === undefined ? (
            mission ? (
              <MissionMapView key={mission.id} product={product} mission={mission} doc={doc} />
            ) : (
              <p className="placeholder">Chargement de la mission…</p>
            )
          ) : (
            workspace
          )}
        </section>
      )}
    </div>
  )
}

// Panneau « Ajouter une mission » de Cartographier (demande utilisateur :
// création et rattachement au même endroit, plus ergonomiques) — un
// choix en tête (nouvelle mission ou mission existante), une seule action
// à la fois ; les missions du produit, à délier, en pied de panneau.
export interface MissionsAdmin {
  // Missions d'autres produits ou sans produit, à rattacher.
  linkable: { id: string; name: string; otherProduct?: string }[]
  onLink: (missionId: string) => void | Promise<void>
  linkingId: string | null
  onUnlink: (missionId: string) => void | Promise<void>
  unlinkingId: string | null
  error: string | null
}

function MissionsPanel({
  first,
  linked,
  admin,
  onCreateMission,
  onLinked,
  onClose,
}: {
  first: boolean
  linked: { id: string; name: string }[]
  admin: MissionsAdmin | null
  onCreateMission?: (name: string) => Promise<void>
  onLinked: () => void
  onClose?: () => void
}) {
  const canCreate = onCreateMission !== undefined
  const [choice, setChoice] = useState<'create' | 'link'>(canCreate ? 'create' : 'link')
  const loose = admin?.linkable.filter((m) => !m.otherProduct) ?? []
  const elsewhere = admin?.linkable.filter((m) => m.otherProduct) ?? []
  const row = (m: { id: string; name: string; otherProduct?: string }) => (
    <li key={m.id} data-mission-name={m.name}>
      <span>
        {m.name}
        {m.otherProduct && <small> — produit « {m.otherProduct} »</small>}
      </span>
      <button
        type="button"
        disabled={admin?.linkingId !== null}
        onClick={async () => {
          await admin?.onLink(m.id)
          onLinked()
        }}
      >
        {admin?.linkingId === m.id ? 'Rattachement…' : 'Rattacher'}
      </button>
    </li>
  )
  return (
    <section className="carto-missions-panel" aria-label="Ajouter une mission">
      <header>
        <h4>{first ? 'Ce produit n’a pas encore de mission' : 'Ajouter une mission au produit'}</h4>
        {onClose && (
          <button type="button" onClick={onClose}>
            Fermer
          </button>
        )}
      </header>
      {canCreate && admin && (
        <div className="journey-subnav carto-missions-choice" role="tablist" aria-label="Nouvelle mission ou mission existante">
          <button type="button" role="tab" aria-selected={choice === 'create'} className={choice === 'create' ? 'active' : ''} onClick={() => setChoice('create')}>
            Nouvelle mission
          </button>
          <button type="button" role="tab" aria-selected={choice === 'link'} className={choice === 'link' ? 'active' : ''} onClick={() => setChoice('link')}>
            Mission existante ({admin.linkable.length})
          </button>
        </div>
      )}

      {choice === 'create' && onCreateMission && <NewMissionForm onCreate={onCreateMission} />}

      {choice === 'link' && admin && (
        <div className="carto-link-missions">
          {admin.linkable.length === 0 ? (
            <p className="placeholder">Aucune autre mission : créez-en une nouvelle.</p>
          ) : (
            <>
              {loose.length > 0 && (
                <>
                  <h5>Sans produit</h5>
                  <ul className="item-list carto-linkable-list">{loose.map(row)}</ul>
                </>
              )}
              {elsewhere.length > 0 && (
                <>
                  <h5>Rattachées à un autre produit — elles en seront détachées</h5>
                  <ul className="item-list carto-linkable-list">{elsewhere.map(row)}</ul>
                </>
              )}
            </>
          )}
        </div>
      )}

      {admin && linked.length > 0 && (
        <details className="carto-linked-missions">
          <summary>Missions de ce produit ({linked.length}) — délier</summary>
          <ul className="item-list">
            {linked.map((m) => (
              <li key={m.id}>
                <span>{m.name}</span>
                <div className="item-list-actions">
                  <button type="button" className="danger" onClick={() => void admin.onUnlink(m.id)} disabled={admin.unlinkingId === m.id}>
                    {admin.unlinkingId === m.id ? 'Déliaison…' : 'Délier'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {admin?.error && <p className="error">{admin.error}</p>}
    </section>
  )
}

// Créer une mission du produit : un nom, puis sa carte (diagramme) se
// décrit — en langage naturel, depuis un PDF ou à la main.
function NewMissionForm({ onCreate }: { onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await onCreate(name.trim())
      setName('')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="carto-new-mission-form">
      <div className="add-item-row">
        <input
          aria-label="Nom de la nouvelle mission"
          placeholder="Nom de la mission — ex. Service en salle"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
        />
        <button type="button" className="btn-primary" disabled={!name.trim() || busy} onClick={() => void submit()}>
          {busy ? 'Création…' : 'Créer la mission'}
        </button>
      </div>
      <p className="conops-hint">Une mission = un processus métier que le produit sert. Sa carte se décrit ensuite : l’état actuel, puis la Cible avec le produit.</p>
      {error && <p className="error">{error}</p>}
    </div>
  )
}

// Résumé de la variante affichée d'une mission (Carte de Cartographier).
export function missionMapSummary(product: Product, mission: Project, shown: 'current' | 'target'): string {
  const t = mission.target
  const counts = { version: 0, out: 0, unset: 0 }
  for (const a of t?.activities ?? []) {
    const kind = versionState(a, product.versions).kind
    counts[kind === 'version' ? 'version' : kind === 'out' ? 'out' : 'unset']++
  }
  const irritants = mission.activities.reduce((n, a) => n + a.painPoints.length, 0)
  return shown === 'target' && t
    ? `${t.activities.length} activité(s) — ${counts.version} dans une version du produit, ${counts.out} hors produit, ${counts.unset} à préciser.`
    : `${mission.activities.length} activité(s), ${irritants} irritant(s) relevé(s).${t ? '' : ' Pas encore de Cible : « + Créer la cible ».'}`
}

// Vue Tableau de la Carte : le tableau de la variante affichée, calculé sur
// la mission en cours d'édition (toujours à jour).
export function MissionMapTable({ product, mission, variant }: { product: Product; mission: Project; variant: 'current' | 'target' }) {
  const table = variant === 'target' && mission.target ? targetMapTable(product, mission.name, mission.target) : currentMapTable(mission)
  return table.rows.length > 0 ? (
    <ConopsTable headers={table.headers} rows={table.rows} />
  ) : (
    <p className="conops-missing">Aucune activité pour l'instant.</p>
  )
}

// Carte d'une mission en lecture (visite guidée, sans espace de travail) :
// Actuel ou Cible dans le même espace (bouton), avec le résumé de la
// variante affichée, en diagramme ou en tableau (choix mémorisé, voir
// ConopsMapOrTable).
function MissionMapView({ product, mission, doc }: { product: Product; mission: Project; doc: ConopsDocument | null }) {
  const t = mission.target
  const [variant, setVariant] = useState<'current' | 'target'>(t ? 'target' : 'current')
  const shown = variant === 'target' && t ? 'target' : 'current'
  const block = (doc?.sections ?? [])
    .flatMap((s) => s.blocks)
    .find((b) => b.kind === 'mapOrTable' && b.missionId === mission.id && b.variant === shown)
  return (
    <div className="carto-map">
      <div className="carto-map-head">
        <div className="variant-switch" role="radiogroup" aria-label="Variante affichée">
          <button type="button" role="radio" aria-checked={shown === 'current'} className={shown === 'current' ? 'active' : ''} onClick={() => setVariant('current')}>
            État actuel
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={shown === 'target'}
            className={shown === 'target' ? 'active' : ''}
            disabled={!t}
            title={t ? undefined : 'Pas encore de Cible'}
            onClick={() => setVariant('target')}
          >
            Avec le produit (Cible)
          </button>
        </div>
        <p className="journey-mission-summary">{missionMapSummary(product, mission, shown)}</p>
      </div>
      {block && block.kind === 'mapOrTable' ? (
        <ConopsMapOrTable
          caption={block.caption}
          mission={mission}
          variant={shown}
          product={product}
          table={<ConopsTable headers={block.headers} rows={block.rows} />}
        />
      ) : (
        <p className="placeholder">Carte indisponible.</p>
      )}
    </div>
  )
}
