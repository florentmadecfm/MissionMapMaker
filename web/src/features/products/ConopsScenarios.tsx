import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import type { ConopsDecisionPoint, ConopsDecisionShare, ConopsNeed, ConopsScenario, ConopsScenarioKind, ConopsScenarioStep, Product, Project } from '../../api/types'
import { actingActors, namesActor } from './conopsSubstance'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { TargetPrerequisite } from './TargetPrerequisite'
import { ConopsModes } from './ConopsModes'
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
  missingSheetFields,
  newNeedId,
  newStepId,
  SCENARIO_KIND_HINT,
  SCENARIO_KIND_LABEL,
  scenarioCoverage,
  scenarioIndicators,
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
  // Scénario à ouvrir (« Ouvrir dans le CONOPS » depuis le diagramme).
  // onShowOnMap : ouvrir le scénario sur le diagramme Cible (onglet
  // Édition d'une mission) ; sans lui (parcours du produit), la carte
  // s'affiche sur place, dans la page du scénario.
  focusScenarioId?: string
  onShowOnMap?: (missionId: string, scenarioId: string) => void
  // Onglet Édition d'une mission : seuls ses scénarios sont montrés, et
  // les nouveaux lui sont rattachés (la mission ne se choisit pas).
  missionId?: string
  // Aller à une autre étape du parcours (« Aller à Cartographier » quand
  // aucune mission n'a de Cible).
  onGoToCartographier?: () => void
  // Crée la Cible d'une mission sur place (copie de son Actuel) — lot B :
  // l'étape propose de le faire plutôt que de renvoyer ailleurs.
  createTarget?: (missionId: string) => Promise<void>
  proposeTarget?: (missionId: string) => Promise<void>
}

const DECISIONS = Object.keys(DECISION_LABEL) as ConopsDecisionShare[]

const byOrder = <T extends { order: number }>(list: T[]) => [...list].sort((a, b) => a.order - b.order)

type Panel = 'trace' | 'map' | 'play' | null

// Scénarios opérationnels du CONOPS (§6), en deux temps (refonte
// ergonomique, demande utilisateur : « afficher dans un premier temps
// l'ensemble des scénarios et les indicateurs macro avec la couverture
// par rapport au CONOPS, puis ouvrir une page d'édition de scénario ;
// actuellement c'est trop dense ») :
// - vue d'ensemble : indicateurs, couverture mission × famille, tableau
//   des scénarios (en-têtes explicites), options écartées ;
// - page d'un scénario : sa fiche en blocs (identification, déroulé avec
//   un tableau d'étapes à en-têtes, point de décision, résultat, besoins
//   révélés) ; exigences et tests liés, carte et lecture pas à pas dans
//   le menu « Consulter ».
export function ConopsScenarios({
  product,
  missions,
  onChange,
  readOnly,
  focusScenarioId,
  onShowOnMap,
  missionId,
  onGoToCartographier,
  createTarget,
  proposeTarget,
}: Props) {
  const [openId, setOpenId] = useState<string | null>(focusScenarioId ?? null)
  const [panel, setPanel] = useState<Panel>(null)
  const [consultOpen, setConsultOpen] = useState(false)
  // Proposition IA : '' = l'ensemble, sinon une case « mission:famille ».
  const [iaTarget, setIaTarget] = useState('')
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
  // Venu du diagramme : la page du scénario s'ouvre.
  useEffect(() => {
    if (focusScenarioId) openScenario(focusScenarioId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusScenarioId])

  const scenarios = product.conops.scenarios
  const inScope = missionId ? scenarios.filter((sc) => sc.missionId === missionId) : scenarios
  const shown = inScope.filter(isRetained)
  const discarded = discardedScenarios({ scenarios: inScope })
  const scopeMissions = missionId ? missions.filter((m) => m.id === missionId) : missions
  const coverage = scenarioCoverage(product, scopeMissions)
  const indicators = scenarioIndicators({ ...product, conops: { ...product.conops, scenarios: inScope } }, scopeMissions)
  const withTarget = scopeMissions.filter((m) => m.target)
  const missionOf = (sc: ConopsScenario) => missions.find((m) => m.id === sc.missionId)

  const setScenarios = (next: ConopsScenario[], base: Product = product) => onChange({ ...base, conops: { ...base.conops, scenarios: next } })
  // Lot G4 : modifier un scénario proposé par l'IA le fait sien.
  const updateScenario = (id: string, patch: Partial<ConopsScenario>) =>
    onChange({
      ...product,
      conops: {
        ...product.conops,
        scenarios: scenarios.map((s) => (s.id === id ? { ...s, ...patch } : s)),
        ...(product.conops.aiPending?.includes(`scenario:${id}`) ? { aiPending: product.conops.aiPending.filter((k) => k !== `scenario:${id}`) } : {}),
      },
    })
  const updateStep = (sc: ConopsScenario, stepId: string, patch: Partial<ConopsScenarioStep>) =>
    updateScenario(sc.id, { steps: sc.steps.map((st) => (st.id === stepId ? { ...st, ...patch } : st)) })
  const moveStep = (sc: ConopsScenario, index: number, delta: number) => {
    const steps = [...sc.steps]
    const [step] = steps.splice(index, 1)
    steps.splice(index + delta, 0, step)
    updateScenario(sc.id, { steps })
  }

  function openScenario(id: string | null) {
    setOpenId(id)
    setPanel(null)
    setConsultOpen(false)
    window.setTimeout(() => document.querySelector('.journey-nav, .conops-scenarios')?.scrollIntoView({ block: 'start' }), 0)
  }

  function addFromPath(mission: Project) {
    const sc = scenarioFromPath(mission, scenarios)
    setScenarios([...scenarios, { ...sc, specificationIds: suggestedSpecIds(sc, mission, product) }])
    openScenario(sc.id)
  }

  function addEmpty() {
    const sc = emptyScenario(scenarios, missionId ?? withTarget[0]?.id ?? missions[0]?.id)
    setScenarios([...scenarios, sc])
    openScenario(sc.id)
  }

  // Une case de la grille (mission × famille) : l'IA ne propose que pour
  // elle (1 à 3 scénarios) ; sinon pour l'ensemble.
  async function generate() {
    const [focusMission, focusKind] = iaTarget ? iaTarget.split(':') : []
    const focus = focusMission ? { missionId: focusMission, kind: focusKind as ConopsScenarioKind } : undefined
    setGenerating(true)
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
      // Lot G4 : chaque scénario proposé arrive « à relire » (file « À valider »).
      onChange({
        ...base,
        conops: {
          ...base.conops,
          scenarios: [...base.conops.scenarios, ...created],
          aiPending: [...(base.conops.aiPending ?? []), ...created.map((sc) => `scenario:${sc.id}`)],
        },
      })
      setGenInfo(
        `${created.length} scénario(s) proposé(s)${
          focus ? ` (${SCENARIO_KIND_LABEL[focus.kind]}, mission « ${missions.find((m) => m.id === focus.missionId)?.name ?? '?'} »)` : ''
        } : ${created.map((sc) => sc.code).join(', ')} — à relire et corriger avec l’exploitant.`,
      )
    } catch (e) {
      if (mounted.current) setGenError(String(e))
    } finally {
      if (mounted.current) setGenerating(false)
    }
  }

  const open = openId ? scenarios.find((sc) => sc.id === openId) : undefined
  if (open) {
    const index = shown.findIndex((sc) => sc.id === open.id)
    return (
      <div className="conops-scenarios">
        <ScenarioPage
          key={open.id}
          sc={open}
          position={index >= 0 ? { index, total: shown.length } : null}
          onPrev={index > 0 ? () => openScenario(shown[index - 1].id) : undefined}
          onNext={index >= 0 && index < shown.length - 1 ? () => openScenario(shown[index + 1].id) : undefined}
          onBack={() => openScenario(null)}
          product={product}
          missions={missions}
          missionId={missionId}
          readOnly={readOnly}
          panel={panel}
          setPanel={setPanel}
          consultOpen={consultOpen}
          setConsultOpen={setConsultOpen}
          onShowOnMap={onShowOnMap}
          createTarget={readOnly ? undefined : createTarget}
          proposeTarget={readOnly ? undefined : proposeTarget}
          onGoToCartographier={onGoToCartographier}
          updateScenario={updateScenario}
          updateStep={updateStep}
          moveStep={moveStep}
          onDiscard={() => {
            updateScenario(open.id, { status: 'discarded' })
            openScenario(null)
          }}
          onDelete={() => {
            if (!window.confirm(`Supprimer le scénario ${open.code} ?`)) return
            setScenarios(scenarios.filter((x) => x.id !== open.id))
            openScenario(null)
          }}
        />
      </div>
    )
  }

  const activityPct = indicators.activitiesTotal > 0 ? Math.round((100 * indicators.activitiesTraversed) / indicators.activitiesTotal) : 0
  return (
    <div className="conops-scenarios scenarios-overview">
      <div className="scenario-indicators" aria-label="Indicateurs des scénarios">
        <Indicator
          label="Scénarios retenus"
          value={String(indicators.retained)}
          detail={indicators.discarded > 0 ? `objectif 5 à 10 · ${indicators.discarded} écarté(s)` : 'objectif 5 à 10'}
          ok={indicators.retained >= 5 && indicators.retained <= 10}
        />
        <Indicator
          label="Missions couvertes"
          value={`${indicators.missionsCovered}/${indicators.missionsTotal}`}
          detail="un nominal et une exception ou une panne"
          ok={indicators.missionsTotal > 0 && indicators.missionsCovered === indicators.missionsTotal}
        />
        <Indicator
          label="Activités du produit parcourues"
          value={indicators.activitiesTotal > 0 ? `${activityPct} %` : '—'}
          detail={`${indicators.activitiesTraversed}/${indicators.activitiesTotal} activités de la Cible`}
          ok={indicators.activitiesTotal > 0 && indicators.activitiesTraversed === indicators.activitiesTotal}
          more={indicators.activitiesUntraversed.length > 0 ? { title: 'Pas encore parcourues', items: indicators.activitiesUntraversed } : undefined}
        />
        <Indicator
          label="Cas couverts"
          value={indicators.kindCellsTotal > 0 ? `${indicators.kindCellsCovered}/${indicators.kindCellsTotal}` : '—'}
          detail="au moins un scénario par famille et par mission"
          ok={indicators.kindCellsTotal > 0 && indicators.kindCellsCovered === indicators.kindCellsTotal}
          more={indicators.kindCellsMissing.length > 0 ? { title: 'Cas sans scénario', items: indicators.kindCellsMissing } : undefined}
        />
        <Indicator
          label="Fiches complètes"
          value={`${indicators.complete}/${indicators.retained}`}
          detail="déclencheur, décision, résultat, critère"
          ok={indicators.retained > 0 && indicators.complete === indicators.retained}
        />
        <Indicator
          label="Besoins révélés"
          value={String(indicators.needs)}
          detail={`${indicators.needsWithSpec} traduit(s) en exigence`}
          ok={indicators.needs > 0 && indicators.needsWithSpec === indicators.needs}
        />
      </div>

      {/* Étape vide sans explication (retour utilisateur : « tout est vide
          et Nouveau scénario est grisé ») : les scénarios se déroulent sur
          la carte Cible des missions — on dit ce qui manque et où le faire. */}
      {!missionId && missions.length === 0 && (
        <div className="scenarios-empty-hint" role="note">
          <p>Ce produit n’a pas encore de mission : les scénarios racontent le déroulement d’une mission. Créez-en une à l’étape 2, Cartographier.</p>
          {onGoToCartographier && (
            <button type="button" onClick={onGoToCartographier}>
              Aller à l’étape 2, Cartographier
            </button>
          )}
        </div>
      )}
      {/* Aucune Cible : on peut déjà écrire un scénario (ses étapes se
          relieront aux activités de la Cible) ; la créer se fait ici. */}
      {!missionId && missions.length > 0 && withTarget.length === 0 && (
        <TargetPrerequisite
          missions={missions}
          why="Les scénarios se déroulent sur la carte Cible d’une mission (avec le produit), et aucune mission n’en a encore. Vous pouvez déjà écrire un scénario : ses étapes se relieront aux activités de la Cible."
          createTarget={readOnly ? undefined : createTarget}
          proposeTarget={readOnly ? undefined : proposeTarget}
          onGoToCartographier={onGoToCartographier}
        />
      )}

      {!readOnly && (
        <div className="scenarios-actions">
          <div className="scenarios-actions-group">
            <button
              type="button"
              className="btn-primary"
              onClick={addEmpty}
              disabled={missions.length === 0 && !missionId}
              title={missions.length === 0 && !missionId ? 'Créez d’abord une mission (étape 2, Cartographier)' : undefined}
            >
              + Nouveau scénario
            </button>
            {withTarget.map((m) => (
              <button key={m.id} type="button" onClick={() => addFromPath(m)}>
                + Nominal depuis « {m.name} »
              </button>
            ))}
          </div>
          <div className="scenarios-actions-group">
            <label className="scenarios-ia-target">
              Proposer pour
              <select aria-label="Proposer des scénarios pour" value={iaTarget} onChange={(e) => setIaTarget(e.target.value)}>
                <option value="">l’ensemble des missions</option>
                {withTarget.flatMap((m) =>
                  KINDS.map((k) => (
                    <option key={`${m.id}:${k}`} value={`${m.id}:${k}`}>
                      {m.name} — {SCENARIO_KIND_LABEL[k]}
                    </option>
                  )),
                )}
              </select>
            </label>
            <button
              type="button"
              disabled={generating || withTarget.length === 0}
              title={withTarget.length === 0 ? 'L’IA propose des scénarios sur la carte Cible des missions : aucune n’en a encore' : undefined}
              onClick={() => void generate()}
            >
              {generating ? 'Proposition en cours…' : 'Proposer des scénarios (IA)'}
            </button>
          </div>
        </div>
      )}
      {genError && <p className="error">{genError}</p>}
      {genInfo && <p className="conops-hint">{genInfo}</p>}

      {coverage.length > 0 && (
        <section className="scenarios-block">
          <h4>Couverture par famille de scénarios</h4>
          <p className="conops-hint">
            Chaque mission doit avoir son déroulé nominal et au moins une exception ou une panne ; charge et maintenance selon le contexte. Une case
            orangée reste à couvrir.
          </p>
          <div className="conops-coverage-wrap">
            <table className="conops-coverage" aria-label="Couverture des scénarios">
              <thead>
                <tr>
                  <th scope="col">Mission</th>
                  {KINDS.map((k) => (
                    <th key={k} scope="col" title={SCENARIO_KIND_HINT[k]}>
                      {SCENARIO_KIND_LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {coverage.map(({ mission, cells }) => {
                  const needsException = cells.exception.length + cells.failure.length === 0
                  return (
                    <tr key={mission.id}>
                      <th scope="row">{mission.name}</th>
                      {KINDS.map((k) => {
                        const essential = k === 'nominal' ? cells.nominal.length === 0 : (k === 'exception' || k === 'failure') && needsException
                        return (
                          <td key={k} className={cells[k].length > 0 ? 'covered' : essential ? 'missing' : 'empty'} data-cell={`${mission.id}:${k}`}>
                            {cells[k].length === 0 ? (
                              <span className="coverage-none">{essential ? 'à couvrir' : '—'}</span>
                            ) : (
                              cells[k].map((sc) => (
                                <button key={sc.id} type="button" className="conops-chip" title={sc.title} onClick={() => openScenario(sc.id)}>
                                  {sc.code}
                                </button>
                              ))
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="scenarios-block">
        <h4>Scénarios retenus ({shown.length})</h4>
        {shown.length === 0 ? (
          <p className="placeholder">
            {missionId ? 'Aucun scénario opérationnel pour cette mission.' : 'Aucun scénario pour l’instant : partez du déroulé nominal d’une mission, ou demandez une proposition à l’IA.'}
          </p>
        ) : (
          <div className="conops-table-wrap">
            <table className="conops-table scenarios-table">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Titre</th>
                  <th scope="col">Famille</th>
                  {!missionId && <th scope="col">Mission</th>}
                  <th scope="col">Étapes</th>
                  <th scope="col">Fiche</th>
                  <th scope="col">
                    <span className="visually-hidden">Ouvrir</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((sc) => {
                  const missing = missingSheetFields(sc)
                  return (
                    <tr key={sc.id} data-scenario={sc.code} data-scenario-id={sc.id} onClick={() => openScenario(sc.id)}>
                      <td>
                        <strong>{sc.code}</strong>
                      </td>
                      <td>{sc.title?.trim() || <span className="conops-missing">sans titre</span>}</td>
                      <td>{SCENARIO_KIND_LABEL[sc.kind ?? 'nominal']}</td>
                      {!missionId && <td>{missionOf(sc)?.name ?? <span className="conops-missing">mission ?</span>}</td>}
                      <td>{sc.steps.length}</td>
                      <td>{missing.length === 0 ? <span className="sheet-ok">✓ complète</span> : <span className="sheet-todo">à compléter : {missing.join(', ')}</span>}</td>
                      <td>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            openScenario(sc.id)
                          }}
                        >
                          Ouvrir
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!missionId && <ConopsModes product={product} onChange={onChange} readOnly={readOnly} />}

      {discarded.length > 0 && (
        <section className="scenarios-block conops-discarded" aria-label="Options écartées">
          <h4>Options écartées ({discarded.length})</h4>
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

// `more` : le détail de ce qui manque, en bulle au survol (lisible aussi
// au clavier : la tuile prend alors le focus).
function Indicator({
  label,
  value,
  detail,
  ok,
  more,
}: {
  label: string
  value: string
  detail: string
  ok: boolean
  more?: { title: string; items: string[] }
}) {
  return (
    <div
      className={`scenario-indicator${ok ? ' ok' : ''}${more ? ' has-more' : ''}`}
      tabIndex={more ? 0 : undefined}
    >
      <span className="scenario-indicator-value">{value}</span>
      <span className="scenario-indicator-label">{label}</span>
      <small>{detail}</small>
      {more && (
        <div className="scenario-indicator-more" role="tooltip">
          <strong>{more.title}</strong>
          <ul>
            {more.items.slice(0, 12).map((it) => (
              <li key={it}>{it}</li>
            ))}
            {more.items.length > 12 && <li>… et {more.items.length - 12} autre(s)</li>}
          </ul>
        </div>
      )}
    </div>
  )
}

// Page d'un scénario : sa fiche en blocs, et un menu « Consulter » pour les
// exigences et tests liés, la carte et la lecture pas à pas.
function ScenarioPage({
  sc,
  position,
  onPrev,
  onNext,
  onBack,
  product,
  missions,
  missionId,
  readOnly,
  panel,
  setPanel,
  consultOpen,
  setConsultOpen,
  onShowOnMap,
  createTarget,
  proposeTarget,
  onGoToCartographier,
  updateScenario,
  updateStep,
  moveStep,
  onDiscard,
  onDelete,
}: {
  sc: ConopsScenario
  position: { index: number; total: number } | null
  onPrev?: () => void
  onNext?: () => void
  onBack: () => void
  product: Product
  missions: Project[]
  missionId?: string
  readOnly: boolean
  panel: Panel
  setPanel: (p: Panel) => void
  consultOpen: boolean
  setConsultOpen: (open: boolean) => void
  onShowOnMap?: (missionId: string, scenarioId: string) => void
  createTarget?: (missionId: string) => Promise<void>
  proposeTarget?: (missionId: string) => Promise<void>
  onGoToCartographier?: () => void
  updateScenario: (id: string, patch: Partial<ConopsScenario>) => void
  updateStep: (sc: ConopsScenario, stepId: string, patch: Partial<ConopsScenarioStep>) => void
  moveStep: (sc: ConopsScenario, index: number, delta: number) => void
  onDiscard: () => void
  onDelete: () => void
}) {
  const mission = missions.find((m) => m.id === sc.missionId)
  const target = mission?.target
  const activities = target ? byOrder(target.phases).flatMap((p) => byOrder(target.activities.filter((a) => a.phaseId === p.id)).map((a) => ({ a, phase: p.name }))) : []
  const linked = product.specifications.filter((sp) => sc.specificationIds.includes(sp.id))
  const linkedIds = new Set(linked.map((sp) => sp.id))
  const tests = product.testScenarios.filter((t) => linkedIds.has(t.specificationId))
  const suggestions = suggestedSpecIds(sc, mission, product).filter((id) => !linkedIds.has(id))
  const actorNames = (target?.actors ?? []).map((a) => a.name)
  const hypotheses = statedHypotheses(product.conops).filter((h) => h.scenarioId === sc.id)
  const discarded = !isRetained(sc)
  const choose = (p: Panel) => {
    setConsultOpen(false)
    if (p === 'map' && onShowOnMap && mission) onShowOnMap(mission.id, sc.id)
    else setPanel(panel === p ? null : p)
  }

  return (
    <article className="scenario-page" data-scenario={sc.code} data-scenario-id={sc.id}>
      <nav className="scenario-page-nav" aria-label="Navigation entre scénarios">
        <button type="button" onClick={onBack}>
          ← Tous les scénarios
        </button>
        {position && (
          <span className="scenario-page-position">
            <button type="button" aria-label="Scénario précédent" disabled={!onPrev} onClick={onPrev}>
              ‹
            </button>
            {position.index + 1} / {position.total}
            <button type="button" aria-label="Scénario suivant" disabled={!onNext} onClick={onNext}>
              ›
            </button>
          </span>
        )}
      </nav>

      <header className="scenario-page-head">
        <strong className="scenario-code">{sc.code}</strong>
        <input
          className="scenario-title-input"
          aria-label="Titre du scénario"
          placeholder="Titre, du point de vue des utilisateurs"
          value={sc.title ?? ''}
          disabled={readOnly}
          onChange={(e) => updateScenario(sc.id, { title: e.target.value })}
        />
        <div className="scenario-page-actions">
          <div className="consult-menu">
            <button type="button" aria-haspopup="menu" aria-expanded={consultOpen} onClick={() => setConsultOpen(!consultOpen)}>
              Consulter ▾
            </button>
            {consultOpen && (
              <div className="consult-menu-list" role="menu">
                <button type="button" role="menuitem" onClick={() => choose('trace')}>
                  Exigences et tests liés ({linked.length} SSS, {tests.length} test{tests.length > 1 ? 's' : ''})
                </button>
                {onShowOnMap && (
                  <button type="button" role="menuitem" disabled={!target} onClick={() => choose('map')}>
                    Voir sur le diagramme de la mission
                  </button>
                )}
                <button type="button" role="menuitem" disabled={sc.steps.length === 0} onClick={() => choose('play')}>
                  Lecture pas à pas
                </button>
              </div>
            )}
          </div>
          {!readOnly && !discarded && (
            <button type="button" title="Garder ce scénario comme option écartée, avec sa raison (sort du récit, des cartes et des tests)" onClick={onDiscard}>
              Écarter
            </button>
          )}
          {!readOnly && (
            <button type="button" className="danger" onClick={onDelete}>
              Supprimer
            </button>
          )}
        </div>
      </header>
      {discarded && <p className="conops-alert">Option écartée : {sc.discardReason?.trim() || 'raison à préciser'} (vue d’ensemble, « Réintégrer »).</p>}
      {/* Scénario écrit avant la Cible de sa mission (lot B) : il se lit et
          se complète déjà ; ses étapes se relieront aux activités de la
          Cible une fois créée. */}
      {mission && !target && (
        <TargetPrerequisite
          missions={[mission]}
          why={`Ce scénario n’est pas encore relié à une carte : la mission « ${mission.name} » n’a pas de Cible. Ses étapes se relieront à ses activités une fois la Cible créée.`}
          createTarget={createTarget}
          proposeTarget={proposeTarget}
          onGoToCartographier={onGoToCartographier}
        />
      )}
      {hypotheses.length > 0 && (
        <p className="conops-hint">Scénario de rechange de {hypotheses.map((h) => `${h.code} (${h.text?.trim()})`).join(', ')} — étape 1, Cadrer.</p>
      )}

      {panel === 'trace' && (
        <ConsultPanel title="Exigences et tests liés" onClose={() => setPanel(null)}>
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
          </div>
          <p className="conops-tests">Tests : {tests.map((t) => t.code).join(', ') || 'aucun'}</p>
        </ConsultPanel>
      )}
      {panel === 'play' && (
        <ConsultPanel title="Lecture pas à pas" onClose={() => setPanel(null)}>
          <ScenarioPlayer scenario={sc} mission={mission} onClose={() => setPanel(null)} />
        </ConsultPanel>
      )}

      <div className="scenario-blocks">
        <section className="scenario-block">
          <h4>Identification</h4>
          <div className="scenario-block-row">
            <label>
              <small>Famille</small>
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
            </label>
            {!missionId && (
              <label>
                <small>Mission</small>
                <select aria-label="Mission du scénario" value={sc.missionId ?? ''} disabled={readOnly} onChange={(e) => updateScenario(sc.id, { missionId: e.target.value || undefined })}>
                  <option value="">(mission ?)</option>
                  {missions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="conops-field">
            <span>Pourquoi ce scénario</span>
            <AutoGrowTextarea
              value={sc.rationale ?? ''}
              placeholder="Fréquent, critique, risqué, hypothèse mise à l’épreuve…"
              disabled={readOnly}
              onChange={(e) => updateScenario(sc.id, { rationale: e.target.value })}
            />
          </label>
        </section>

        <section className="scenario-block">
          <h4>Déroulé</h4>
          <label className="conops-field">
            <span>Déclencheur et contexte</span>
            <AutoGrowTextarea
              value={sc.trigger ?? ''}
              placeholder="Ce qui déclenche le scénario : qui, où, quand."
              disabled={readOnly}
              onChange={(e) => updateScenario(sc.id, { trigger: e.target.value })}
            />
          </label>
          {sc.steps.length === 0 ? (
            <p className="placeholder">Aucune étape : ajoutez-en une, ou partez du déroulé nominal d’une mission.</p>
          ) : (
            <div className="conops-table-wrap">
              <table className="scenario-steps" aria-label={`Étapes de ${sc.code}`}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Activité de la carte</th>
                    <th scope="col">Acteur</th>
                    <th scope="col">Action</th>
                    <th scope="col">Qui décide</th>
                    {!readOnly && (
                      <th scope="col">
                        <span className="visually-hidden">Ordre</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {sc.steps.map((st, i) => (
                    <tr key={st.id} className="conops-step">
                      <td className="conops-step-n">{i + 1}</td>
                      <td>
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
                      </td>
                      <td>
                        <input
                          aria-label="Acteur de l'étape"
                          placeholder={stepActorName({ ...st, actor: undefined }, mission) || 'Acteur'}
                          title="Vide : l'acteur de l'activité, tel qu'il est dans la mission"
                          list={`actors-${sc.id}`}
                          value={st.actor ?? ''}
                          disabled={readOnly}
                          onChange={(e) => updateStep(sc, st.id, { actor: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label="Action de l'étape"
                          placeholder={stepActionText({ ...st, action: undefined }, mission) || "Ce que l'acteur fait ou décide"}
                          title="Vide : le nom de l'activité, tel qu'il est dans la mission"
                          value={st.action ?? ''}
                          disabled={readOnly}
                          onChange={(e) => updateStep(sc, st.id, { action: e.target.value })}
                        />
                      </td>
                      <td>
                        <select
                          aria-label="Qui décide"
                          value={st.decision ?? ''}
                          disabled={readOnly}
                          onChange={(e) => updateStep(sc, st.id, { decision: (e.target.value || undefined) as ConopsDecisionShare | undefined })}
                        >
                          {/* Lot I4 : non saisi, le partage n'est pas écrit dans le document ; la carte et la lecture pas à pas suivent le type de l'acteur. */}
                          <option value="">Non précisé (selon l’acteur : {DECISION_LABEL[effectiveDecision({ ...st, decision: undefined }, mission)]})</option>
                          {DECISIONS.map((d) => (
                            <option key={d} value={d}>
                              {DECISION_LABEL[d]}
                            </option>
                          ))}
                        </select>
                      </td>
                      {!readOnly && (
                        <td className="conops-step-actions">
                          <button type="button" aria-label="Monter l'étape" disabled={i === 0} onClick={() => moveStep(sc, i, -1)}>
                            ↑
                          </button>
                          <button type="button" aria-label="Descendre l'étape" disabled={i === sc.steps.length - 1} onClick={() => moveStep(sc, i, 1)}>
                            ↓
                          </button>
                          <button type="button" aria-label="Retirer l'étape" onClick={() => updateScenario(sc.id, { steps: sc.steps.filter((x) => x.id !== st.id) })}>
                            ✕
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <datalist id={`actors-${sc.id}`}>
            {actorNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {!readOnly && (
            <button type="button" className="scenario-add-step" onClick={() => updateScenario(sc.id, { steps: [...sc.steps, { id: newStepId() }] })}>
              + Étape
            </button>
          )}
        </section>

        <section className="scenario-block scenario-map-block">
          <h4>Parcours sur la carte</h4>
          {mission?.target ? (
            <ScenarioMapFigure scenario={sc} mission={mission} product={product} />
          ) : (
            <p className="placeholder">La carte s’affiche quand le scénario est rattaché à une mission qui a une Cible.</p>
          )}
        </section>

        <section className="scenario-block">
          <h4>Point de décision</h4>
          <DecisionPointFields
            value={sc.decisionPoint}
            readOnly={readOnly}
            listId={`actors-${sc.id}`}
            actors={target ? actingActors(target) : []}
            onChange={(decisionPoint) => updateScenario(sc.id, { decisionPoint })}
          />
        </section>

        <section className="scenario-block">
          <h4>Résultat</h4>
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
        </section>

        <section className="scenario-block">
          <h4>Besoins révélés</h4>
          <NeedsField
            needs={sc.needs ?? []}
            specCode={(id) => product.specifications.find((sp) => sp.id === id)?.code}
            readOnly={readOnly}
            onChange={(needs) => updateScenario(sc.id, { needs })}
          />
        </section>
      </div>
    </article>
  )
}

// Panneau « Consulter » : au-dessus de la fiche, avec un retour explicite
// à la fiche du scénario (demande utilisateur : pouvoir revenir à la
// création du scénario après avoir consulté).
function ConsultPanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <section className="consult-panel" aria-label={title} ref={ref}>
      <header>
        <h5>{title}</h5>
        <button type="button" className="consult-back" onClick={onClose}>
          ← Retour à la fiche du scénario
        </button>
      </header>
      {children}
    </section>
  )
}

// Point de décision : le moment clé du scénario — qui décide, quand, sur
// quelle information (état de l'art : « points de décision » de la fiche).
function DecisionPointFields({
  value,
  readOnly,
  listId,
  actors,
  onChange,
}: {
  value: ConopsDecisionPoint | undefined
  readOnly: boolean
  listId: string
  // Acteurs qui agissent dans la mission : un décideur qui n'en est pas est signalé (lot I1).
  actors: string[]
  onChange: (value: ConopsDecisionPoint) => void
}) {
  const set = (patch: Partial<ConopsDecisionPoint>) => onChange({ ...value, ...patch })
  const who = value?.who?.trim() ?? ''
  const stranger = who !== '' && actors.length > 0 && !actors.some((a) => namesActor(who, a))
  return (
    <fieldset className="conops-decision-point">
      <legend className="visually-hidden">Point de décision</legend>
      <label>
        <small>Qui décide</small>
        <input aria-label="Qui décide (point de décision)" list={listId} value={value?.who ?? ''} disabled={readOnly} onChange={(e) => set({ who: e.target.value })} />
        {stranger && <small className="conops-warning">⚠ « {who} » n’a aucune activité dans la mission : choisissez un acteur qui y agit, ou ajoutez-lui son activité sur la Cible.</small>}
      </label>
      {/* Lot K4 : ce qui est tranché — sans lui, « le chef de salle décide » ne dit pas quoi. */}
      <label>
        <small>Ce qui est décidé</small>
        <input
          aria-label="Ce qui est décidé (point de décision)"
          placeholder="Ex. d’engager les moyens, s’il faut regrouper les appels"
          value={value?.what ?? ''}
          disabled={readOnly}
          onChange={(e) => set({ what: e.target.value })}
        />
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
        Parcours de {scenario.code} sur la carte Cible de « {mission.name} » — la carte se modifie à l’étape 2 (Cartographier › Carte).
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
