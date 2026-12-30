import { useState } from 'react'
import type { ChallengeStatus, Product, ProductKpi, Project } from '../../api/types'
import { openChallenges } from './conopsChallenges'
import { kpiProblem } from './conopsChecklist'
import { actorRows, buildConops } from './conopsDocument'
import { fillHole, holeSpots, type HoleSpot } from './conopsEssentials'
import { countAiHoles } from './conopsText'
import { openComments } from './conopsReview'
import { ReviewCircuit } from './ReviewCircuit'
import { acceptProposals } from './aiQueue'
import { AI_KPI, AI_ROLE, nb } from './conopsShared'
import { absentDeciders, deciderGroups, misplacedDecisions } from './conopsSubstance'
import { coverageGaps, discardedScenarios, newStepId, orphanSteps, retainedScenarios, withoutOrphanSteps } from './conopsScenarios'
import { missingSheetFields } from './conopsIndicators'

// Lot H3 de l'audit « mission CONOPS » : ce que l'IA ne peut pas trancher
// à la place de l'équipe se règle ici, dans l'écran « Vérifier », sans
// passer par le mode Expert — trancher les objections, chiffrer les
// mesures d'efficacité, décrire les rôles qui manquent.

const DECISIONS: { status: Exclude<ChallengeStatus, 'open'>; label: string }[] = [
  { status: 'retained', label: 'Retenue — le concept change' },
  { status: 'risk', label: 'Acceptée comme risque' },
  { status: 'discarded', label: 'Écartée' },
]

// Lot I2 : une objection (« et si le réseau tombe ? ») se traite aussi par
// un scénario — l'IA en rédige la fiche — plutôt que d'être seulement
// acceptée comme risque.
export function ChallengeTriage({
  product,
  onChange,
  readOnly,
  onTreatByScenario,
}: {
  product: Product
  onChange: (p: Product) => void
  readOnly: boolean
  onTreatByScenario?: (challengeId: string) => void
}) {
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const open = openChallenges(product.conops)
  if (open.length === 0) return null
  const decide = (id: string, status: ChallengeStatus, reason: string) =>
    onChange({ ...product, conops: { ...product.conops, challenges: (product.conops.challenges ?? []).map((ch) => (ch.id === id ? { ...ch, status, reason } : ch)) } })
  return (
    <section id="express-review" className="express-panel" aria-label="Objections à trancher">
      <h4>Objections à trancher ({open.length})</h4>
      <p className="conops-hint">
        Pour chacune : la retenir (le concept change), l’accepter comme risque ou l’écarter — avec sa raison, qui figurera dans le document. Ou la traiter par
        un scénario : l’IA en rédige la fiche, en une seule fois pour les objections traitées d’affilée.
      </p>
      <ul>
        {open.map((ch) => {
          const reason = reasons[ch.id] ?? ch.reason ?? ''
          return (
            <li key={ch.id} data-challenge={ch.code}>
              <strong>
                {ch.code} — {ch.title?.trim() || 'objection'}
              </strong>
              {ch.text && <p>{ch.text}</p>}
              {ch.suggestion && <p className="conops-hint">Piste : {ch.suggestion}</p>}
              {!readOnly && (
                <>
                  <input
                    aria-label={`Raison — ${ch.code}`}
                    placeholder="Raison, ou ce qui change"
                    value={reason}
                    onChange={(e) => setReasons({ ...reasons, [ch.id]: e.target.value })}
                  />
                  <span className="ai-queue-actions">
                    {onTreatByScenario && (
                      <button type="button" className="btn-primary" title="Un scénario décrit ce qui se passe alors ; l’IA rédige sa fiche, à relire" onClick={() => onTreatByScenario(ch.id)}>
                        ✨ Traiter par un scénario{ch.category === 'failure' ? ' de panne' : ''}
                      </button>
                    )}
                    {DECISIONS.map((d) => (
                      <button key={d.status} type="button" disabled={!reason.trim()} title={reason.trim() ? undefined : 'Donnez d’abord la raison'} onClick={() => decide(ch.id, d.status, reason.trim())}>
                        {d.label}
                      </button>
                    ))}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const newKpi = (): ProductKpi => ({ id: `kpi_${crypto.randomUUID().slice(0, 8)}`, name: '' })

export function KpiFigures({ product, onChange, readOnly }: { product: Product; onChange: (p: Product) => void; readOnly: boolean }) {
  // Lot K2 : les lignes affichées à l'ouverture restent pendant la saisie —
  // la liste se recalculait à chaque frappe, et la ligne disparaissait au
  // premier chiffre tapé dans la cible (« 1 » de « 10 »).
  const [shown, setShown] = useState<Set<string>>(() => new Set(product.kpis.filter((k) => kpiProblem(k)).map((k) => k.id)))
  const toFill = product.kpis.filter((k) => shown.has(k.id) || kpiProblem(k))
  const remaining = product.kpis.filter((k) => kpiProblem(k)).length
  if (product.kpis.length > 0 && remaining === 0 && toFill.length === 0) return null
  // Chiffrer une mesure proposée par l'IA la fait sienne.
  const update = (id: string, patch: Partial<ProductKpi>) =>
    onChange({ ...product, kpis: product.kpis.map((k) => (k.id === id ? { ...k, ...patch } : k)), conops: acceptProposals(product.conops, [AI_KPI(id)]) })
  return (
    <section id="express-moe" className="express-panel" aria-label="Mesures d’efficacité">
      <h4>Mesures d’efficacité à chiffrer{remaining > 0 ? ` (${remaining})` : ' ✓'}</h4>
      <p className="conops-hint">
        La valeur de départ (mesurée aujourd’hui), la cible (ce que le produit doit atteindre) et pour quand. Un indicateur qualitatif se chiffre sur une
        échelle (note sur 5…).
      </p>
      {product.kpis.length === 0 && <p className="conops-hint">Aucune mesure : « Tout préparer par l’IA » en propose à partir du cadrage, ou ajoutez-en une.</p>}
      {toFill.length > 0 && (
        <table className="express-kpis">
          <thead>
            <tr>
              <th>Mesure</th>
              <th>Unité</th>
              <th>Départ</th>
              <th>Cible</th>
              <th>Échéance</th>
            </tr>
          </thead>
          <tbody>
            {toFill.map((k) => (
              <tr key={k.id} data-kpi={k.name} data-kpi-problem={kpiProblem(k) ?? 'ok'}>
                <td>
                  <input aria-label="Mesure" value={k.name} disabled={readOnly} onChange={(e) => update(k.id, { name: e.target.value })} />
                </td>
                <td>
                  <input aria-label={`Unité — ${k.name}`} value={k.unit ?? ''} disabled={readOnly} onChange={(e) => update(k.id, { unit: e.target.value })} />
                </td>
                <td>
                  <input aria-label={`Départ — ${k.name}`} value={k.baseline ?? ''} disabled={readOnly} onChange={(e) => update(k.id, { baseline: e.target.value })} />
                </td>
                <td>
                  <input aria-label={`Cible — ${k.name}`} value={k.target ?? ''} disabled={readOnly} onChange={(e) => update(k.id, { target: e.target.value })} />
                  {kpiProblem(k) === 'same' && <span className="conops-hint">égale au départ : aucun effet mesuré</span>}
                </td>
                <td>
                  <input
                    aria-label={`Échéance — ${k.name}`}
                    value={k.horizon ?? ''}
                    placeholder="ex. 6 mois après la mise en service"
                    disabled={readOnly}
                    onChange={(e) => update(k.id, { horizon: e.target.value || undefined })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!readOnly && (
        <button
          type="button"
          className="conops-edit-link"
          onClick={() => {
            const k = newKpi()
            setShown(new Set([...shown, k.id]))
            onChange({ ...product, kpis: [...product.kpis, k] })
          }}
        >
          + Ajouter une mesure
        </button>
      )}
    </section>
  )
}

export function ActorRoles({
  product,
  missions,
  readOnly,
  onSetRole,
}: {
  product: Product
  missions: Project[]
  readOnly: boolean
  onSetRole: (key: string, text: string) => Promise<void>
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const missing = actorRows(product, missions).filter((a) => !a.role.trim())
  if (missing.length === 0) return null
  async function save(key: string) {
    setError(null)
    try {
      await onSetRole(key, (drafts[key] ?? '').trim())
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  return (
    <section id="express-roles" className="express-panel" aria-label="Rôles des acteurs">
      <h4>Rôles à décrire ({nb(missing.length, 'acteur')})</h4>
      <p className="conops-hint">Une à deux phrases : ce que fait chacun dans les missions, ce qu’il décide.</p>
      <ul>
        {missing.map((a) => {
          const key = AI_ROLE(a.name)
          return (
            <li key={key} data-actor={a.name}>
              <label>
                <strong>{a.name}</strong> ({[...a.missions].join(', ')})
                <textarea aria-label={`Rôle — ${a.name}`} rows={2} disabled={readOnly} value={drafts[key] ?? ''} onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })} />
              </label>
              {!readOnly && (
                <button type="button" disabled={!(drafts[key] ?? '').trim()} onClick={() => void save(key)}>
                  Enregistrer le rôle
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  )
}

// Lot I2 : la case de la grille qui manque (nominal, ou panne/exception)
// se demande à l'IA d'ici — la même étape que « Tout préparer » — ou
// s'écrit à la main à l'étape 3.
// Lot K4 (2e audit qualité) : une fiche incomplète (déclencheur, qui
// décide quoi, résultat, critère de succès) se complète ici par l'IA — la
// même étape « fiches » que « Tout préparer » — sans passer par le mode
// Expert ; la raison d'une option écartée s'écrit à l'étape 3.
export function IncompleteSheets({
  product,
  readOnly,
  running,
  onPropose,
  onWrite,
}: {
  product: Product
  readOnly: boolean
  running: boolean
  onPropose: () => void
  onWrite: () => void
}) {
  const sheets = retainedScenarios(product.conops)
    .map((sc) => ({ sc, missing: missingSheetFields(sc) }))
    .filter((x) => x.missing.length > 0)
  const unexplained = discardedScenarios(product.conops).filter((sc) => !sc.discardReason?.trim())
  if (sheets.length === 0 && unexplained.length === 0) return null
  return (
    <section id="express-sheets" className="express-panel" aria-label="Fiches incomplètes">
      <h4>Fiches incomplètes ({sheets.length + unexplained.length})</h4>
      <ul>
        {sheets.map(({ sc, missing }) => (
          <li key={sc.id} data-sheet={sc.code}>
            {sc.code} « {sc.title?.trim() || 'sans titre'} » — manque : {missing.join(', ')}
          </li>
        ))}
        {unexplained.map((sc) => (
          <li key={sc.id} data-sheet={sc.code}>
            {sc.code} « {sc.title?.trim() || 'sans titre'} » — écarté sans sa raison
          </li>
        ))}
      </ul>
      {!readOnly && (
        <span className="ai-queue-actions">
          {sheets.length > 0 && (
            <button type="button" className="ai-action" disabled={running} onClick={onPropose}>
              {running ? 'L’IA travaille…' : '✨ Compléter les fiches par l’IA'}
            </button>
          )}
          <button type="button" onClick={onWrite}>
            Compléter à la main (étape 3)
          </button>
        </span>
      )}
    </section>
  )
}

// Lot K1 (2e audit qualité) : une étape dont l'activité a quitté la
// carte Cible s'affichait « ? : … » dans le document ; elle se retire ici
// d'un clic, ou se réécrit à l'étape 3.
export function OrphanSteps({ product, missions, onChange, readOnly, onWrite }: { product: Product; missions: Project[]; onChange: (p: Product) => void; readOnly: boolean; onWrite: () => void }) {
  const orphans = orphanSteps(product, missions)
  if (orphans.length === 0) return null
  const count = orphans.reduce((n, o) => n + o.stepIds.length, 0)
  return (
    <section id="express-orphans" className="express-panel" aria-label="Étapes sans activité">
      <h4>Étapes sans activité ({count})</h4>
      <p className="conops-hint">Leur activité a été retirée de la carte Cible : le document ne peut plus dire qui fait quoi à ces étapes.</p>
      <ul>
        {orphans.map((o) => (
          <li key={o.scenario.id} data-orphans={o.scenario.code}>
            {o.scenario.code} « {o.scenario.title?.trim() || 'sans titre'} » — {nb(o.stepIds.length, 'étape')}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <span className="ai-queue-actions">
          <button type="button" onClick={() => onChange({ ...product, conops: withoutOrphanSteps(product.conops, orphans) })}>
            Retirer ces étapes
          </button>
          <button type="button" onClick={onWrite}>
            Les réécrire (étape 3)
          </button>
        </span>
      )}
    </section>
  )
}

export function CoverageGaps({
  product,
  missions,
  readOnly,
  running,
  onPropose,
  onWrite,
}: {
  product: Product
  missions: Project[]
  readOnly: boolean
  running: boolean
  onPropose: () => void
  onWrite: () => void
}) {
  const gaps = coverageGaps(product, missions)
  if (gaps.length === 0) return null
  return (
    <section id="express-coverage" className="express-panel" aria-label="Cas à couvrir">
      <h4>Cas à couvrir ({gaps.length})</h4>
      <p className="conops-hint">Chaque mission a besoin de son déroulé nominal et d’au moins un cas où quelque chose tourne mal : une panne, une exception.</p>
      <ul>
        {gaps.map((g) => (
          <li key={`${g.mission.id}:${g.kind}`} data-gap={`${g.mission.name}:${g.kind}`}>
            « {g.mission.name} » — {g.kind === 'nominal' ? 'aucun déroulé nominal' : 'ni panne ni exception : que se passe-t-il quand un moyen manque ?'}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <span className="ai-queue-actions">
          <button type="button" className="ai-action" disabled={running} onClick={onPropose}>
            {running ? 'L’IA travaille…' : '✨ Proposer les scénarios manquants'}
          </button>
          <button type="button" onClick={onWrite}>
            Écrire à la main (étape 3)
          </button>
        </span>
      )}
    </section>
  )
}

// Lot I1 : un scénario dont le décideur n'agit pas dans sa mission
// (« Serveur » sans activité dans la Cible) se corrige ici, en choisissant
// parmi les acteurs qui y agissent ; si le vrai décideur n'a pas son
// activité, c'est la carte qu'il faut reprendre (mode Expert).
export function DecisionMakers({ product, missions, onChange, readOnly }: { product: Product; missions: Project[]; onChange: (p: Product) => void; readOnly: boolean }) {
  const [choice, setChoice] = useState<Record<string, string>>({})
  const groups = deciderGroups(misplacedDecisions(product, missions))
  // Lot K1 : le décideur agit dans la mission mais à aucune étape du scénario.
  const absent = absentDeciders(product, missions)
  if (groups.length === 0 && absent.length === 0) return null
  const count = groups.reduce((n, g) => n + g.scenarios.length, 0) + absent.length
  const settle = (scenarioId: string, value: string) => {
    const [kind, ref] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
    onChange({
      ...product,
      conops: {
        ...product.conops,
        scenarios: product.conops.scenarios.map((sc) =>
          sc.id !== scenarioId
            ? sc
            : kind === 'step'
              ? { ...sc, steps: [...sc.steps, { id: newStepId(), activityId: ref, decision: 'human' as const }] }
              : { ...sc, decisionPoint: { ...(sc.decisionPoint ?? {}), who: ref } },
        ),
      },
    })
  }
  const save = (scenarioIds: string[], who: string) =>
    onChange({
      ...product,
      conops: {
        ...product.conops,
        scenarios: product.conops.scenarios.map((sc) => (scenarioIds.includes(sc.id) ? { ...sc, decisionPoint: { ...(sc.decisionPoint ?? {}), who } } : sc)),
      },
    })
  return (
    <section id="express-deciders" className="express-panel" aria-label="Décideurs des scénarios">
      <h4>Qui décide ? ({nb(count, 'scénario')})</h4>
      <p className="conops-hint">Le décideur d’un scénario doit agir dans sa mission. S’il n’y a aucune activité, choisissez un acteur qui y agit, ou ajoutez-lui son activité sur la carte (mode Expert).</p>
      <ul>
        {groups.map((g) => {
          const codes = g.scenarios.map((sc) => sc.code).join(', ')
          return (
            <li key={g.key} data-decider={codes}>
              <p>
                <strong>{g.scenarios.map((sc) => `${sc.code} « ${sc.title?.trim() || 'sans titre'} »`).join(', ')}</strong> — « {g.who} » n’a aucune activité dans « {g.mission.name} »
              </p>
              <div className="express-inline-form">
                <select aria-label={`Qui décide — ${codes}`} disabled={readOnly} value={choice[g.key] ?? ''} onChange={(e) => setChoice({ ...choice, [g.key]: e.target.value })}>
                  <option value="">Choisir un acteur qui agit dans la mission…</option>
                  {g.actors.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
                {!readOnly && (
                  <button type="button" disabled={!choice[g.key]} onClick={() => save(g.scenarios.map((sc) => sc.id), choice[g.key])}>
                    {g.scenarios.length > 1 ? `Remplacer dans les ${g.scenarios.length} scénarios` : 'Enregistrer'}
                  </button>
                )}
              </div>
            </li>
          )
        })}
        {absent.map((d) => {
          const key = `absent:${d.scenario.id}`
          return (
            <li key={key} data-decider-absent={d.scenario.code}>
              <p>
                <strong>
                  {d.scenario.code} « {d.scenario.title?.trim() || 'sans titre'} »
                </strong>{' '}
                — « {d.who} » décide mais n’intervient à aucune étape du scénario
              </p>
              <div className="express-inline-form">
                <select aria-label={`Décision sans étape — ${d.scenario.code}`} disabled={readOnly} value={choice[key] ?? ''} onChange={(e) => setChoice({ ...choice, [key]: e.target.value })}>
                  <option value="">Choisir…</option>
                  {d.activities.length > 0 && (
                    <optgroup label={`Ajouter son étape (${d.who})`}>
                      {d.activities.map((a) => (
                        <option key={a.id} value={`step:${a.id}`}>
                          {a.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {d.stepActors.length > 0 && (
                    <optgroup label="Ou confier la décision à">
                      {d.stepActors.map((a) => (
                        <option key={a} value={`who:${a}`}>
                          {a}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {!readOnly && (
                  <button type="button" disabled={!choice[key]} onClick={() => settle(d.scenario.id, choice[key])}>
                    Enregistrer
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Mesure finale des lots H : un trou laissé par l'IA dans un texte déjà
// validé se comble ici, là où il est — sans le mode Expert.
export function HolesToFill({
  product,
  missions,
  onChange,
  readOnly,
  onSetRole,
}: {
  product: Product
  missions: Project[]
  onChange: (p: Product) => void
  readOnly: boolean
  onSetRole: (key: string, text: string) => Promise<void>
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const spots = holeSpots(product, missions)
  if (spots.length === 0) return null
  async function save(spot: HoleSpot) {
    const text = (drafts[spot.id] ?? spot.text).trim()
    if (spot.where.kind === 'role') await onSetRole(spot.where.key, text)
    else onChange(fillHole(product, spot, text))
    setDrafts(({ [spot.id]: _done, ...rest }) => rest)
  }
  return (
    <section id="express-holes" className="express-panel" aria-label="Trous à combler">
      <h4>Trous à combler ({spots.length})</h4>
      <p className="conops-hint">Là où l’IA n’avait pas l’information : remplacez « [à chiffrer] », « [à préciser] » ou « (à vérifier) » par la vraie valeur, ou retirez la phrase.</p>
      <ul>
        {spots.map((spot) => {
          const value = drafts[spot.id] ?? spot.text
          return (
            <li key={spot.id} data-hole={spot.id}>
              <label>
                <strong>{spot.label}</strong>
                <textarea aria-label={`Trou — ${spot.label}`} rows={2} disabled={readOnly} value={value} onChange={(e) => setDrafts({ ...drafts, [spot.id]: e.target.value })} />
              </label>
              {!readOnly && (
                <button type="button" disabled={countAiHoles(value) > 0} title={countAiHoles(value) > 0 ? 'Le texte contient encore un trou' : undefined} onClick={() => void save(spot)}>
                  Enregistrer
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Les commentaires de relecture en suspens (relecteur IA, lecture du brief,
// relecteurs humains), traités sur place.
export function OpenComments({ product, missions, onChange, readOnly }: { product: Product; missions: Project[]; onChange: (p: Product) => void; readOnly: boolean }) {
  const open = openComments(product.conops.comments)
  if (open.length === 0) return null
  const sections = new Map(buildConops(product, missions, { document: true }).sections.map((s) => [s.id, `§${s.number} ${s.title}`]))
  const resolve = (id: string) => onChange({ ...product, conops: { ...product.conops, comments: (product.conops.comments ?? []).map((c) => (c.id === id ? { ...c, resolved: true } : c)) } })
  return (
    <section id="express-comments" className="express-panel" aria-label="Commentaires en suspens">
      <h4>Commentaires en suspens ({open.length})</h4>
      <ul>
        {open.map((c) => (
          <li key={c.id} data-comment={c.id}>
            <strong>{c.author ?? 'Relecteur'}</strong> — {sections.get(c.sectionId) ?? c.sectionId}
            <p>{c.text}</p>
            {!readOnly && (
              <button type="button" onClick={() => resolve(c.id)}>
                Marquer comme traité
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

// Relecture et validation (annexe C) : la dernière marche, dans le même écran.
export function ApprovalCircuit({ product, onChange, readOnly }: { product: Product; onChange: (p: Product) => void; readOnly: boolean }) {
  return (
    <section id="express-approval" className="express-panel" aria-label="Relecture et validation">
      <h4>Relecture et validation</h4>
      <p className="conops-hint">Nommez l’exploitant (et, s’ils sont sollicités, la maîtrise d’ouvrage et la maîtrise d’œuvre), soumettez en relecture, recueillez les avis, puis validez.</p>
      <ReviewCircuit product={product} onChange={onChange} readOnly={readOnly} />
    </section>
  )
}
