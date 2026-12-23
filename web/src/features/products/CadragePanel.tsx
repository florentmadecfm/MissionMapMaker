import type { ConopsHypothesis, HypothesisStatus, Product, ProductConops } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { LinesTextarea } from '../../components/LinesTextarea'
import { HYPOTHESIS_STATUS_LABEL, hypothesisStatus, newHypothesis } from './conops'

interface Props {
  product: Product
  onChange: (product: Product) => void
  readOnly?: boolean
}

const STATUSES: HypothesisStatus[] = ['to_check', 'verified', 'fallen']

// Étape 1 — Cadrer : ce que le CONOPS tient pour vrai et ce qu'il
// s'interdit (problème à résoudre, exclusions, limitations, hypothèses
// qualifiées, risques), saisi ici et nulle part ailleurs — le document
// (étape 5) le reprend en lecture.
export function CadragePanel({ product, onChange, readOnly = false }: Props) {
  const conops = product.conops
  const update = (patch: Partial<ProductConops>) => onChange({ ...product, conops: { ...conops, ...patch } })
  const updateHypothesis = (id: string, patch: Partial<ConopsHypothesis>) =>
    update({ hypotheses: conops.hypotheses.map((h) => (h.id === id ? { ...h, ...patch } : h)) })
  return (
    <section className="actor-mission-section cadrage conops">
      <h3>Cadrage du CONOPS</h3>
      <label className="conops-field">
        <span>Problème à résoudre</span>
        <AutoGrowTextarea
          value={conops.problem ?? ''}
          disabled={readOnly}
          placeholder="Du point de vue de l’exploitant, sans solution technique. Ex. De nuit, à la suite d’une alarme, l’opérateur de garde doit confirmer ou lever le doute sans envoyer personne en zone dangereuse."
          onChange={(e) => update({ problem: e.target.value })}
        />
      </label>
      <label className="conops-field">
        <span>Exclusions</span>
        <AutoGrowTextarea
          value={conops.exclusions ?? ''}
          disabled={readOnly}
          placeholder="Ce que le produit ne fera pas, même plus tard."
          onChange={(e) => update({ exclusions: e.target.value })}
        />
      </label>
      <label className="conops-field">
        <span>Limitations</span>
        <AutoGrowTextarea
          value={conops.limitations ?? ''}
          disabled={readOnly}
          placeholder="Ce que le concept subit ou s’interdit : réglementation, budget, délais, compétences disponibles…"
          onChange={(e) => update({ limitations: e.target.value })}
        />
      </label>

      <div className="conops-field cadrage-hypotheses">
        <span>Hypothèses</span>
        <p className="conops-hint">
          Peu d’hypothèses (3 à 7), chacune liée au risque qu’elle fait courir si elle est fausse, à un moyen de la vérifier et, si possible, à un
          scénario de rechange (étape 3). Une hypothèse tombée signale que le CONOPS est à réviser.
        </p>
        {conops.hypotheses.map((h) => {
          const status = hypothesisStatus(h)
          return (
            <article key={h.id} className={`hypothesis-card status-${status}`} data-hypothesis={h.code}>
              <header className="hypothesis-head">
                <strong>{h.code}</strong>
                <select
                  aria-label={`État de ${h.code}`}
                  value={status}
                  disabled={readOnly}
                  onChange={(e) => updateHypothesis(h.id, { status: e.target.value as HypothesisStatus })}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {HYPOTHESIS_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="danger"
                  disabled={readOnly}
                  onClick={() => update({ hypotheses: conops.hypotheses.filter((x) => x.id !== h.id) })}
                >
                  Supprimer
                </button>
              </header>
              <AutoGrowTextarea
                aria-label={`Énoncé de ${h.code}`}
                value={h.text ?? ''}
                disabled={readOnly}
                placeholder="On tient pour vrai que… (ex. le Wi-Fi couvre toute la salle)."
                onChange={(e) => updateHypothesis(h.id, { text: e.target.value })}
              />
              <div className="hypothesis-grid">
                <label>
                  <small>Risque si elle est fausse</small>
                  <input
                    aria-label={`Risque de ${h.code}`}
                    value={h.risk ?? ''}
                    disabled={readOnly}
                    placeholder="Ex. commandes perdues en bout de salle"
                    onChange={(e) => updateHypothesis(h.id, { risk: e.target.value })}
                  />
                </label>
                <label>
                  <small>Comment la vérifier</small>
                  <input
                    aria-label={`Vérification de ${h.code}`}
                    value={h.verification ?? ''}
                    disabled={readOnly}
                    placeholder="Ex. relevé de couverture sur site"
                    onChange={(e) => updateHypothesis(h.id, { verification: e.target.value })}
                  />
                </label>
                <label>
                  <small>Scénario de rechange</small>
                  <select
                    aria-label={`Scénario de rechange de ${h.code}`}
                    value={h.scenarioId ?? ''}
                    disabled={readOnly}
                    onChange={(e) => updateHypothesis(h.id, { scenarioId: e.target.value || undefined })}
                  >
                    <option value="">— aucun —</option>
                    {conops.scenarios.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.code} {sc.title?.trim() || '(sans titre)'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {status === 'fallen' && (
                <p className="conops-alert">
                  ⚠ Hypothèse tombée : le CONOPS est à réviser{h.scenarioId ? ', en partant de son scénario de rechange' : ''}. Reformulez-la ou
                  retirez-la une fois le concept revu.
                </p>
              )}
            </article>
          )
        })}
        {!readOnly && (
          <button type="button" className="hypothesis-add" onClick={() => update({ hypotheses: [...conops.hypotheses, newHypothesis(conops.hypotheses)] })}>
            + Ajouter une hypothèse
          </button>
        )}
      </div>

      <div className="conops-field">
        <span>Risques</span>
        <LinesTextarea
          value={conops.risks}
          onChange={(next) => update({ risks: next })}
          placeholder="Risques non liés à une hypothèse, un par ligne (ex. refus du personnel de saisir sur tablette)."
          aria-label="Risques"
        />
      </div>
    </section>
  )
}
