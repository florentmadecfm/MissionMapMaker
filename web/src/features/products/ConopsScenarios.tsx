import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ConopsDecisionShare, ConopsScenario, ConopsScenarioKind, ConopsScenarioStep, Product, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import {
  conopsScenarioContext,
  DECISION_LABEL,
  effectiveDecision,
  emptyScenario,
  newStepId,
  SCENARIO_KIND_LABEL,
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
  // Scénario à mettre en évidence (venu du diagramme) et ouverture d'un
  // scénario sur le diagramme Cible de sa mission.
  focusScenarioId?: string
  onShowOnMap?: (missionId: string, scenarioId: string) => void
  // Onglet Édition d'une mission : seuls ses scénarios sont montrés, et
  // les nouveaux lui sont rattachés (la mission ne se choisit pas).
  missionId?: string
}

const KINDS = Object.keys(SCENARIO_KIND_LABEL) as ConopsScenarioKind[]
const DECISIONS = Object.keys(DECISION_LABEL) as ConopsDecisionShare[]

const byOrder = <T extends { order: number }>(list: T[]) => [...list].sort((a, b) => a.order - b.order)

// Scénarios opérationnels du CONOPS (§6) : création depuis le chemin de la
// mission, proposition par l'IA, édition étape par étape (acteur, action,
// qui décide), liens vers les SSS et donc les tests, lecture pas à pas sur
// la carte de la mission.
export function ConopsScenarios({ product, missions, onChange, readOnly, focusScenarioId, onShowOnMap, missionId }: Props) {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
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
  const shown = missionId ? scenarios.filter((sc) => sc.missionId === missionId) : scenarios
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

  async function generate() {
    setGenerating(true)
    setGenError(null)
    setGenInfo(null)
    const productId = product.id
    try {
      const drafts = await api.generateConopsScenarios(conopsScenarioContext(product, missions))
      const base = latest.current
      if (!mounted.current || base.id !== productId) return
      const created = scenariosFromDrafts(drafts, missions, base.conops.scenarios).map((sc) => ({
        ...sc,
        specificationIds: suggestedSpecIds(sc, missionOf(sc), base),
      }))
      setScenarios([...base.conops.scenarios, ...created], base)
      setGenInfo(`${created.length} scénario(s) proposé(s) : à relire et corriger avec l’exploitant.`)
    } catch (e) {
      if (mounted.current) setGenError(String(e))
    } finally {
      if (mounted.current) setGenerating(false)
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
          <button type="button" onClick={() => setScenarios([...scenarios, emptyScenario(scenarios, withTarget[0]?.id)])}>
            + Scénario vide
          </button>
          <button type="button" className="primary" disabled={generating || withTarget.length === 0} onClick={() => void generate()}>
            {generating ? 'Proposition en cours…' : 'Proposer des scénarios (IA)'}
          </button>
        </div>
      )}
      {genError && <p className="error">{genError}</p>}
      {genInfo && <p className="conops-hint">{genInfo}</p>}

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
              <select aria-label="Type de scénario" value={sc.kind ?? 'nominal'} disabled={readOnly} onChange={(e) => updateScenario(sc.id, { kind: e.target.value as ConopsScenarioKind })}>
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
              {onShowOnMap && (
                <button
                  type="button"
                  disabled={!mission?.target}
                  title={mission?.target ? 'Ouvrir le diagramme Cible de la mission avec ce scénario affiché' : 'La mission du scénario n’a pas de Cible'}
                  onClick={() => mission && onShowOnMap(mission.id, sc.id)}
                >
                  Voir sur la carte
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

            {playingId === sc.id && <ScenarioPlayer scenario={sc} mission={mission} onClose={() => setPlayingId(null)} />}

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

            <label className="conops-field">
              <span>Résultat attendu</span>
              <AutoGrowTextarea
                value={sc.outcome ?? ''}
                placeholder="Ce que l'exploitant constate à la fin."
                disabled={readOnly}
                onChange={(e) => updateScenario(sc.id, { outcome: e.target.value })}
              />
            </label>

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
    </div>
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
