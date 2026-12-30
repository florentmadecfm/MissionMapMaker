import { useState } from 'react'
import type { ConopsHypothesis, ConopsRisk, HypothesisStatus, Product, ProductConops } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { withEdit } from './conopsDraft'
import { AiPendingBadge } from './AiPendingBadge'
import { newRisk, statedRisks } from './conopsRisks'
import { HYPOTHESIS_STATUS_LABEL, hypothesisStatus, newHypothesis, statedHypotheses } from './conops'

interface Props {
  product: Product
  onChange: (product: Product) => void
  readOnly?: boolean
}

const STATUSES: HypothesisStatus[] = ['to_check', 'verified', 'fallen']

// Étape 1 — Cadrer › Cadrage du CONOPS (refonte ergonomique) : une vue
// d'ensemble — indicateurs, problème, périmètre (exclusions, limitations),
// hypothèses en tableau (état modifiable sur place), risques — puis la
// fiche d'une hypothèse (énoncé, risque, vérification, scénario de
// rechange). Saisi ici et nulle part ailleurs : le document (étape 5) le
// reprend en lecture.
export function CadragePanel({ product, onChange, readOnly = false }: Props) {
  const [openId, setOpenId] = useState<string | null>(null)
  const conops = product.conops
  // Lot G1 : une saisie fait sienne une proposition de l'IA.
  const update = (patch: Partial<ProductConops>) => onChange({ ...product, conops: withEdit(conops, patch) })
  const badge = (field: string) => <AiPendingBadge product={product} field={field} onChange={onChange} readOnly={readOnly} />
  // Lot G3 : modifier une hypothèse proposée par l'IA la fait sienne.
  const updateHypothesis = (id: string, patch: Partial<ConopsHypothesis>) =>
    onChange({
      ...product,
      conops: {
        ...conops,
        hypotheses: conops.hypotheses.map((h) => (h.id === id ? { ...h, ...patch } : h)),
        ...(conops.aiPending?.includes(`hypothesis:${id}`) ? { aiPending: conops.aiPending.filter((k) => k !== `hypothesis:${id}`) } : {}),
      },
    })
  const scenarioCode = (id?: string) => conops.scenarios.find((sc) => sc.id === id)?.code
  // Lot K5 : le risque ajouté reçoit le focus ; le modifier le fait sien
  // s'il venait de l'IA (withEdit).
  const [addedRisk, setAddedRisk] = useState<string | null>(null)
  const updateRisk = (id: string, patch: Partial<ConopsRisk>) => update({ risks: conops.risks.map((r) => (r.id === id ? { ...r, ...patch } : r)) })

  const open = openId ? conops.hypotheses.find((h) => h.id === openId) : undefined
  if (open) {
    return (
      <div className="cadrage conops">
        <HypothesisPage
          h={open}
          product={product}
          readOnly={readOnly}
          onBack={() => setOpenId(null)}
          onChange={(patch) => updateHypothesis(open.id, patch)}
          onDelete={() => {
            update({ hypotheses: conops.hypotheses.filter((x) => x.id !== open.id) })
            setOpenId(null)
          }}
        />
      </div>
    )
  }

  const stated = statedHypotheses(conops)
  const verified = stated.filter((h) => hypothesisStatus(h) === 'verified').length
  const fallen = stated.filter((h) => hypothesisStatus(h) === 'fallen').length
  const risks = statedRisks(conops).length + stated.filter((h) => h.risk?.trim()).length
  return (
    <div className="cadrage conops cadrage-overview">
      <div className="scenario-indicators" aria-label="Indicateurs du cadrage">
        <Tile label="Problème à résoudre" value={conops.problem?.trim() ? 'Posé' : 'À poser'} detail="du point de vue de l’exploitant" ok={Boolean(conops.problem?.trim())} />
        <Tile
          label="Hypothèses"
          value={String(stated.length)}
          detail={`${verified} vérifiée(s)${fallen > 0 ? ` · ${fallen} tombée(s)` : ''} · 3 à 7 conseillées`}
          ok={stated.length > 0 && fallen === 0}
        />
        <Tile label="Risques identifiés" value={String(risks)} detail="dont ceux des hypothèses" ok={risks > 0} />
        <Tile
          label="Périmètre"
          value={conops.exclusions?.trim() || conops.limitations?.trim() ? 'Borné' : 'À borner'}
          detail="exclusions et limitations"
          ok={Boolean(conops.exclusions?.trim() || conops.limitations?.trim())}
        />
      </div>

      <section className="cadrage-block">
        <h4>Problème à résoudre</h4>
        <AutoGrowTextarea
          aria-label="Problème à résoudre"
          value={conops.problem ?? ''}
          disabled={readOnly}
          placeholder="Du point de vue de l’exploitant, sans solution technique. Ex. De nuit, à la suite d’une alarme, l’opérateur de garde doit confirmer ou lever le doute sans envoyer personne en zone dangereuse."
          onChange={(e) => update({ problem: e.target.value })}
        />
      {badge('problem')}
      </section>

      <div className="cadrage-pair">
        <section className="cadrage-block">
          <h4>Exclusions</h4>
          <AutoGrowTextarea
            aria-label="Exclusions"
            value={conops.exclusions ?? ''}
            disabled={readOnly}
            placeholder="Ce que le produit ne fera pas, même plus tard."
            onChange={(e) => update({ exclusions: e.target.value })}
          />
        {badge('exclusions')}
        </section>
        <section className="cadrage-block">
          <h4>Limitations</h4>
          <AutoGrowTextarea
            aria-label="Limitations"
            value={conops.limitations ?? ''}
            disabled={readOnly}
            placeholder="Ce que le concept subit ou s’interdit : réglementation, budget, délais, compétences disponibles…"
            onChange={(e) => update({ limitations: e.target.value })}
          />
        {badge('limitations')}
        </section>
      </div>

      {/* Lot D — justification du changement (IEEE 1362 §4), reprise au
          §2 du document : pourquoi changer, dans quel ordre, et ce qu'on
          ne change pas. */}
      <section className="cadrage-block cadrage-justification">
        <h4>Justification du changement</h4>
        <div className="cadrage-justification-fields">
          <label>
            <span>Pourquoi changer</span>
            <AutoGrowTextarea
              aria-label="Pourquoi changer"
              value={conops.changeReasons ?? ''}
              disabled={readOnly}
              placeholder="Les manques de la situation actuelle qui rendent le changement nécessaire, et ce qu’ils coûtent."
              onChange={(e) => update({ changeReasons: e.target.value })}
            />
          {badge('changeReasons')}
          </label>
          <label>
            <span>Priorités entre les changements</span>
            <AutoGrowTextarea
              aria-label="Priorités entre les changements"
              value={conops.changePriorities ?? ''}
              disabled={readOnly}
              placeholder="Ce qui doit changer d’abord, et pourquoi (souvent : la première version du produit)."
              onChange={(e) => update({ changePriorities: e.target.value })}
            />
          {badge('changePriorities')}
          </label>
          <label>
            <span>Envisagés mais non retenus</span>
            <AutoGrowTextarea
              aria-label="Changements envisagés mais non retenus"
              value={conops.changesNotRetained ?? ''}
              disabled={readOnly}
              placeholder="Ce qu’on aurait pu changer et qu’on ne change pas, avec la raison."
              onChange={(e) => update({ changesNotRetained: e.target.value })}
            />
          {badge('changesNotRetained')}
          </label>
        </div>
      </section>

      <section className="cadrage-block cadrage-hypotheses">
        <h4>Hypothèses ({conops.hypotheses.length})</h4>
        <p className="conops-hint">
          Peu d’hypothèses (3 à 7), chacune liée au risque qu’elle fait courir si elle est fausse, à un moyen de la vérifier et, si possible, à un
          scénario de rechange. Une hypothèse tombée signale que le CONOPS est à réviser.
        </p>
        {conops.hypotheses.length > 0 && (
          <div className="conops-table-wrap">
            <table className="conops-table hypotheses-table">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Hypothèse</th>
                  <th scope="col">État</th>
                  <th scope="col">Risque si elle est fausse</th>
                  <th scope="col">Vérification</th>
                  <th scope="col">Rechange</th>
                  <th scope="col">
                    <span className="visually-hidden">Ouvrir</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {conops.hypotheses.map((h) => {
                  const status = hypothesisStatus(h)
                  return (
                    <tr key={h.id} className={`status-${status}`} data-hypothesis={h.code}>
                      <td>
                        <strong>{h.code}</strong>
                      </td>
                      <td>{h.text?.trim() || <span className="conops-missing">à énoncer</span>}</td>
                      <td>
                        <select
                          aria-label={`État de ${h.code}`}
                          value={status}
                          disabled={readOnly}
                          onChange={(e) => updateHypothesis(h.id, { status: e.target.value as HypothesisStatus })}
                        >
                          {STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {HYPOTHESIS_STATUS_LABEL[st]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{h.risk?.trim() || <span className="conops-missing">?</span>}</td>
                      <td>{h.verification?.trim() || <span className="conops-missing">?</span>}</td>
                      <td>{scenarioCode(h.scenarioId) ?? '—'}</td>
                      <td>
                        <button type="button" onClick={() => setOpenId(h.id)}>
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
        {!readOnly && (
          <button
            type="button"
            className="hypothesis-add"
            onClick={() => {
              const h = newHypothesis(conops.hypotheses)
              update({ hypotheses: [...conops.hypotheses, h] })
              setOpenId(h.id)
            }}
          >
            + Ajouter une hypothèse
          </button>
        )}
      </section>

      {/* Lot K5 du 2e audit qualité : un risque dit ce qui peut arriver,
          ce que cela coûte et la parade — saisi sur place, en tableau. */}
      <section className="cadrage-block cadrage-risks">
        <h4>Autres risques ({statedRisks(conops).length})</h4>
        <p className="conops-hint">
          Les risques qui ne tiennent pas à une hypothèse : ce qui peut arriver, ce que cela coûte s’il survient, et la parade — comment on le
          prévient ou on s’en remet.
        </p>
        {conops.risks.length > 0 && (
          <div className="conops-table-wrap">
            <table className="conops-table risks-table">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Risque</th>
                  <th scope="col">Conséquence s’il survient</th>
                  <th scope="col">Parade</th>
                  <th scope="col">
                    <span className="visually-hidden">Retirer</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {conops.risks.map((r) => (
                  <tr key={r.id} data-risk={r.code}>
                    <td>
                      <strong>{r.code}</strong>
                    </td>
                    <td>
                      <AutoGrowTextarea
                        aria-label={`Risque ${r.code}`}
                        value={r.text ?? ''}
                        disabled={readOnly}
                        autoFocus={r.id === addedRisk}
                        placeholder="Ce qui peut arriver"
                        onChange={(e) => updateRisk(r.id, { text: e.target.value })}
                      />
                    </td>
                    <td>
                      <AutoGrowTextarea
                        aria-label={`Conséquence de ${r.code}`}
                        value={r.effect ?? ''}
                        disabled={readOnly}
                        placeholder="Ce que cela coûte s’il survient"
                        onChange={(e) => updateRisk(r.id, { effect: e.target.value })}
                      />
                    </td>
                    <td>
                      <AutoGrowTextarea
                        aria-label={`Parade de ${r.code}`}
                        value={r.mitigation ?? ''}
                        disabled={readOnly}
                        placeholder="Prévention, ou repli s’il survient"
                        onChange={(e) => updateRisk(r.id, { mitigation: e.target.value })}
                      />
                    </td>
                    <td>
                      {!readOnly && (
                        <button type="button" className="danger" aria-label={`Retirer ${r.code}`} onClick={() => update({ risks: conops.risks.filter((x) => x.id !== r.id) })}>
                          retirer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!readOnly && (
          <button
            type="button"
            className="hypothesis-add"
            onClick={() => {
              const r = newRisk(conops.risks)
              update({ risks: [...conops.risks, r] })
              setAddedRisk(r.id)
            }}
          >
            + Ajouter un risque
          </button>
        )}
        {badge('risks')}
      </section>
    </div>
  )
}

function Tile({ label, value, detail, ok }: { label: string; value: string; detail: string; ok: boolean }) {
  return (
    <div className={`scenario-indicator${ok ? ' ok' : ''}`}>
      <span className="scenario-indicator-value">{value}</span>
      <span className="scenario-indicator-label">{label}</span>
      <small>{detail}</small>
    </div>
  )
}

// Fiche d'une hypothèse : énoncé, état, risque si elle est fausse, moyen de
// la vérifier, scénario de rechange.
function HypothesisPage({
  h,
  product,
  readOnly,
  onBack,
  onChange,
  onDelete,
}: {
  h: ConopsHypothesis
  product: Product
  readOnly: boolean
  onBack: () => void
  onChange: (patch: Partial<ConopsHypothesis>) => void
  onDelete: () => void
}) {
  const status = hypothesisStatus(h)
  return (
    <article className={`hypothesis-page hypothesis-card status-${status}`} data-hypothesis={h.code}>
      <nav className="scenario-page-nav">
        <button type="button" onClick={onBack}>
          ← Toutes les hypothèses
        </button>
      </nav>
      <header className="hypothesis-head">
        <strong>{h.code}</strong>
        <select aria-label={`État de ${h.code}`} value={status} disabled={readOnly} onChange={(e) => onChange({ status: e.target.value as HypothesisStatus })}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {HYPOTHESIS_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {!readOnly && (
          <button type="button" className="danger" onClick={onDelete}>
            Supprimer
          </button>
        )}
      </header>
      <label className="conops-field">
        <span>Énoncé</span>
        <AutoGrowTextarea
          aria-label={`Énoncé de ${h.code}`}
          value={h.text ?? ''}
          disabled={readOnly}
          placeholder="On tient pour vrai que… (ex. le Wi-Fi couvre toute la salle)."
          onChange={(e) => onChange({ text: e.target.value })}
        />
      </label>
      <div className="hypothesis-grid">
        <label>
          <small>Risque si elle est fausse</small>
          <input
            aria-label={`Risque de ${h.code}`}
            value={h.risk ?? ''}
            disabled={readOnly}
            placeholder="Ex. commandes perdues en bout de salle"
            onChange={(e) => onChange({ risk: e.target.value })}
          />
        </label>
        <label>
          <small>Comment la vérifier</small>
          <input
            aria-label={`Vérification de ${h.code}`}
            value={h.verification ?? ''}
            disabled={readOnly}
            placeholder="Ex. relevé de couverture sur site"
            onChange={(e) => onChange({ verification: e.target.value })}
          />
        </label>
        <label>
          <small>Scénario de rechange</small>
          <select
            aria-label={`Scénario de rechange de ${h.code}`}
            value={h.scenarioId ?? ''}
            disabled={readOnly}
            onChange={(e) => onChange({ scenarioId: e.target.value || undefined })}
          >
            <option value="">— aucun —</option>
            {product.conops.scenarios.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.code} {sc.title?.trim() || '(sans titre)'}
              </option>
            ))}
          </select>
        </label>
      </div>
      {status === 'fallen' && (
        <p className="conops-alert">
          ⚠ Hypothèse tombée : le CONOPS est à réviser{h.scenarioId ? ', en partant de son scénario de rechange' : ''}. Reformulez-la ou retirez-la une
          fois le concept revu.
        </p>
      )}
    </article>
  )
}
