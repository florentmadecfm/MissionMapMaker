import { useState } from 'react'
import type { Product, ReviewDecision, ReviewRole } from '../../api/types'
import {
  allApproved,
  canSubmit,
  changesRequested,
  DECISION_LABEL_REVIEW,
  recordDecision,
  reviewOf,
  ROLE_LABEL,
  STATUS_LABEL,
  submitForReview,
} from './conopsReview'

const today = () => new Date().toISOString().slice(0, 10)

// Lot E1 de l'audit : circuit de relecture du CONOPS (annexe C), avant
// la validation par l'exploitant. Brouillon : on nomme un relecteur par
// rôle (l'exploitant au moins) ; En relecture : chacun donne son avis ;
// tous d'accord : l'exploitant valide (et fige une version, plus bas).
export function ReviewCircuit({ product, onChange, readOnly }: { product: Product; onChange: (p: Product) => void; readOnly: boolean }) {
  const review = reviewOf(product.conops)
  const status = review.status ?? 'draft'
  const set = (next: typeof review, extra: Partial<Product['conops']> = {}) => onChange({ ...product, conops: { ...product.conops, review: next, ...extra } })
  const [comments, setComments] = useState<Partial<Record<ReviewRole, string>>>({})
  const approved = allApproved(review)
  const changes = changesRequested(review)

  const decide = (role: ReviewRole, decision: ReviewDecision) => {
    set(recordDecision(review, role, decision, comments[role] ?? '', today()))
    setComments((c) => ({ ...c, [role]: '' }))
  }
  const validate = () => {
    const exploitant = review.reviewers.find((r) => r.role === 'exploitant')?.name?.trim()
    set({ ...review, status: 'validated' }, { validatedBy: product.conops.validatedBy?.trim() || exploitant, validatedAt: product.conops.validatedAt || today() })
  }

  return (
    <div className="review-circuit" data-status={status}>
      <p className="review-status">
        Circuit de relecture : <strong>{STATUS_LABEL[status]}</strong>
        {status === 'in_review' && review.submittedAt && ` depuis le ${new Date(review.submittedAt).toLocaleDateString('fr-FR')}`}
      </p>
      <table className="conops-table review-table">
        <thead>
          <tr>
            <th scope="col">Rôle</th>
            <th scope="col">Relecteur</th>
            <th scope="col">Avis</th>
          </tr>
        </thead>
        <tbody>
          {review.reviewers.map((r) => (
            <tr key={r.role} data-role={r.role}>
              <td>{ROLE_LABEL[r.role]}</td>
              <td>
                {status === 'draft' && !readOnly ? (
                  <input
                    aria-label={`Relecteur — ${ROLE_LABEL[r.role]}`}
                    placeholder={r.role === 'exploitant' ? 'Nom et fonction (obligatoire)' : 'Nom et fonction (facultatif)'}
                    value={r.name ?? ''}
                    onChange={(e) => set({ ...review, reviewers: review.reviewers.map((x) => (x.role === r.role ? { ...x, name: e.target.value } : x)) })}
                  />
                ) : (
                  r.name?.trim() || <span className="conops-hint">non sollicité</span>
                )}
              </td>
              <td>
                {r.decision && r.decision !== 'pending' ? (
                  <span className={`review-decision ${r.decision}`}>
                    {DECISION_LABEL_REVIEW[r.decision]}
                    {r.at && ` — le ${new Date(r.at).toLocaleDateString('fr-FR')}`}
                    {r.comment && ` : ${r.comment}`}
                  </span>
                ) : status === 'in_review' && r.name?.trim() && !readOnly ? (
                  <span className="review-decide">
                    <input
                      aria-label={`Commentaire de l’avis — ${ROLE_LABEL[r.role]}`}
                      placeholder="Commentaire (facultatif)"
                      value={comments[r.role] ?? ''}
                      onChange={(e) => setComments((c) => ({ ...c, [r.role]: e.target.value }))}
                    />
                    <button type="button" onClick={() => decide(r.role, 'approved')}>
                      Approuve
                    </button>
                    <button type="button" className="danger" onClick={() => decide(r.role, 'changes')}>
                      Demande des modifications
                    </button>
                  </span>
                ) : (
                  <span className="conops-hint">{status === 'in_review' && r.name?.trim() ? DECISION_LABEL_REVIEW.pending : '—'}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="review-actions">
          {status === 'draft' && (
            <button type="button" className="btn-primary" disabled={!canSubmit(review)} onClick={() => set(submitForReview(review, today()))}>
              Soumettre en relecture
            </button>
          )}
          {status === 'draft' && !canSubmit(review) && <span className="conops-hint">Nommez au moins l’exploitant : c’est lui qui valide.</span>}
          {status === 'in_review' && (
            <button type="button" onClick={() => set({ ...review, status: 'draft' })}>
              Revenir au brouillon
            </button>
          )}
          {status === 'in_review' && approved && (
            <button type="button" className="btn-primary" onClick={validate}>
              Valider le CONOPS (exploitant)
            </button>
          )}
          {status === 'validated' && (
            <button type="button" onClick={() => set({ ...review, status: 'draft' })}>
              Rouvrir le circuit (nouvelle version)
            </button>
          )}
        </div>
      )}
      {status === 'in_review' && changes.length > 0 && (
        <p className="conops-alert">
          Modifications demandées par {changes.map((r) => r.name).join(', ')} : reprenez le document, puis « Revenir au brouillon » et soumettez-le à
          nouveau.
        </p>
      )}
      {status === 'in_review' && approved && <p className="conops-hint">Tous les relecteurs approuvent : l’exploitant peut valider le CONOPS.</p>}
    </div>
  )
}
