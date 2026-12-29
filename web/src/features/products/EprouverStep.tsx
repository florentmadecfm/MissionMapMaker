import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ChallengeCategory, ChallengeStatus, ConopsChallenge, ConopsScenario, Product, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { ScenarioMapFigure } from './ConopsScenarios'
import { TargetPrerequisite } from './TargetPrerequisite'
import type { JourneyStep } from './journey'
import {
  CHALLENGE_CATEGORY_LABEL,
  CHALLENGE_STATUS_LABEL,
  challengesFromDrafts,
  challengeStatus,
  conopsReviewContext,
  DECISION_LABEL,
  newChallenge,
  retainedScenarios,
  SCENARIO_KIND_LABEL,
  scenarioFromChallenge,
  scenarioViews,
} from './conops'

const CATEGORIES = Object.keys(CHALLENGE_CATEGORY_LABEL) as ChallengeCategory[]
const STATUSES = Object.keys(CHALLENGE_STATUS_LABEL) as ChallengeStatus[]

const REASON_PLACEHOLDER: Record<ChallengeStatus, string> = {
  open: 'À trancher avec l’exploitant',
  retained: 'Ce qui change (ex. scénario SCN-004 ajouté)',
  risk: 'Pourquoi le risque est accepté',
  discarded: 'Pourquoi l’objection ne tient pas',
}

// Étape 4 — Éprouver : « un concept qui n'a pas été attaqué n'a pas été
// testé ». Revue contradictoire (l'IA joue l'équipe rouge, chaque
// objection se tranche), puis relecture des scénarios sur la carte. La
// matrice de synchronisation (acteurs × phases) a été retirée : les
// mission maps sont déjà des couloirs acteurs × phases, elle les
// dupliquait (retour utilisateur) ; ses deux signaux utiles vivent
// ailleurs — activités non parcourues (indicateur de l'étape 3, carte du
// scénario) et décisions par acteur (§3 « qui décide quoi »).
//
// Une objection qui vise un scénario (SCN-…) se consulte avec lui
// (demande utilisateur) : l'objection en tête, à travailler ou écarter,
// puis le scénario en tableau et sur la carte.
export function EprouverStep({
  product,
  missions,
  onChange,
  readOnly,
  onOpenScenario,
  createTarget,
  proposeTarget,
  onGoToStep,
}: {
  product: Product
  missions: Project[] | null
  onChange: (product: Product) => void
  readOnly: boolean
  // Ouvre le scénario dans Scénariser (étape 3) pour le modifier.
  onOpenScenario?: (scenarioId: string) => void
  // Lot B : ce qui manque se fait d'ici (Cible d'une mission) ou s'atteint
  // d'un clic (étape où le faire).
  createTarget?: (missionId: string) => Promise<void>
  proposeTarget?: (missionId: string) => Promise<void>
  onGoToStep?: (step: JourneyStep) => void
}) {
  const scenarios = retainedScenarios(product.conops)
  // Carte d'un scénario affichée sur place (on reste dans l'étape).
  const [mapId, setMapId] = useState<string | null>(null)
  // Objection consultée avec le scénario qu'elle vise.
  const [focus, setFocus] = useState<{ challengeId: string; scenarioId: string } | null>(null)
  const focusChallenge = focus ? (product.conops.challenges ?? []).find((ch) => ch.id === focus.challengeId) : undefined
  const focusScenario = focus ? product.conops.scenarios.find((sc) => sc.id === focus.scenarioId) : undefined

  if (focus && focusChallenge && focusScenario && missions) {
    return (
      <div className="journey-step-body eprouver eprouver-focus">
        <nav className="scenario-page-nav" aria-label="Retour aux objections">
          <button type="button" onClick={() => setFocus(null)}>
            ← Toutes les objections
          </button>
        </nav>
        <ChallengeCard ch={focusChallenge} product={product} missions={missions} onChange={onChange} readOnly={readOnly} />
        <ScenarioConsult scenario={focusScenario} product={product} missions={missions} onOpenScenario={onOpenScenario} />
      </div>
    )
  }

  const withoutTarget = (missions ?? []).filter((m) => !m.target)
  return (
    <div className="journey-step-body eprouver">
      {missions && missions.length > 0 && withoutTarget.length === missions.length && (
        <TargetPrerequisite
          missions={withoutTarget}
          why="On éprouve des scénarios, et ils se déroulent sur la carte Cible des missions : aucune n’en a encore."
          createTarget={readOnly ? undefined : createTarget}
          proposeTarget={readOnly ? undefined : proposeTarget}
          onGoToCartographier={onGoToStep ? () => onGoToStep('cartographier') : undefined}
        />
      )}
      {missions && (
        <ChallengesPanel
          product={product}
          missions={missions}
          onChange={onChange}
          readOnly={readOnly}
          onGoToStep={onGoToStep}
          onConsult={(challengeId, scenarioId) => {
            setFocus({ challengeId, scenarioId })
            window.setTimeout(() => document.querySelector('.journey-nav')?.scrollIntoView({ block: 'start' }), 0)
          }}
        />
      )}
      <section className="actor-mission-section">
        <h3>Relire les scénarios sur la carte</h3>
        {scenarios.length === 0 ? (
          <p className="placeholder">
            Aucun scénario retenu : écrivez-en à l’étape 3, Scénariser.{' '}
            {onGoToStep && (
              <button type="button" className="conops-edit-link" onClick={() => onGoToStep('scenariser')}>
                Aller à l’étape 3
              </button>
            )}
          </p>
        ) : (
          <ul className="item-list">
            {scenarios.map((sc) => {
              const mission = missions?.find((m) => m.id === sc.missionId)
              return (
                <li key={sc.id} className="eprouver-scenario">
                  <div className="eprouver-scenario-row">
                    <span>
                      <strong>{sc.code}</strong> {sc.title?.trim() || '(sans titre)'}
                      {mission ? ` — mission « ${mission.name} »` : ''}
                    </span>
                    {mission?.target && (
                      <div className="item-list-actions">
                        <button type="button" aria-expanded={mapId === sc.id} onClick={() => setMapId(mapId === sc.id ? null : sc.id)}>
                          {mapId === sc.id ? 'Masquer la carte' : 'Voir sur la carte'}
                        </button>
                      </div>
                    )}
                  </div>
                  {mapId === sc.id && mission && <ScenarioMapFigure scenario={sc} mission={mission} product={product} />}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

// Les scénarios visés par une objection (codes SCN-… de sa cible).
function targetedScenarios(ch: ConopsChallenge, product: Product) {
  const codes = new Set((ch.target ?? '').toUpperCase().match(/SCN-\d+/g) ?? [])
  return product.conops.scenarios.filter((sc) => codes.has(sc.code.toUpperCase()))
}

// Le scénario visé, en lecture : ses étapes en tableau et son parcours sur
// la carte ; il se modifie à l'étape 3.
function ScenarioConsult({
  scenario,
  product,
  missions,
  onOpenScenario,
}: {
  scenario: ConopsScenario
  product: Product
  missions: Project[]
  onOpenScenario?: (scenarioId: string) => void
}) {
  const mission = missions.find((m) => m.id === scenario.missionId)
  const view = scenarioViews(product, missions).find((v) => v.id === scenario.id)
  return (
    <section className="actor-mission-section eprouver-scenario-consult" data-scenario={scenario.code}>
      <header className="eprouver-consult-head">
        <h3>
          Scénario visé : {scenario.code} — {scenario.title?.trim() || '(sans titre)'}
        </h3>
        {onOpenScenario && (
          <button type="button" onClick={() => onOpenScenario(scenario.id)}>
            Modifier ce scénario — étape 3
          </button>
        )}
      </header>
      <p className="conops-hint">
        {SCENARIO_KIND_LABEL[scenario.kind ?? 'nominal']}
        {mission ? ` · mission « ${mission.name} »` : ''}
        {view?.trigger ? ` · déclencheur : ${view.trigger}` : ''}
      </p>
      {!view ? (
        <p className="placeholder">Ce scénario est écarté : réintégrez-le à l’étape 3 pour le relire ici.</p>
      ) : view.steps.length === 0 ? (
        <p className="placeholder">Aucune étape pour l’instant.</p>
      ) : (
        <div className="conops-table-wrap">
          <table className="conops-table" aria-label={`Étapes de ${scenario.code}`}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Activité de la carte</th>
                <th scope="col">Acteur</th>
                <th scope="col">Action</th>
                <th scope="col">Qui décide</th>
              </tr>
            </thead>
            <tbody>
              {view.steps.map((st, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{st.activityName ?? '(hors carte)'}</td>
                  <td>{st.actor}</td>
                  <td>{st.action || '—'}</td>
                  <td>{st.decision ? DECISION_LABEL[st.decision] : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view && (view.decisionPoint || view.outcome) && (
        <p className="conops-hint">
          {view.decisionPoint}
          {view.outcome ? ` Résultat attendu : ${view.outcome}` : ''}
        </p>
      )}
      {mission?.target ? (
        <ScenarioMapFigure scenario={scenario} mission={mission} product={product} />
      ) : (
        <p className="placeholder">Pas de carte : la mission du scénario n’a pas de Cible.</p>
      )}
    </section>
  )
}

function ChallengesPanel({
  product,
  missions,
  onChange,
  readOnly,
  onConsult,
  onGoToStep,
}: {
  product: Product
  missions: Project[]
  onChange: (p: Product) => void
  readOnly: boolean
  onConsult: (challengeId: string, scenarioId: string) => void
  onGoToStep?: (step: JourneyStep) => void
}) {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  // Même garde que la génération de scénarios : le résultat s'applique au
  // produit le plus récent, et seulement si l'étape est encore affichée.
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

  const challenges = product.conops.challenges ?? []
  const setChallenges = (next: ConopsChallenge[], base: Product = product) => onChange({ ...base, conops: { ...base.conops, challenges: next } })

  async function review() {
    setRunning(true)
    setError(null)
    setInfo(null)
    const productId = product.id
    try {
      const drafts = await api.reviewConops(conopsReviewContext(product, missions))
      const base = latest.current
      if (!mounted.current || base.id !== productId) return
      const created = challengesFromDrafts(drafts, base.conops.challenges ?? [])
      setChallenges([...(base.conops.challenges ?? []), ...created], base)
      setInfo(`${created.length} objection(s) : à trancher une à une avec l’exploitant.`)
    } catch (e) {
      if (mounted.current) setError(String(e))
    } finally {
      if (mounted.current) setRunning(false)
    }
  }

  const open = challenges.filter((ch) => challengeStatus(ch) === 'open').length
  return (
    <section className="actor-mission-section conops-review">
      <h3>Revue contradictoire</h3>
      <p className="conops-hint">
        Un concept qui n’a pas été attaqué n’a pas été testé. L’IA joue l’équipe rouge ; chaque objection se tranche : retenue (le concept ou un scénario
        change), acceptée comme risque (reprise au §8), ou écartée avec sa raison.
      </p>
      {!readOnly && (
        <div className="conops-scenarios-toolbar">
          <button type="button" className="primary" disabled={running || retainedScenarios(product.conops).length === 0} onClick={() => void review()}>
            {running ? 'Revue en cours…' : 'Lancer la revue contradictoire (IA)'}
          </button>
          <button type="button" onClick={() => setChallenges([...challenges, newChallenge(challenges)])}>
            + Objection
          </button>
        </div>
      )}
      {/* Bouton grisé sans explication (même retour que Scénariser) : on
          dit pourquoi, et où le débloquer. */}
      {!readOnly && retainedScenarios(product.conops).length === 0 && (
        <p className="conops-hint eprouver-why-disabled">
          La revue par l’IA attaque les scénarios retenus : il n’y en a pas encore. Écrivez-en un à l’étape 3, ou ajoutez une objection à la main.{' '}
          {onGoToStep && (
            <button type="button" className="conops-edit-link" onClick={() => onGoToStep('scenariser')}>
              Aller à l’étape 3, Scénariser
            </button>
          )}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {info && <p className="conops-hint">{info}</p>}
      {challenges.length === 0 ? (
        <p className="placeholder">Aucune objection relevée pour l’instant.</p>
      ) : (
        <p className="conops-hint">
          {challenges.length} objection(s), {open} à trancher.
        </p>
      )}
      {challenges.map((ch) => (
        <ChallengeCard key={ch.id} ch={ch} product={product} missions={missions} onChange={onChange} readOnly={readOnly} onConsult={onConsult} />
      ))}
    </section>
  )
}

// Une objection : la saisir, la trancher, la traiter par un nouveau
// scénario, l'écarter — et consulter le scénario qu'elle vise.
function ChallengeCard({
  ch,
  product,
  missions,
  onChange,
  readOnly,
  onConsult,
}: {
  ch: ConopsChallenge
  product: Product
  missions: Project[]
  onChange: (p: Product) => void
  readOnly: boolean
  onConsult?: (challengeId: string, scenarioId: string) => void
}) {
  const challenges = product.conops.challenges ?? []
  const setChallenges = (next: ConopsChallenge[]) => onChange({ ...product, conops: { ...product.conops, challenges: next } })
  const update = (patch: Partial<ConopsChallenge>) => setChallenges(challenges.map((x) => (x.id === ch.id ? { ...x, ...patch } : x)))
  const status = challengeStatus(ch)
  const targeted = targetedScenarios(ch, product)

  // La piste d'une objection devient un nouveau scénario à rédiger (étape
  // 3) ; elle est retenue avec ce scénario pour raison.
  function toScenario() {
    const sc = scenarioFromChallenge(ch, product, missions)
    onChange({
      ...product,
      conops: {
        ...product.conops,
        scenarios: [...product.conops.scenarios, sc],
        challenges: challenges.map((x) => (x.id === ch.id ? { ...x, status: 'retained', reason: `Traitée par le scénario ${sc.code} (étape 3).` } : x)),
      },
    })
  }

  return (
    <article className={`conops-challenge status-${status}`} data-challenge={ch.code}>
      <header className="hypothesis-head">
        <strong>{ch.code}</strong>
        <select
          aria-label={`Catégorie de ${ch.code}`}
          value={ch.category ?? ''}
          disabled={readOnly}
          onChange={(e) => update({ category: (e.target.value || undefined) as ChallengeCategory | undefined })}
        >
          <option value="">(catégorie)</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CHALLENGE_CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <input
          className="conops-challenge-target"
          aria-label={`Cible de ${ch.code}`}
          placeholder="SCN-…, HYP-… (vide : le concept)"
          value={ch.target ?? ''}
          disabled={readOnly}
          onChange={(e) => update({ target: e.target.value })}
        />
        <select aria-label={`Décision sur ${ch.code}`} value={status} disabled={readOnly} onChange={(e) => update({ status: e.target.value as ChallengeStatus })}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {CHALLENGE_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {onConsult &&
          targeted.map((sc) => (
            <button key={sc.id} type="button" onClick={() => onConsult(ch.id, sc.id)}>
              Consulter {sc.code}
            </button>
          ))}
        {!readOnly && (
          <button type="button" className="danger" onClick={() => setChallenges(challenges.filter((x) => x.id !== ch.id))}>
            Supprimer
          </button>
        )}
      </header>
      <input
        className="conops-challenge-title"
        aria-label={`Titre de ${ch.code}`}
        placeholder="L’objection, formulée comme un problème"
        value={ch.title ?? ''}
        disabled={readOnly}
        onChange={(e) => update({ title: e.target.value })}
      />
      <AutoGrowTextarea
        aria-label={`Argument de ${ch.code}`}
        placeholder="Pourquoi le concept ne tient pas ici (codes SCN, HYP)."
        value={ch.text ?? ''}
        disabled={readOnly}
        onChange={(e) => update({ text: e.target.value })}
      />
      {ch.suggestion && <p className="conops-hint">Piste : {ch.suggestion}</p>}
      <div className="conops-challenge-decision">
        <input
          aria-label={`Raison de la décision sur ${ch.code}`}
          placeholder={REASON_PLACEHOLDER[status]}
          value={ch.reason ?? ''}
          disabled={readOnly}
          onChange={(e) => update({ reason: e.target.value })}
        />
        {!readOnly && status === 'open' && (
          <button type="button" onClick={toScenario} title="Crée un scénario à rédiger à l’étape 3 et retient l’objection">
            Créer un nouveau scénario
          </button>
        )}
        {!readOnly && status !== 'discarded' && (
          <button type="button" title="L’objection ne tient pas : écartée, avec sa raison (annexe B)" onClick={() => update({ status: 'discarded' })}>
            Écarter l’objection
          </button>
        )}
      </div>
    </article>
  )
}
