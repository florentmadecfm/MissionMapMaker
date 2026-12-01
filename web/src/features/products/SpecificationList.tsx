import { useState } from 'react'
import type { GherkinUserStory, Specification, SpecificationType, TestScenario } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { ListFilterInput } from '../../components/ListFilterInput'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { TraceChip } from './TraceChip'
import type { SpecVVItemKind } from './traceability'

// Voir la même constante dans ProjectEditor.tsx : n'affiche le champ de
// recherche qu'au-delà de ce nombre de spécifications.
const FILTER_THRESHOLD = 8

export const SPEC_TYPES: { value: SpecificationType; label: string }[] = [
  { value: 'StakeholderNeed', label: 'Besoin partie prenante (SSS)' },
  { value: 'SystemRequirement', label: 'Exigence système' },
  { value: 'SubsystemRequirement', label: 'Exigence sous-système' },
  { value: 'VerificationCriterion', label: 'Critère de vérification' },
]

// Libellé d'une activité tracée : "Activité — Persona (Mission)".
export const activityLabel = (row: ActivityRow) =>
  `${row.activity.name}${row.actorName ? ` — ${row.actorName}` : ''} (${row.missionName})`

// Activités (Cible) qui tracent chaque spécification.
export function rowsBySpecOf(activityRows: ActivityRow[]): Map<string, ActivityRow[]> {
  const bySpec = new Map<string, ActivityRow[]>()
  for (const row of activityRows) {
    for (const specId of row.activity.traceLinks) {
      bySpec.set(specId, [...(bySpec.get(specId) ?? []), row])
    }
  }
  return bySpec
}

interface Props {
  // Spécifications affichées (toutes celles du produit, ou celles d'une
  // seule mission dans l'onglet de mission).
  specifications: Specification[]
  // Toutes les spécifications du produit : choix du parent.
  allSpecifications: Specification[]
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  rowsBySpec: Map<string, ActivityRow[]>
  // Spécifications à signaler comme non reliées à une activité.
  orphanedSpecIds?: Set<string>
  onUpdate: (id: string, patch: Partial<Specification>) => void
  onRemove: (id: string) => void
  onAdd: () => void
  onNavigate: (tab: SpecVVItemKind, id: string) => void
  onOpenMission?: (missionId: string) => void
  emptyMessage?: string
  // Activités (Cible) qu'on peut relier à une spécification depuis sa
  // carte — remplace l'ancienne matrice de traçabilité (retirée à la
  // demande de l'utilisateur) : relier/délier se fait là où on lit
  // l'exigence. Absent : liaison non modifiable ici.
  linkableRows?: ActivityRow[]
  onToggleLink?: (row: ActivityRow, specId: string) => void
}

const rowKey = (row: ActivityRow) => `${row.missionId}:${row.activity.id}`

// Cartes des spécifications (code, type, parent, statut, texte,
// justification) avec leurs liens croisés : activités Cible qui les
// tracent, User Stories et tests qui en découlent. Partagée par l'onglet
// "Spécification et VV" du produit et l'onglet de mission du même nom.
export function SpecificationList({
  specifications,
  allSpecifications,
  userStories,
  testScenarios,
  rowsBySpec,
  orphanedSpecIds,
  onUpdate,
  onRemove,
  onAdd,
  onNavigate,
  onOpenMission,
  emptyMessage = "Aucune spécification pour l'instant.",
  linkableRows,
  onToggleLink,
}: Props) {
  const [filter, setFilter] = useState('')
  const specTypeLabel = (type: SpecificationType) => SPEC_TYPES.find((t) => t.value === type)?.label ?? type
  const q = filter.trim().toLowerCase()
  const filtered = q
    ? specifications.filter((s) => [s.code, s.text, specTypeLabel(s.type), s.status].some((f) => f.toLowerCase().includes(q)))
    : specifications
  const suggestions = [...new Set(specifications.flatMap((s) => [s.code.trim(), specTypeLabel(s.type)]).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  )

  // Couverture d'un coup d'œil (ce qu'affichait l'en-tête de l'ancienne
  // matrice) : combien de spécifications ont une activité, une User Story,
  // un test.
  const withActivity = specifications.filter((s) => (rowsBySpec.get(s.id) ?? []).length > 0).length
  const withStory = specifications.filter((s) => userStories.some((us) => us.specificationId === s.id)).length
  const withTest = specifications.filter((s) => testScenarios.some((t) => t.specificationId === s.id)).length

  return (
    <>
      {specifications.length > 0 && (
        <p className="trace-coverage">
          {specifications.length} spécification{specifications.length > 1 ? 's' : ''} — {withActivity} reliée
          {withActivity > 1 ? 's' : ''} à une activité, {withStory} avec User Story, {withTest} testée{withTest > 1 ? 's' : ''}
        </p>
      )}
      {specifications.length > FILTER_THRESHOLD && (
        <ListFilterInput value={filter} onChange={setFilter} placeholder="Rechercher une spécification…" suggestions={suggestions} />
      )}
      <ul className="spec-list">
        {filtered.length === 0 && q && <li className="empty">Aucune spécification ne correspond à « {filter} ».</li>}
        {filtered.map((spec) => {
          const specStories = userStories.filter((us) => us.specificationId === spec.id)
          const specTests = testScenarios.filter((t) => t.specificationId === spec.id)
          const tracedBy = rowsBySpec.get(spec.id) ?? []
          return (
            <li key={spec.id} className="spec-card" data-trace-id={spec.id}>
              <div className="spec-card-meta">
                <input className="spec-code" value={spec.code} onChange={(e) => onUpdate(spec.id, { code: e.target.value })} />
                <select value={spec.type} onChange={(e) => onUpdate(spec.id, { type: e.target.value as SpecificationType })}>
                  {SPEC_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <select value={spec.parentId ?? ''} onChange={(e) => onUpdate(spec.id, { parentId: e.target.value || undefined })}>
                  <option value="">— sans parent —</option>
                  {allSpecifications
                    .filter((s) => s.id !== spec.id)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code}
                      </option>
                    ))}
                </select>
                <select
                  className="status-select"
                  data-status={spec.status}
                  value={spec.status}
                  onChange={(e) => onUpdate(spec.id, { status: e.target.value as Specification['status'] })}
                >
                  <option value="draft">brouillon</option>
                  <option value="approved">approuvée</option>
                  <option value="deprecated">obsolète</option>
                </select>
                <button type="button" className="danger" onClick={() => onRemove(spec.id)}>
                  supprimer
                </button>
              </div>
              <AutoGrowTextarea
                className="spec-text"
                placeholder="Texte de l'exigence"
                value={spec.text}
                onChange={(e) => onUpdate(spec.id, { text: e.target.value })}
              />
              {spec.rationale && (
                <AutoGrowTextarea
                  className="spec-rationale"
                  placeholder="Justification"
                  value={spec.rationale}
                  onChange={(e) => onUpdate(spec.id, { rationale: e.target.value })}
                />
              )}
              {orphanedSpecIds?.has(spec.id) && (
                <p className="spec-orphan-warning">
                  Non reliée à une activité (Cible) d'une mission actuellement rattachée — vérifiez si elle reste
                  pertinente (une mission qui la justifiait a peut-être été déliée).
                </p>
              )}
              {/* Liens croisés : d'où vient cette SSS (activités Cible) et
                  ce qui en découle (User Stories, tests) — chaque puce
                  ouvre l'élément dans son sous-onglet ou sa mission. */}
              <div className="trace-links">
                {(tracedBy.length > 0 || (onToggleLink && linkableRows && linkableRows.length > 0)) && (
                  <span className="trace-links-group">
                    <span className="trace-links-label">Activités</span>
                    {tracedBy.length === 0 && <span className="trace-links-empty">aucune</span>}
                    {tracedBy.map((row) => (
                      <span key={rowKey(row)} className="activity-link-group">
                        {onOpenMission ? (
                          <button
                            type="button"
                            className="activity-link"
                            title="Ouvrir la mission sur sa variante Cible"
                            onClick={() => onOpenMission(row.missionId)}
                          >
                            {activityLabel(row)}
                          </button>
                        ) : (
                          <span className="activity-link">{activityLabel(row)}</span>
                        )}
                        {onToggleLink && (
                          <button
                            type="button"
                            className="activity-unlink"
                            aria-label={`Délier ${row.activity.name}`}
                            title="Délier cette activité de la spécification"
                            onClick={() => onToggleLink(row, spec.id)}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                    {onToggleLink &&
                      linkableRows &&
                      (() => {
                        const linked = new Set(tracedBy.map(rowKey))
                        const candidates = linkableRows.filter((row) => !linked.has(rowKey(row)))
                        if (candidates.length === 0) return null
                        return (
                          <select
                            className="activity-link-select"
                            aria-label="Relier une activité"
                            value=""
                            onChange={(e) => {
                              const row = candidates.find((r) => rowKey(r) === e.target.value)
                              if (row) onToggleLink(row, spec.id)
                            }}
                          >
                            <option value="">+ Relier une activité…</option>
                            {candidates.map((row) => (
                              <option key={rowKey(row)} value={rowKey(row)}>
                                {activityLabel(row)}
                              </option>
                            ))}
                          </select>
                        )
                      })()}
                  </span>
                )}
                <span className="trace-links-group">
                  <span className="trace-links-label">User Stories</span>
                  {specStories.length === 0 ? (
                    <span className="trace-links-empty">aucune</span>
                  ) : (
                    specStories.map((us) => (
                      <TraceChip
                        key={us.id}
                        kind="story"
                        code={us.code}
                        title={us.title}
                        actionLabel="Voir la User Story"
                        onOpen={() => onNavigate('stories', us.id)}
                      />
                    ))
                  )}
                </span>
                <span className="trace-links-group">
                  <span className="trace-links-label">Tests</span>
                  {specTests.length === 0 ? (
                    <span className="trace-links-empty">aucun</span>
                  ) : (
                    specTests.map((t) => (
                      <TraceChip
                        key={t.id}
                        kind="test"
                        code={t.code}
                        title={t.title}
                        actionLabel="Voir le test"
                        onOpen={() => onNavigate('tests', t.id)}
                      />
                    ))
                  )}
                </span>
              </div>
            </li>
          )
        })}
        {specifications.length === 0 && <li className="empty">{emptyMessage}</li>}
      </ul>
      <button type="button" onClick={onAdd}>
        + Ajouter une spécification
      </button>
    </>
  )
}
