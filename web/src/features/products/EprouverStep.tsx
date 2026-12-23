import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ChallengeCategory, ChallengeStatus, ConopsChallenge, Product, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { ScenarioMapFigure } from './ConopsScenarios'
import {
  CHALLENGE_CATEGORY_LABEL,
  CHALLENGE_STATUS_LABEL,
  challengesFromDrafts,
  challengeStatus,
  conopsReviewContext,
  newChallenge,
  retainedScenarios,
  scenarioFromChallenge,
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
export function EprouverStep({
  product,
  missions,
  onChange,
  readOnly,
}: {
  product: Product
  missions: Project[] | null
  onChange: (product: Product) => void
  readOnly: boolean
}) {
  const scenarios = retainedScenarios(product.conops)
  // Carte d'un scénario affichée sur place (on reste dans l'étape).
  const [mapId, setMapId] = useState<string | null>(null)
  return (
    <div className="journey-step-body eprouver">
      {missions && <ChallengesPanel product={product} missions={missions} onChange={onChange} readOnly={readOnly} />}
      <section className="actor-mission-section">
        <h3>Relire les scénarios sur la carte</h3>
        {scenarios.length === 0 ? (
          <p className="placeholder">Aucun scénario : créez-en à l’étape 3 (Scénariser).</p>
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

function ChallengesPanel({ product, missions, onChange, readOnly }: { product: Product; missions: Project[]; onChange: (p: Product) => void; readOnly: boolean }) {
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
  const update = (id: string, patch: Partial<ConopsChallenge>) => setChallenges(challenges.map((ch) => (ch.id === id ? { ...ch, ...patch } : ch)))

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

  // La piste d'une objection devient un scénario à rédiger (étape 3) ; elle
  // est retenue avec ce scénario pour raison.
  function toScenario(ch: ConopsChallenge) {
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
      {error && <p className="error">{error}</p>}
      {info && <p className="conops-hint">{info}</p>}
      {challenges.length === 0 ? (
        <p className="placeholder">Aucune objection relevée pour l’instant.</p>
      ) : (
        <p className="conops-hint">
          {challenges.length} objection(s), {open} à trancher.
        </p>
      )}
      {challenges.map((ch) => {
        const status = challengeStatus(ch)
        return (
          <article key={ch.id} className={`conops-challenge status-${status}`} data-challenge={ch.code}>
            <header className="hypothesis-head">
              <strong>{ch.code}</strong>
              <select
                aria-label={`Catégorie de ${ch.code}`}
                value={ch.category ?? ''}
                disabled={readOnly}
                onChange={(e) => update(ch.id, { category: (e.target.value || undefined) as ChallengeCategory | undefined })}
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
                onChange={(e) => update(ch.id, { target: e.target.value })}
              />
              <select aria-label={`Décision sur ${ch.code}`} value={status} disabled={readOnly} onChange={(e) => update(ch.id, { status: e.target.value as ChallengeStatus })}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {CHALLENGE_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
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
              onChange={(e) => update(ch.id, { title: e.target.value })}
            />
            <AutoGrowTextarea
              aria-label={`Argument de ${ch.code}`}
              placeholder="Pourquoi le concept ne tient pas ici (codes SCN, HYP)."
              value={ch.text ?? ''}
              disabled={readOnly}
              onChange={(e) => update(ch.id, { text: e.target.value })}
            />
            {ch.suggestion && <p className="conops-hint">Piste : {ch.suggestion}</p>}
            <div className="conops-challenge-decision">
              <input
                aria-label={`Raison de la décision sur ${ch.code}`}
                placeholder={REASON_PLACEHOLDER[status]}
                value={ch.reason ?? ''}
                disabled={readOnly}
                onChange={(e) => update(ch.id, { reason: e.target.value })}
              />
              {!readOnly && status === 'open' && (
                <button type="button" onClick={() => toScenario(ch)} title="Crée un scénario à rédiger à l’étape 3 et retient l’objection">
                  Traiter par un scénario
                </button>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}
