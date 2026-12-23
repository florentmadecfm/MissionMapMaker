import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ConopsDecisionPoint, ConopsDecisionShare, ConopsNeed, ConopsScenario, ConopsScenarioKind, ConopsScenarioStep, Product, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { ReadOnlyProcessDiagram } from '../process-diagram/ReadOnlyProcessDiagram'
import { toWorkingProject } from '../project-shell/activeVariant'
import {
  conopsScenarioContext,
  DECISION_LABEL,
  effectiveDecision,
  discardedScenarios,
  emptyScenario,
  isRetained,
  KINDS,
  newNeedId,
  newStepId,
  SCENARIO_KIND_HINT,
  SCENARIO_KIND_LABEL,
  scenarioCoverage,
  statedHypotheses,
  scenarioFromPath,
  scenariosFromDrafts,
  stepActionText,
  stepActorName,
  suggestedSpecIds,
} from './conops'

interface Props {
  product: Product
  missions: Project[]
  onChange: (product: Product) => void
  readOnly: boolean
  // Scénario à mettre en évidence (venu du diagramme). onShowOnMap :
  // ouvrir le scénario sur le diagramme Cible (onglet Édition d'une
  // mission) ; sans lui (parcours du produit), la carte s'affiche sur
  // place, sous le scénario — on reste dans l'étape.
  focusScenarioId?: string
  onShowOnMap?: (missionId: string, scenarioId: string) => void
  // Onglet Édition d'une mission : seuls ses scénarios sont montrés, et
  // les nouveaux lui sont rattachés (la mission ne se choisit pas).
  missionId?: string
}

const DECISIONS = Object.keys(DECISION_LABEL) as ConopsDecisionShare[]

const byOrder = <T extends { order: number }>(list: T[]) => [...list].sort((a, b) => a.order - b.order)

// Scénarios opérationnels du CONOPS (§6) : grille de couverture mission ×
// famille (avec création et proposition IA par case), création depuis le
// chemin de la mission, fiche de scénario (pourquoi, déclencheur, étapes,
// point de décision, résultat, critère de succès, besoins révélés), liens
// vers les SSS et donc les tests, lecture pas à pas sur la carte, options
// écartées gardées avec leur raison.
export function ConopsScenarios({ product, missions, onChange, readOnly, focusScenarioId, onShowOnMap, missionId }: Props) {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [mapId, setMapId] = useState<string | null>(null)
  // Génération en cours : 'all' (toutes missions) ou la case de la grille.
  const [generating, setGenerating] = useState<string | null>(null)
  const [genError, setGenError] = useState<string | null>(null)
  const [genInfo, setGenInfo] = useState<string | null>(null)
  // La génération dure plusieurs secondes : le résultat s'applique au
  // produit LE PLUS RÉCENT (saisies faites entre-temps conservées), et
  // seulement si l'onglet est encore affiché sur le même produit.
  const latest = useRef(product)
  const mounted = useRef(true)
  useEffect(() => {
    latest.current = product
  }, [product])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // Venu du diagramme (« Ouvrir dans le CONOPS ») : le scénario est amené
  // à l'écran et brièvement mis en évidence.
  const [highlightId, setHighlightId] = useState<string | undefined>(focusScenarioId)
  useEffect(() => {
    if (!focusScenarioId) return
    setHighlightId(focusScenarioId)
    document.querySelector(`[data-scenario-id="${focusScenarioId}"]`)?.scrollIntoView({ block: 'center' })
    const timer = window.setTimeout(() => setHighlightId(undefined), 2500)
    return () => window.clearTimeout(timer)
  }, [focusScenarioId])

  const scenarios = product.conops.scenarios
  const inScope = missionId ? scenarios.filter((sc) => sc.missionId === missionId) : scenarios
  const shown = inScope.filter(isRetained)
  const discarded = discardedScenarios({ scenarios: inScope })
  const coverage = scenarioCoverage(product, missionId ? missions.filter((m) => m.id === missionId) : missions)
  const hypothesesOf = (sc: ConopsScenario) => statedHypotheses(product.conops).filter((h) => h.scenarioId === sc.id)
  const withTarget = missions.filter((m) => m.target && (!missionId || m.id === missionId))
  const missionOf = (sc: ConopsScenario) => missions.find((m) => m.id === sc.missionId)

  const setScenarios = (next: ConopsScenario[], base: Product = product) => onChange({ ...base, conops: { ...base.conops, scenarios: next } })
  const updateScenario = (id: string, patch: Partial<ConopsScenario>) => setScenarios(scenarios.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const updateStep = (sc: ConopsScenario, stepId: string, patch: Partial<ConopsScenarioStep>) =>
    updateScenario(sc.id, { steps: sc.steps.map((st) => (st.id === stepId ? { ...st, ...patch } : st)) })
  const moveStep = (sc: ConopsScenario, index: number, delta: number) => {
    const steps = [...sc.steps]
    const [step] = steps.splice(index, 1)
    steps.splice(index + delta, 0, step)
    updateScenario(sc.id, { steps })
  }

  function addFromPath(mission: Project) {
    const sc = scenarioFromPath(mission, scenarios)
    setScenarios([...scenarios, { ...sc, specificationIds: suggestedSpecIds(sc, mission, product) }])
  }

  const focusOn = (id: string) => {
    setHighlightId(id)
    window.setTimeout(() => document.querySelector(`[data-scenario-id="${id}"]`)?.scrollIntoView({ block: 'center' }), 0)
  }

  function addEmpty(mission: string | undefined, kind?: ConopsScenarioKind) {
    const sc = emptyScenario(scenarios, mission, kind)
    setScenarios([...scenarios, sc])
    focusOn(sc.id)
  }

  // focus : une case de la grille (mission × famille) — l'IA ne propose
  // alors que pour elle (1 à 3 scénarios).
  async function generate(focus?: { missionId: string; kind: ConopsScenarioKind }) {
    setGenerating(focus ? `${focus.missionId}:${focus.kind}` : 'all')
    setGenError(null)
    setGenInfo(null)
    const productId = product.id
    try {
      const drafts = await api.generateConopsScenarios(conopsScenarioContext(product, missions, focus))
      const base = latest.current
      if (!mounted.current || base.id !== productId) return
      const created = scenariosFromDrafts(drafts, missions, base.conops.scenarios).map((sc) => ({
        ...sc,
        specificationIds: suggestedSpecIds(sc, missionOf(sc), base),
      }))
      setScenarios([...base.conops.scenarios, ...created], base)
      setGenInfo(
        `${created.length} scénario(s) proposé(s)${
          focus ? ` (${SCENARIO_KIND_LABEL[focus.kind]}, mission « ${missions.find((m) => m.id === focus.missionId)?.name ?? '?'} »)` : ''
        } : à relire et corriger avec l’exploitant.`,
      )
    } catch (e) {
      if (mounted.current) setGenError(String(e))
    } finally {
      if (mounted.current) setGenerating(null)
    }
  }

  return (
    <div className="conops-scenarios">
      {!readOnly && (
        <div className="conops-scenarios-toolbar">
          {withTarget.map((m) => (
            <button key={m.id} type="button" onClick={() => addFromPath(m)}>
              + Nominal depuis « {m.name} »
            </button>
          ))}
          <button type="button" onClick={() => addEmpty(withTarget[0]?.id)}>
            + Scénario vide
          </button>
          <button type="button" className="primary" disabled={generating !== null || withTarget.length === 0} onClick={() => void generate()}>
            {generating === 'all' ? 'Proposition en cours…' : 'Proposer des scénarios (IA)'}
          </button>
        </div>
      )}
      {genError && <p className="error">{genError}</p>}
      {genInfo && <p className="conops-hint">{genInfo}</p>}

      {coverage.length > 0 && (
        <div className="conops-coverage-wrap">
          <table className="conops-coverage" aria-label="Couverture des scénarios">
            <caption>
              Couverture : chaque mission devrait avoir son nominal et au moins une exception ou une panne ; charge et maintenance selon le contexte.
            </caption>
            <thead>
              <tr>
                <th>Mission</th>
                {KINDS.map((k) => (
                  <th key={k} title={SCENARIO_KIND_HINT[k]}>
                    {SCENARIO_KIND_LABEL[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {coverage.map(({ mission, cells }) => (
                <tr key={mission.id}>
                  <th scope="row">{mission.name}</th>
                  {KINDS.map((k) => {
                    const cellKey = `${mission.id}:${k}`
                    const label = `${SCENARIO_KIND_LABEL[k]} — ${mission.name}`
                    return (
                      <td key={k} className={cells[k].length > 0 ? 'covered' : 'empty'} data-cell={cellKey}>
                        {cells[k].map((sc) => (
                          <button key={sc.id} type="button" className="conops-chip" title={sc.title} onClick={() => focusOn(sc.id)}>
                            {sc.code}
                          </button>
                        ))}
                        {!readOnly && (
                          <span className="coverage-actions">
                            <button type="button" aria-label={`Ajouter un scénario ${label}`} title="Scénario vide de cette famille" onClick={() => addEmpty(mission.id, k)}>
                              +
                            </button>
                            <button
                              type="button"
                              aria-label={`Proposer par l’IA ${label}`}
                              title="Proposer 1 à 3 scénarios pour cette case (IA)"
                              disabled={generating !== null}
                              onClick={() => void generate({ missionId: mission.id, kind: k })}
                            >
                              {generating === cellKey ? '…' : 'IA'}
                            </button>
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {missionId && shown.length === 0 && <p className="placeholder">Aucun scénario opérationnel pour cette mission.</p>}
      {shown.map((sc) => {
        const mission = missionOf(sc)
        const target = mission?.target
        const activities = target ? byOrder(target.phases).flatMap((p) => byOrder(target.activities.filter((a) => a.phaseId === p.id)).map((a) => ({ a, phase: p.name }))) : []
        const linked = product.specifications.filter((sp) => sc.specificationIds.includes(sp.id))
        const linkedIds = new Set(linked.map((sp) => sp.id))
        const tests = product.testScenarios.filter((t) => linkedIds.has(t.specificationId))
        const suggestions = suggestedSpecIds(sc, mission, product).filter((id) => !linkedIds.has(id))
        const actorNames = (target?.actors ?? []).map((a) => a.name)
        return (
          <article
            key={sc.id}
            className={`conops-scenario${highlightId === sc.id ? ' conops-scenario-focus' : ''}`}
            data-scenario={sc.code}
            data-scenario-id={sc.id}
          >
            <header className="conops-scenario-head">
              <strong>{sc.code}</strong>
              <input
                aria-label="Titre du scénario"
                placeholder="Titre, du point de vue des utilisateurs"
                value={sc.title ?? ''}
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { title: e.target.value })}
              />
              <select
                aria-label="Famille du scénario"
                title={SCENARIO_KIND_HINT[sc.kind ?? 'nominal']}
                value={sc.kind ?? 'nominal'}
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { kind: e.target.value as ConopsScenarioKind })}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {SCENARIO_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              {!missionId && (
                <select aria-label="Mission du scénario" value={sc.missionId ?? ''} disabled={readOnly} onChange={(e) => updateScenario(sc.id, { missionId: e.target.value || undefined })}>
                  <option value="">(mission ?)</option>
                  {missions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" onClick={() => setPlayingId(playingId === sc.id ? null : sc.id)} disabled={sc.steps.length === 0}>
                {playingId === sc.id ? 'Arrêter la lecture' : '▶ Lire pas à pas'}
              </button>
              <button
                type="button"
                disabled={!mission?.target}
                aria-expanded={onShowOnMap ? undefined : mapId === sc.id}
                title={
                  !mission?.target
                    ? 'La mission du scénario n’a pas de Cible'
                    : onShowOnMap
                      ? 'Ouvrir le diagramme Cible de la mission avec ce scénario affiché'
                      : 'Afficher le parcours du scénario sur la carte Cible, ici même'
                }
                onClick={() => {
                  if (!mission) return
                  if (onShowOnMap) onShowOnMap(mission.id, sc.id)
                  else setMapId(mapId === sc.id ? null : sc.id)
                }}
              >
                {!onShowOnMap && mapId === sc.id ? 'Masquer la carte' : 'Voir sur la carte'}
              </button>
              {!readOnly && (
                <button
                  type="button"
                  title="Garder ce scénario comme option écartée, avec sa raison (sort du récit, des cartes et des tests)"
                  onClick={() => updateScenario(sc.id, { status: 'discarded' })}
                >
                  Écarter
                </button>
              )}
              {!readOnly && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    if (window.confirm(`Supprimer le scénario ${sc.code} ?`)) setScenarios(scenarios.filter((x) => x.id !== sc.id))
                  }}
                >
                  supprimer
                </button>
              )}
            </header>
            {hypothesesOf(sc).length > 0 && (
              <p className="conops-hint">
                Scénario de rechange de {hypothesesOf(sc).map((h) => `${h.code} (${h.text?.trim()})`).join(', ')} — étape 1, Cadrer.
              </p>
            )}

            <label className="conops-field">
              <span>Pourquoi ce scénario</span>
              <AutoGrowTextarea
                value={sc.rationale ?? ''}
                placeholder="Fréquent, critique, risqué, hypothèse mise à l’épreuve…"
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { rationale: e.target.value })}
              />
            </label>

            {playingId === sc.id && <ScenarioPlayer scenario={sc} mission={mission} onClose={() => setPlayingId(null)} />}
            {!onShowOnMap && mapId === sc.id && mission && <ScenarioMapFigure scenario={sc} mission={mission} product={product} />}

            <label className="conops-field">
              <span>Déclencheur et contexte</span>
              <AutoGrowTextarea
                value={sc.trigger ?? ''}
                placeholder="Ce qui déclenche le scénario : qui, où, quand."
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { trigger: e.target.value })}
              />
            </label>

            <ol className="conops-steps" aria-label={`Étapes de ${sc.code}`}>
              {sc.steps.map((st, i) => (
                <li key={st.id} className="conops-step">
                  <span className="conops-step-n">{i + 1}.</span>
                  <select
                    aria-label="Activité de l'étape"
                    value={st.activityId ?? ''}
                    disabled={readOnly}
                    // L'acteur et le libellé de l'activité ne sont pas
                    // recopiés : ils restent lus dans la mission (voir
                    // stepActorName/stepActionText), à jour si elle change.
                    onChange={(e) => updateStep(sc, st.id, { activityId: target?.activities.some((x) => x.id === e.target.value) ? e.target.value : undefined })}
                  >
                    <option value="">(hors carte)</option>
                    {activities.map(({ a, phase }) => (
                      <option key={a.id} value={a.id}>
                        {phase} › {a.name}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Acteur de l'étape"
                    placeholder={stepActorName({ ...st, actor: undefined }, mission) || 'Acteur'}
                    title="Vide : l'acteur de l'activité, tel qu'il est dans la mission"
                    list={`actors-${sc.id}`}
                    value={st.actor ?? ''}
                    disabled={readOnly}
                    onChange={(e) => updateStep(sc, st.id, { actor: e.target.value })}
                  />
                  <input
                    aria-label="Action de l'étape"
                    placeholder={stepActionText({ ...st, action: undefined }, mission) || "Ce que l'acteur fait ou décide"}
                    title="Vide : le nom de l'activité, tel qu'il est dans la mission"
                    value={st.action ?? ''}
                    disabled={readOnly}
                    onChange={(e) => updateStep(sc, st.id, { action: e.target.value })}
                  />
                  <select
                    aria-label="Qui décide"
                    value={st.decision ?? ''}
                    disabled={readOnly}
                    onChange={(e) => updateStep(sc, st.id, { decision: (e.target.value || undefined) as ConopsDecisionShare | undefined })}
                  >
                    <option value="">Selon l’acteur ({DECISION_LABEL[effectiveDecision({ ...st, decision: undefined }, mission)]})</option>
                    {DECISIONS.map((d) => (
                      <option key={d} value={d}>
                        {DECISION_LABEL[d]}
                      </option>
                    ))}
                  </select>
                  {!readOnly && (
                    <span className="conops-step-actions">
                      <button type="button" aria-label="Monter l'étape" disabled={i === 0} onClick={() => moveStep(sc, i, -1)}>
                        ↑
                      </button>
                      <button type="button" aria-label="Descendre l'étape" disabled={i === sc.steps.length - 1} onClick={() => moveStep(sc, i, 1)}>
                        ↓
                      </button>
                      <button type="button" aria-label="Retirer l'étape" onClick={() => updateScenario(sc.id, { steps: sc.steps.filter((x) => x.id !== st.id) })}>
                        ✕
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ol>
            <datalist id={`actors-${sc.id}`}>
              {actorNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {!readOnly && (
              <button type="button" onClick={() => updateScenario(sc.id, { steps: [...sc.steps, { id: newStepId() }] })}>
                + Étape
              </button>
            )}

            <DecisionPointFields
              value={sc.decisionPoint}
              readOnly={readOnly}
              listId={`actors-${sc.id}`}
              onChange={(decisionPoint) => updateScenario(sc.id, { decisionPoint })}
            />

            <label className="conops-field">
              <span>Résultat attendu</span>
              <AutoGrowTextarea
                value={sc.outcome ?? ''}
                placeholder="Ce que l'exploitant constate à la fin."
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { outcome: e.target.value })}
              />
            </label>
            <label className="conops-field">
              <span>Critère de succès</span>
              <AutoGrowTextarea
                value={sc.successCriterion ?? ''}
                placeholder="Observable et vérifiable. Ex. commande transmise en cuisine en moins de 2 minutes."
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { successCriterion: e.target.value })}
              />
            </label>

            <NeedsField
              needs={sc.needs ?? []}
              specCode={(id) => product.specifications.find((sp) => sp.id === id)?.code}
              readOnly={readOnly}
              onChange={(needs) => updateScenario(sc.id, { needs })}
            />

            <div className="conops-links">
              <span>Exigences :</span>
              {linked.length === 0 && <span className="conops-hint">aucune</span>}
              {linked.map((sp) => (
                <span key={sp.id} className="conops-chip" title={sp.text}>
                  {sp.code}
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={`Délier ${sp.code}`}
                      onClick={() => updateScenario(sc.id, { specificationIds: sc.specificationIds.filter((id) => id !== sp.id) })}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {!readOnly && product.specifications.length > linked.length && (
                <select
                  aria-label="Lier une SSS"
                  value=""
                  onChange={(e) => e.target.value && updateScenario(sc.id, { specificationIds: [...sc.specificationIds, e.target.value] })}
                >
                  <option value="">+ Lier une SSS</option>
                  {product.specifications
                    .filter((sp) => !linkedIds.has(sp.id))
                    .map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.code} — {sp.text.slice(0, 80)}
                      </option>
                    ))}
                </select>
              )}
              {!readOnly && suggestions.length > 0 && (
                <button type="button" onClick={() => updateScenario(sc.id, { specificationIds: [...sc.specificationIds, ...suggestions] })}>
                  Lier les SSS des étapes ({suggestions.length})
                </button>
              )}
              <span className="conops-tests">Tests : {tests.map((t) => t.code).join(', ') || 'aucun'}</span>
            </div>
          </article>
        )
      })}

      {discarded.length > 0 && (
        <section className="conops-discarded" aria-label="Options écartées">
          <h4>Options écartées</h4>
          <p className="conops-hint">Gardées avec leur raison, pour ne pas les rouvrir sans savoir pourquoi elles ont été écartées.</p>
          {discarded.map((sc) => (
            <div key={sc.id} className="conops-discarded-item" data-scenario={sc.code} data-scenario-id={sc.id}>
              <span>
                <strong>{sc.code}</strong> {sc.title?.trim() || '(sans titre)'} <small>({SCENARIO_KIND_LABEL[sc.kind ?? 'nominal']})</small>
              </span>
              <input
                aria-label={`Raison de l’écart de ${sc.code}`}
                placeholder="Pourquoi cette option est écartée"
                value={sc.discardReason ?? ''}
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { discardReason: e.target.value })}
              />
              {!readOnly && (
                <button type="button" onClick={() => updateScenario(sc.id, { status: undefined })}>
                  Réintégrer
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

// Point de décision : le moment clé du scénario — qui décide, quand, sur
// quelle information (état de l'art : « points de décision » de la fiche).
function DecisionPointFields({
  value,
  readOnly,
  listId,
  onChange,
}: {
  value: ConopsDecisionPoint | undefined
  readOnly: boolean
  listId: string
  onChange: (value: ConopsDecisionPoint) => void
}) {
  const set = (patch: Partial<ConopsDecisionPoint>) => onChange({ ...value, ...patch })
  return (
    <fieldset className="conops-decision-point">
      <legend>Point de décision</legend>
      <label>
        <small>Qui décide</small>
        <input aria-label="Qui décide (point de décision)" list={listId} value={value?.who ?? ''} disabled={readOnly} onChange={(e) => set({ who: e.target.value })} />
      </label>
      <label>
        <small>Quand</small>
        <input
          aria-label="Quand (point de décision)"
          placeholder="Ex. à la réception du refus"
          value={value?.when ?? ''}
          disabled={readOnly}
          onChange={(e) => set({ when: e.target.value })}
        />
      </label>
      <label>
        <small>Sur quelle information</small>
        <input
          aria-label="Sur quelle information (point de décision)"
          placeholder="Ex. le motif du refus affiché"
          value={value?.information ?? ''}
          disabled={readOnly}
          onChange={(e) => set({ information: e.target.value })}
        />
      </label>
    </fieldset>
  )
}

// Besoins révélés par le scénario : ce dont les acteurs ont besoin pour
// réussir — la matière des exigences (étape 6).
function NeedsField({
  needs,
  specCode,
  readOnly,
  onChange,
}: {
  needs: ConopsNeed[]
  specCode: (id: string | undefined) => string | undefined
  readOnly: boolean
  onChange: (needs: ConopsNeed[]) => void
}) {
  return (
    <div className="conops-field conops-needs">
      <span>Besoins révélés</span>
      {needs.length === 0 && (
        <small className="conops-hint">Ce dont les acteurs ont besoin pour réussir ce scénario, sans solution technique — chacun deviendra une exigence (étape 6).</small>
      )}
      {needs.map((n, i) => (
        <div key={n.id} className="conops-need">
          <input
            aria-label={`Besoin ${i + 1}`}
            placeholder="Ex. connaître le motif d’un refus de paiement"
            value={n.text ?? ''}
            disabled={readOnly}
            onChange={(e) => onChange(needs.map((x) => (x.id === n.id ? { ...x, text: e.target.value } : x)))}
          />
          {specCode(n.specificationId) && (
            <span className="conops-chip" title="Exigence née de ce besoin (étape 6)">
              → {specCode(n.specificationId)}
            </span>
          )}
          {!readOnly && (
            <button type="button" aria-label={`Retirer le besoin ${i + 1}`} onClick={() => onChange(needs.filter((x) => x.id !== n.id))}>
              ✕
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <button type="button" className="conops-need-add" onClick={() => onChange([...needs, { id: newNeedId() }])}>
          + Besoin
        </button>
      )}
    </div>
  )
}

// Parcours d'un scénario sur la carte Cible de sa mission, en lecture
// seule, dans l'étape même (Scénariser, Éprouver) : étapes numérotées,
// liens virtuels en pointillé — la carte se modifie à l'étape 2
// (Cartographier › Diagramme).
export function ScenarioMapFigure({ scenario, mission, product }: { scenario: ConopsScenario; mission: Project; product: Product }) {
  if (!mission.target) return null
  return (
    <figure className="conops-diagram conops-scenario-map" data-scenario-map={scenario.code}>
      <div className="conops-diagram-canvas">
        <ReadOnlyProcessDiagram project={toWorkingProject(mission, 'target')} product={product} scenario={scenario} embedded />
      </div>
      <figcaption className="conops-hint">
        Parcours de {scenario.code} sur la carte Cible de « {mission.name} » — la carte se modifie à l’étape 2 (Cartographier › Diagramme).
      </figcaption>
    </figure>
  )
}

// Lecture pas à pas : la carte de la mission (phases en colonnes,
// activités de la Cible), l'activité de l'étape courante surlignée, celles
// déjà parcourues marquées.
function ScenarioPlayer({ scenario, mission, onClose }: { scenario: ConopsScenario; mission: Project | undefined; onClose: () => void }) {
  const [index, setIndex] = useState(0)
  const target = mission?.target
  const i = Math.min(index, scenario.steps.length - 1)
  const step = scenario.steps[i]
  if (!step) return null
  const visited = new Set(scenario.steps.slice(0, i).map((s) => s.activityId))
  const decision = effectiveDecision(step, mission)
  return (
    <div className="conops-player" aria-label={`Lecture de ${scenario.code}`}>
      <div className="conops-player-controls">
        <button type="button" disabled={i === 0} onClick={() => setIndex(i - 1)}>
          ◀ Précédent
        </button>
        <span>
          Étape {i + 1} / {scenario.steps.length}
        </span>
        <button type="button" disabled={i === scenario.steps.length - 1} onClick={() => setIndex(i + 1)}>
          Suivant ▶
        </button>
        <button type="button" onClick={onClose}>
          Fermer
        </button>
      </div>
      <p className="conops-player-caption" aria-live="polite">
        <strong>{stepActorName(step, mission) || '?'}</strong> : {stepActionText(step, mission) || '…'} — <em>{DECISION_LABEL[decision]}</em>
        {!step.activityId && <span className="conops-hint"> (étape hors carte)</span>}
      </p>
      {target ? (
        <div className="conops-player-map">
          {byOrder(target.phases).map((p) => (
            <div key={p.id} className="conops-player-phase">
              <h5>{p.name}</h5>
              {byOrder(target.activities.filter((a) => a.phaseId === p.id)).map((a) => (
                <div
                  key={a.id}
                  className={`conops-player-activity${a.id === step.activityId ? ' current' : visited.has(a.id) ? ' visited' : ''}`}
                  aria-current={a.id === step.activityId ? 'step' : undefined}
                >
                  {a.name}
                  <small>{target.actors.find((x) => x.id === a.actorId)?.name ?? ''}</small>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <p className="conops-missing">À compléter — la mission du scénario n’a pas de Cible à parcourir.</p>
      )}
    </div>
  )
}
