import { useState } from 'react'
import type { ConopsComment, Product } from '../../api/types'
import { loadAuthor, newCommentId, openComments, saveAuthor } from './conopsReview'

// Lot E1 de l'audit : commentaires de relecture sur une section du
// CONOPS (exploitant, MOA, maîtrise d'œuvre…). Pas de comptes : chacun
// commente sous le nom qu'il saisit (gardé dans son navigateur). Un
// commentaire se marque « traité » ; les commentaires restent hors du
// Word (notes de travail), mais un commentaire en suspens empêche le
// document d'être « prêt à valider ».
export function SectionComments({
  product,
  sectionId,
  onChange,
  readOnly,
}: {
  product: Product
  sectionId: string
  onChange: (p: Product) => void
  readOnly: boolean
}) {
  const all = (product.conops.comments ?? []).filter((c) => c.sectionId === sectionId)
  const open = openComments(all).length
  const [shown, setShown] = useState(false)
  const [author, setAuthor] = useState(loadAuthor)
  const [text, setText] = useState('')
  const setComments = (next: ConopsComment[]) => onChange({ ...product, conops: { ...product.conops, comments: next } })
  const others = (product.conops.comments ?? []).filter((c) => c.sectionId !== sectionId)
  const update = (id: string, patch: Partial<ConopsComment>) => setComments([...others, ...all.map((c) => (c.id === id ? { ...c, ...patch } : c))])

  function add() {
    if (!text.trim() || !author.trim()) return
    saveAuthor(author)
    setComments([...(product.conops.comments ?? []), { id: newCommentId(), sectionId, author: author.trim(), text: text.trim(), createdAt: new Date().toISOString() }])
    setText('')
  }

  return (
    <div className="section-comments" data-comments={sectionId}>
      <button type="button" className="section-comments-toggle" aria-expanded={shown} onClick={() => setShown((v) => !v)}>
        💬 Commentaires{all.length > 0 ? ` (${open} en suspens sur ${all.length})` : ''}
      </button>
      {shown && (
        <div className="section-comments-panel">
          {all.length === 0 && <p className="conops-hint">Aucun commentaire sur cette section.</p>}
          <ul>
            {all.map((c) => (
              <li key={c.id} className={c.resolved ? 'resolved' : ''}>
                <span className="section-comment-meta">
                  <strong>{c.author || 'Anonyme'}</strong>
                  {c.createdAt && ` · ${new Date(c.createdAt).toLocaleDateString('fr-FR')}`}
                  {c.resolved && ' · traité'}
                </span>
                <p>{c.text}</p>
                {!readOnly && (
                  <span className="section-comment-actions">
                    <button type="button" onClick={() => update(c.id, { resolved: !c.resolved })}>
                      {c.resolved ? 'Rouvrir' : 'Marquer comme traité'}
                    </button>
                    <button type="button" className="danger" onClick={() => setComments([...others, ...all.filter((x) => x.id !== c.id)])}>
                      Supprimer
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {!readOnly && (
            <div className="section-comment-form">
              <input aria-label="Votre nom" placeholder="Votre nom (et votre rôle)" value={author} onChange={(e) => setAuthor(e.target.value)} />
              <textarea aria-label="Votre commentaire" placeholder="Une remarque, une question, une demande de modification…" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="button" className="btn-primary" disabled={!text.trim() || !author.trim()} onClick={add}>
                Commenter
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
