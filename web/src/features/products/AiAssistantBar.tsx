import { useState } from 'react'
import type { Product, Project } from '../../api/types'
import { STAGES, type StageResult } from './conopsAutopilot'
import { type QueueItem, acceptProposals, rejectProposal, reviewCounts, reviewQueue } from './aiQueue'
import type { JourneyStep } from './journey'
import { InterviewPanel } from './InterviewPanel'

// Lot G4 : la barre de l'IA du parcours — « Tout préparer par l'IA »
// (enchaînement en tâche de fond) et la file « À valider » (tout ce que
// l'IA a proposé et que personne n'a encore relu).
export function AiAssistantBar({
  product,
  missions,
  onChange,
  readOnly,
  autopilot,
  onPrepareAll,
  onStartFromBrief,
  onGoTo,
  onRejectTarget,
}: {
  product: Product
  missions: Project[] | null
  onChange: (p: Product) => void
  readOnly: boolean
  autopilot: { running: boolean; results: StageResult[] } | null
  onPrepareAll: () => void
  onStartFromBrief: (text: string) => void
  onGoTo: (item: QueueItem | { step: JourneyStep }) => void
  onRejectTarget: (missionId: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [briefOpen, setBriefOpen] = useState(false)
  if (!missions) return null
  const queue = reviewQueue(product, missions)
  const counts = reviewCounts(product)

  return (
    <div className="ai-bar">
      <div className="ai-bar-actions">
        {!readOnly && (
          <button
            type="button"
            className="ai-action"
            disabled={autopilot?.running}
            title="Cible des missions, scénarios, revue contradictoire, champs du document puis relecture — chaque étape seulement si elle a un sens ; tout arrive « à valider »"
            onClick={onPrepareAll}
          >
            {autopilot?.running ? 'L’IA prépare le CONOPS…' : '✨ Tout préparer par l’IA'}
          </button>
        )}
        {!readOnly && (
          <button type="button" aria-expanded={briefOpen} disabled={autopilot?.running} onClick={() => setBriefOpen((v) => !v)}>
            ✨ Partir d’un brief
          </button>
        )}
        <button type="button" className={queue.length > 0 ? 'ai-action' : undefined} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          ✨ À valider ({queue.length})
        </button>
        <ReviewCountLinks counts={counts} onGoTo={onGoTo} />
      </div>
      {briefOpen && !readOnly && (
        <BriefPanel
          productId={product.id}
          onSubmit={(text) => {
            setBriefOpen(false)
            onStartFromBrief(text)
          }}
        />
      )}
      {autopilot && <StageProgress results={autopilot.results} />}
      {open && <AiQueuePanel product={product} missions={missions} onChange={onChange} readOnly={readOnly} onGoTo={onGoTo} onRejectTarget={onRejectTarget} />}
    </div>
  )
}

// Objections à trancher et remarques du relecteur IA, avec leur lien.
export function ReviewCountLinks({ counts, onGoTo }: { counts: { objections: number; remarks: number }; onGoTo: (item: { step: JourneyStep }) => void }) {
  return (
    <>
      {counts.objections > 0 && (
        <button type="button" className="conops-edit-link" onClick={() => onGoTo({ step: 'eprouver' })}>
          {counts.objections} objection{counts.objections > 1 ? 's' : ''} à trancher
        </button>
      )}
      {counts.remarks > 0 && (
        <button type="button" className="conops-edit-link" onClick={() => onGoTo({ step: 'rediger' })}>
          {counts.remarks} remarque{counts.remarks > 1 ? 's' : ''} du relecteur IA
        </button>
      )}
    </>
  )
}

// Avancement de la préparation par l'IA, étape par étape.
export function StageProgress({ results }: { results: StageResult[] }) {
  if (results.length === 0) return null
  return (
    <ol className="ai-bar-progress" aria-label="Préparation par l’IA">
      {STAGES.map((s) => {
        const r = results.find((x) => x.stage === s.id)
        if (!r) return null
        const icon = r.status === 'running' ? '…' : r.status === 'done' ? '✓' : r.status === 'error' ? '⚠' : '–'
        return (
          <li key={s.id} className={`ai-stage ai-stage-${r.status}`} data-stage={s.id}>
            <span aria-hidden="true">{icon}</span> {s.label}
            {r.detail && <span className="conops-hint"> — {r.detail}</span>}
          </li>
        )
      })}
    </ol>
  )
}

// La file « À valider » : Voir / Valider / Rejeter, « Tout valider ».
export function AiQueuePanel({
  product,
  missions,
  onChange,
  readOnly,
  onGoTo,
  onRejectTarget,
}: {
  product: Product
  missions: Project[]
  onChange: (p: Product) => void
  readOnly: boolean
  onGoTo: (item: QueueItem) => void
  onRejectTarget: (missionId: string) => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const queue = reviewQueue(product, missions)
  const accept = (keys: string[]) => onChange({ ...product, conops: acceptProposals(product.conops, keys) })
  async function reject(item: QueueItem) {
    setError(null)
    if (item.kind === 'target') {
      if (!window.confirm(`Rejeter la ${item.title} proposée par l’IA ? Elle sera supprimée de la mission.`)) return
      try {
        await onRejectTarget(item.ref)
      } catch (e) {
        setError(String(e))
      }
      return
    }
    onChange({ ...product, conops: rejectProposal(product.conops, item) })
  }
  return (
    <div className="ai-queue" role="region" aria-label="Propositions de l’IA à valider">
      {queue.length === 0 ? (
        <p className="conops-hint">Rien à valider : chaque proposition de l’IA a été relue.</p>
      ) : (
        <>
          {!readOnly && (
            <button type="button" className="btn-primary" onClick={() => accept(queue.map((q) => q.key))}>
              Tout valider ({queue.length})
            </button>
          )}
          <ul>
            {queue.map((item) => (
              <li key={item.key} data-queue={item.key}>
                <div>
                  <strong>{item.title}</strong>
                  {item.preview && <p className="conops-hint">{item.preview}</p>}
                </div>
                <span className="ai-queue-actions">
                  <button type="button" className="conops-edit-link" onClick={() => onGoTo(item)}>
                    Voir
                  </button>
                  {!readOnly && (
                    <>
                      <button type="button" onClick={() => accept([item.key])}>
                        Valider
                      </button>
                      <button type="button" className="danger" onClick={() => void reject(item)}>
                        Rejeter
                      </button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

// Lot G3 : le brief, collé ou importé (texte, Markdown, PDF — texte natif
// ou reconnu par OCR, voir nl-input/pdfText.ts).
const MAX_BRIEF = 20000
export function BriefPanel({ onSubmit, productId }: { onSubmit: (text: string) => void; productId?: string }) {
  // Lot G5 : un brief déjà écrit, ou l'entretien à mener avec l'exploitant.
  const [source, setSource] = useState<'brief' | 'interview'>('brief')
  const [text, setText] = useState('')
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function importFile(file: File) {
    setError(null)
    setReading(true)
    try {
      const content = /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? await (await import('../nl-input/pdfText')).extractPdfText(file) : await file.text()
      setText((prev) => (prev.trim() ? `${prev.trim()}\n\n${content}` : content).slice(0, MAX_BRIEF))
    } catch (e) {
      setError(String(e))
    } finally {
      setReading(false)
    }
  }
  const sourceTabs = productId && (
    <div className="journey-subnav" role="tablist" aria-label="Point de départ">
      <button type="button" role="tab" aria-selected={source === 'brief'} className={source === 'brief' ? 'active' : ''} onClick={() => setSource('brief')}>
        Coller un brief
      </button>
      <button type="button" role="tab" aria-selected={source === 'interview'} className={source === 'interview' ? 'active' : ''} onClick={() => setSource('interview')}>
        Mener un entretien
      </button>
    </div>
  )
  if (productId && source === 'interview')
    return (
      <div className="ai-brief">
        {sourceTabs}
        <InterviewPanel productId={productId} onSubmit={onSubmit} />
      </div>
    )
  return (
    <div className="ai-brief" role="region" aria-label="Partir d’un brief">
      {sourceTabs}
      <p className="conops-hint">
        Collez une note, un compte rendu d’entretien avec l’exploitant ou un cahier des charges. L’IA en tire le cadrage et les missions, dessine
        leur état actuel, puis prépare la Cible, les scénarios, la revue et le document — tout arrive « à valider ».
      </p>
      <textarea aria-label="Brief" rows={8} value={text} maxLength={MAX_BRIEF} placeholder="Ex. compte rendu de l’atelier avec le chef de salle du 12 mars…" onChange={(e) => setText(e.target.value)} />
      <div className="ai-brief-actions">
        <label className="ai-brief-file">
          {reading ? 'Lecture du fichier…' : 'Importer un fichier (.txt, .md, .pdf)'}
          <input
            type="file"
            accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf"
            hidden
            disabled={reading}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importFile(file)
              e.target.value = ''
            }}
          />
        </label>
        <span className="conops-hint">{text.length} / {MAX_BRIEF}</span>
        <button type="button" className="btn-primary" disabled={!text.trim() || reading} onClick={() => onSubmit(text.trim())}>
          ✨ Préparer le CONOPS
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}

