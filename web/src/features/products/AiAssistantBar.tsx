import { useState } from 'react'
import type { ConopsSource, Product, Project } from '../../api/types'
import { STAGES, type AutopilotStage, type StageResult } from './conopsAutopilot'
import { CORRECTABLE, type QueueItem, acceptProposals, correctProposal, correctionValues, queueGroups, rejectKpi, rejectProposal, reviewCounts, reviewQueue } from './aiQueue'
import { aiErrorMessage } from './aiErrors'
import { nb } from './conopsShared'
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
  onRetryStage,
  onGoTo,
  onRejectTarget,
  onSaveRole,
  onRejectRole,
}: {
  product: Product
  missions: Project[] | null
  onChange: (p: Product) => void
  readOnly: boolean
  autopilot: { running: boolean; results: StageResult[] } | null
  onPrepareAll: () => void
  onStartFromBrief: (text: string, kind?: ConopsSource['kind']) => void
  onRetryStage?: (stage: AutopilotStage) => void
  onGoTo: (item: QueueItem | { step: JourneyStep }) => void
  onRejectTarget: (missionId: string) => Promise<void>
  onSaveRole?: (key: string, text: string) => Promise<void>
  onRejectRole?: (key: string) => Promise<void>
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
          onSubmit={(text, kind) => {
            setBriefOpen(false)
            onStartFromBrief(text, kind)
          }}
        />
      )}
      {autopilot && <StageProgress results={autopilot.results} onRetry={readOnly || autopilot.running ? undefined : onRetryStage} />}
      {open && (
        <AiQueuePanel
          product={product}
          missions={missions}
          onChange={onChange}
          readOnly={readOnly}
          onGoTo={onGoTo}
          onRejectTarget={onRejectTarget}
          onSaveRole={onSaveRole}
          onRejectRole={onRejectRole}
        />
      )}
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

// Avancement de la préparation par l'IA, étape par étape ; une étape en
// échec se réessaie seule (lot H1).
// Lot J5 : durée d'une étape terminée — « 0,6 s », « 24 s », « 1 min 05 s ».
export function formatDuration(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
}

export function StageProgress({ results, onRetry }: { results: StageResult[]; onRetry?: (stage: AutopilotStage) => void }) {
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
            {r.status !== 'running' && r.durationMs !== undefined && <span className="ai-stage-duration"> · {formatDuration(r.durationMs)}</span>}
            {r.status === 'error' && onRetry && (
              <button type="button" className="conops-edit-link ai-stage-retry" onClick={() => onRetry(s.id)}>
                Réessayer
              </button>
            )}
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
  onSaveRole,
  onRejectRole,
}: {
  product: Product
  missions: Project[]
  onChange: (p: Product) => void
  readOnly: boolean
  onGoTo: (item: QueueItem) => void
  onRejectTarget: (missionId: string) => Promise<void>
  // Lot H3 : un rôle d'acteur s'écrit sur les missions.
  onSaveRole?: (key: string, text: string) => Promise<void>
  onRejectRole?: (key: string) => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ key: string; values: Record<string, string> } | null>(null)
  const queue = reviewQueue(product, missions)
  const accept = (keys: string[]) => onChange({ ...product, conops: acceptProposals(product.conops, keys) })
  async function saveCorrection(item: QueueItem) {
    if (!editing) return
    setError(null)
    try {
      if (item.kind === 'role') await onSaveRole?.(item.ref, editing.values.text ?? '')
      else onChange(correctProposal(product, item, editing.values))
      setEditing(null)
    } catch (e) {
      setError(aiErrorMessage(e))
    }
  }
  async function reject(item: QueueItem) {
    setError(null)
    if (item.kind === 'kpi') return onChange(rejectKpi(product, item))
    if (item.kind === 'role') {
      try {
        await onRejectRole?.(item.ref)
      } catch (e) {
        setError(aiErrorMessage(e))
      }
      return
    }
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
  const groups = queueGroups(queue)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <div className="ai-queue" role="region" aria-label="Propositions de l’IA à valider">
      {queue.length === 0 ? (
        <p className="conops-hint">Rien à valider : chaque proposition de l’IA a été relue.</p>
      ) : (
        <>
          <p className="conops-hint">
            Ouvrez un groupe pour relire ses propositions : chacune se valide, se rejette ou se corrige (« Voir ») ; un groupe ouvert se valide d’un
            coup une fois relu.
          </p>
          {groups.map((g) => {
            const isOpen = open.has(g.id)
            return (
              <section key={g.id} className="ai-queue-group" data-group={g.id}>
                <button type="button" className="ai-queue-group-toggle" aria-expanded={isOpen} onClick={() => toggle(g.id)}>
                  <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span> {g.label} — {nb(g.items.length, 'proposition')} à relire
                </button>
                {isOpen && (
                  <>
                    <ul>
                      {g.items.map((item) => (
                        <li key={item.key} data-queue={item.key}>
                          <div>
                            <strong>{item.title}</strong>
                            {item.holes && (
                              <span className="ai-hole-badge">
                                {' '}
                                ⚠ {item.holes > 1 ? `${item.holes} trous` : 'un trou'} à combler (« Corriger »)
                              </span>
                            )}
                            {item.warning && <p className="ai-hole-badge ai-queue-warning">⚠ {item.warning}</p>}
                            {editing?.key === item.key ? (
                              <form
                                className="ai-queue-correct"
                                onSubmit={(e) => {
                                  e.preventDefault()
                                  void saveCorrection(item)
                                }}
                              >
                                {(CORRECTABLE[item.kind] ?? []).map((f) => (
                                  <label key={f.key}>
                                    {f.label}
                                    {f.multiline ? (
                                      <textarea rows={4} value={editing.values[f.key] ?? ''} onChange={(e) => setEditing({ ...editing, values: { ...editing.values, [f.key]: e.target.value } })} />
                                    ) : (
                                      <input value={editing.values[f.key] ?? ''} onChange={(e) => setEditing({ ...editing, values: { ...editing.values, [f.key]: e.target.value } })} />
                                    )}
                                  </label>
                                ))}
                                <span className="ai-queue-actions">
                                  <button type="submit" className="btn-primary">
                                    Enregistrer
                                  </button>
                                  <button type="button" onClick={() => setEditing(null)}>
                                    Annuler
                                  </button>
                                </span>
                              </form>
                            ) : (
                              <>
                                {item.preview && <p className="conops-hint">{item.preview}</p>}
                                {item.evidence &&
                                  (item.evidence.found ? (
                                    <p className="ai-evidence">D’après le brief : « {item.evidence.quote} »</p>
                                  ) : (
                                    <p className="ai-evidence ai-evidence-missing">⚠ Citation introuvable dans le brief, à vérifier : « {item.evidence.quote} »</p>
                                  ))}
                              </>
                            )}
                          </div>
                          <span className="ai-queue-actions">
                            {item.kind !== 'kpi' && item.kind !== 'role' && (
                              <button type="button" className="conops-edit-link" onClick={() => onGoTo(item)}>
                                Voir
                              </button>
                            )}
                            {!readOnly && CORRECTABLE[item.kind] && (item.kind !== 'role' || onSaveRole) && (
                              <button type="button" onClick={() => setEditing(editing?.key === item.key ? null : { key: item.key, values: correctionValues(product, missions, item) })}>
                                Corriger
                              </button>
                            )}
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
                    {!readOnly && g.items.length > 1 && (
                      <button type="button" className="ai-queue-group-accept" onClick={() => accept(g.items.map((i) => i.key))}>
                        Valider ces {g.items.length} propositions relues
                      </button>
                    )}
                  </>
                )}
              </section>
            )
          })}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

// Lot G3 : le brief, collé ou importé (texte, Markdown, PDF — texte natif
// ou reconnu par OCR, voir nl-input/pdfText.ts).
const MAX_BRIEF = 20000
const briefCutNotice = (fileName: string, dropped: number) =>
  `« ${fileName} » dépasse la limite de ${MAX_BRIEF.toLocaleString('fr-FR')} caractères : les ${dropped.toLocaleString('fr-FR')} derniers n’ont pas été repris. Gardez les passages utiles (missions, irritants, contraintes, chiffres) ou préparez le CONOPS en plusieurs fois.`
export function BriefPanel({ onSubmit, productId }: { onSubmit: (text: string, kind?: ConopsSource['kind']) => void; productId?: string }) {
  // Lot G5 : un brief déjà écrit, ou l'entretien à mener avec l'exploitant.
  const [source, setSource] = useState<'brief' | 'interview'>('brief')
  const [text, setText] = useState('')
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Lot H1 : un fichier trop long était coupé sans prévenir — la fin d'un
  // cahier des charges disparaissait.
  const [cut, setCut] = useState<string | null>(null)
  async function importFile(file: File) {
    setError(null)
    setCut(null)
    setReading(true)
    try {
      const content = /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? await (await import('../nl-input/pdfText')).extractPdfText(file) : await file.text()
      const joined = text.trim() ? `${text.trim()}\n\n${content}` : content
      if (joined.length > MAX_BRIEF) setCut(briefCutNotice(file.name, joined.length - MAX_BRIEF))
      setText(joined.slice(0, MAX_BRIEF))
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
        <InterviewPanel productId={productId} onSubmit={(text) => onSubmit(text, 'interview')} />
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
        <button type="button" className="btn-primary" disabled={!text.trim() || reading} onClick={() => onSubmit(text.trim(), 'brief')}>
          ✨ Préparer le CONOPS
        </button>
      </div>
      {(cut || text.length >= MAX_BRIEF) && (
        <p className="conops-not-ready" role="status">
          {cut ?? `Limite de ${MAX_BRIEF.toLocaleString('fr-FR')} caractères atteinte : la suite d’un collage n’est pas reprise.`}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

