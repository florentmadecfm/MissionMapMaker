import type { ReactNode } from 'react'
import type { Product, Project } from '../../api/types'
import { ConopsMapOrTable, ConopsTable } from './ConopsMapOrTable'
import { retainedScenarios, type ConopsDocument } from './conops'
import { JOURNEY_STEPS, stepDef, type JourneyStep, type StepStatus } from './journey'
import { versionState } from './productVersions'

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
}: {
  current: JourneyStep
  onSelect: (step: JourneyStep) => void
  status: Record<JourneyStep, StepStatus> | null
  items?: Partial<Record<JourneyStep, JourneyItems>>
  // Tags de version posés sur le nœud « Rédiger » (CONOPS figés).
  tags?: string[]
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

export function StepIntro({ step }: { step: JourneyStep }) {
  const s = stepDef(step)
  return (
    <p className="journey-question">
      <strong>
        Étape {s.number} — {s.label}.
      </strong>{' '}
      {s.question}
    </p>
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

// Étape 2 — Cartographier : pour chaque mission liée, sa place du produit
// (activités situées dans une version, hors produit, à préciser), ses
// cartes Actuel et Cible (tableau ou diagramme) et le lien pour l'éditer.
// Les cartes s'éditent dans la mission elle-même : ici, on les relit.
export function CartographierStep({
  product,
  missions,
  doc,
  onOpenMission,
  linking,
}: {
  product: Product
  missions: Project[] | null
  doc: ConopsDocument | null
  onOpenMission?: (missionId: string, target: boolean) => void
  // Section « Missions rattachées » (lier/délier), rendue en tête.
  linking: ReactNode
}) {
  const mapBlocks = (doc?.sections ?? []).flatMap((s) => s.blocks).filter((b) => b.kind === 'mapOrTable')
  return (
    <div className="journey-step-body">
      {linking}
      {missions === null && <p className="placeholder">Chargement des missions…</p>}
      {missions?.map((m) => {
        const t = m.target
        const counts = { version: 0, out: 0, unset: 0 }
        for (const a of t?.activities ?? []) {
          const kind = versionState(a, product.versions).kind
          counts[kind === 'version' ? 'version' : kind === 'out' ? 'out' : 'unset']++
        }
        const irritants = m.activities.reduce((n, a) => n + a.painPoints.length, 0)
        const blocks = mapBlocks.filter((b) => b.kind === 'mapOrTable' && b.missionId === m.id)
        return (
          <section key={m.id} className="journey-mission" data-mission={m.id}>
            <header className="journey-mission-head">
              <h3>Mission « {m.name} »</h3>
              {onOpenMission && (
                <button type="button" onClick={() => onOpenMission(m.id, Boolean(t))}>
                  Modifier la carte
                </button>
              )}
            </header>
            <p className="journey-mission-summary">
              {t
                ? `Cible : ${t.activities.length} activité(s) — ${counts.version} située(s) dans une version du produit, ${counts.out} hors produit, ${counts.unset} à préciser.`
                : 'Pas encore de Cible : créez-la depuis le diagramme de la mission.'}{' '}
              {`${irritants} irritant(s) relevé(s) sur l’état actuel.`}
            </p>
            {blocks.map((b, i) =>
              b.kind === 'mapOrTable' ? (
                <div key={i}>
                  <h4>{b.variant === 'current' ? 'État actuel' : 'Avec le produit (Cible)'}</h4>
                  <ConopsMapOrTable
                    caption={b.caption}
                    mission={m}
                    variant={b.variant}
                    product={product}
                    table={<ConopsTable headers={b.headers} rows={b.rows} />}
                  />
                </div>
              ) : null,
            )}
          </section>
        )
      })}
    </div>
  )
}

// Étape 4 — Éprouver : relire chaque scénario sur la carte de sa mission
// avant d'écrire le document.
export function EprouverStep({
  product,
  missions,
  onShowScenarioOnMap,
}: {
  product: Product
  missions: Project[] | null
  onShowScenarioOnMap?: (missionId: string, scenarioId: string) => void
}) {
  const scenarios = retainedScenarios(product.conops)
  return (
    <div className="journey-step-body">
      <section className="actor-mission-section">
        <h3>Relire les scénarios sur la carte</h3>
        {scenarios.length === 0 ? (
          <p className="placeholder">Aucun scénario : créez-en à l’étape 3 (Scénariser).</p>
        ) : (
          <ul className="item-list">
            {scenarios.map((sc) => {
              const mission = missions?.find((m) => m.id === sc.missionId)
              return (
                <li key={sc.id}>
                  <span>
                    <strong>{sc.code}</strong> {sc.title?.trim() || '(sans titre)'}
                    {mission ? ` — mission « ${mission.name} »` : ''}
                  </span>
                  {onShowScenarioOnMap && mission?.target && (
                    <div className="item-list-actions">
                      <button type="button" onClick={() => onShowScenarioOnMap(mission.id, sc.id)}>
                        Voir sur la carte
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
