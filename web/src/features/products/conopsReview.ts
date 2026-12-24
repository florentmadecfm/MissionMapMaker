import type { ConopsComment, ConopsReview, ConopsReviewer, ProductConops, ReviewDecision, ReviewRole } from '../../api/types'

// Lot E1 de l'audit (travail à plusieurs, sans comptes) : un CONOPS est un
// document de consensus — commentaires de relecture par section, et un
// circuit Brouillon → En relecture → Validé avec un relecteur nommé par
// rôle. Sans comptes, l'avis d'un relecteur est saisi par la personne au
// clavier sous son nom : le circuit trace qui a dit quoi, il ne
// l'authentifie pas (ce sera le rôle des comptes, lot E2).

export const REVIEW_ROLES: ReviewRole[] = ['exploitant', 'moa', 'moe']
export const ROLE_LABEL: Record<ReviewRole, string> = {
  exploitant: 'Exploitant',
  moa: 'Maîtrise d’ouvrage (MOA)',
  moe: 'Maîtrise d’œuvre',
}
export const DECISION_LABEL_REVIEW: Record<ReviewDecision, string> = {
  pending: 'Avis attendu',
  approved: 'Approuve',
  changes: 'Demande des modifications',
}
export const STATUS_LABEL = { draft: 'Brouillon', in_review: 'En relecture', validated: 'Validé' } as const

// Circuit par défaut : un relecteur par rôle, à nommer.
export function reviewOf(conops: Pick<ProductConops, 'review'>): ConopsReview {
  const existing = conops.review
  const reviewers = REVIEW_ROLES.map((role) => existing?.reviewers.find((r) => r.role === role) ?? { role })
  return { status: existing?.status ?? 'draft', submittedAt: existing?.submittedAt, reviewers }
}

// Relecteurs nommés (seuls ceux-là sont attendus) ; l'exploitant l'est
// toujours — c'est lui qui valide.
export const namedReviewers = (review: ConopsReview): ConopsReviewer[] => review.reviewers.filter((r) => r.name?.trim())

export function canSubmit(review: ConopsReview): boolean {
  return review.status !== 'in_review' && Boolean(review.reviewers.find((r) => r.role === 'exploitant')?.name?.trim())
}

// Soumettre en relecture : tous les avis repartent de zéro.
export function submitForReview(review: ConopsReview, today: string): ConopsReview {
  return {
    ...review,
    status: 'in_review',
    submittedAt: today,
    reviewers: review.reviewers.map((r) => ({ ...r, decision: r.name?.trim() ? 'pending' : undefined, comment: undefined, at: undefined })),
  }
}

export function recordDecision(review: ConopsReview, role: ReviewRole, decision: ReviewDecision, comment: string, today: string): ConopsReview {
  return { ...review, reviewers: review.reviewers.map((r) => (r.role === role ? { ...r, decision, comment: comment.trim() || undefined, at: today } : r)) }
}

// Tous les relecteurs nommés approuvent (l'exploitant au moins).
export function allApproved(review: ConopsReview): boolean {
  const named = namedReviewers(review)
  return review.status !== 'draft' && named.some((r) => r.role === 'exploitant') && named.every((r) => r.decision === 'approved')
}

export const changesRequested = (review: ConopsReview) => namedReviewers(review).filter((r) => r.decision === 'changes')

// --- Commentaires par section ---

export const newCommentId = () => `cmt_${crypto.randomUUID().slice(0, 8)}`
export const openComments = (comments: ConopsComment[] | undefined, sectionId?: string) =>
  (comments ?? []).filter((c) => !c.resolved && (sectionId === undefined || c.sectionId === sectionId))

// Nom sous lequel on commente et on donne un avis : gardé dans le
// navigateur (pas de comptes).
const AUTHOR_KEY = 'mmm-author-name'
export function loadAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? ''
  } catch {
    return ''
  }
}
export function saveAuthor(name: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, name.trim())
  } catch {
    // stockage indisponible : le nom sera redemandé
  }
}
