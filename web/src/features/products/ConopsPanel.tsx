import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import type { ConopsDecision, Product, ProductConops, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { LinesTextarea } from '../../components/LinesTextarea'
import {
  buildConops,
  CHECK_LEVEL_LABEL,
  conopsChecklist,
  conopsFingerprint,
  DECISION_LABEL,
  freezeConops,
  scenarioKindLabel,
  snapshotContext,
  snapshotLabel,
  type ConopsBlock,
  type ConopsDocument,
  type ConopsSection,
} from './conops'
import { ConopsMapOrTable } from './ConopsMapOrTable'
import { CHECK_STEP, conopsReadiness, JOURNEY_STEPS, stepDef, type JourneyStep } from './journey'
import { exportConopsToWord } from './exportConops'
import { ExportCharterModal } from './ExportCharterModal'
import { loadCharter, printPageCss } from './exportCharter'
import { ReviewCircuit } from './ReviewCircuit'
import { SectionComments } from './SectionComments'
import { openComments } from './conopsReview'
import { AI_REVIEWER, conopsChanges, conopsProofreadContext, withAiRemarks } from './conopsText'
import { type DraftableField, applyDrafts, conopsDraftContext, fieldsToRepair, missingFields, sectionPending, withEdit } from './conopsDraft'
import { genericFields } from './conopsSubstance'
import { nb } from './conopsShared'
import { RISK_HEADERS, riskRows, statedRisks } from './conopsRisks'
import { AiPendingBadge } from './AiPendingBadge'
import { DocumentActions } from './DocumentActions'

interface Props {
  // Brouillon du produit (sauvegarde automatique de l'écran Produits).
  product: Product
  onChange: (product: Product) => void
  // Missions liées, chargées en entier (actuel + cible) : la matière du
  // document. null pendant le chargement.
  missions: Project[] | null
  missionsError: string | null
  // Rechargement des missions en cours (le contenu précédent reste affiché).
  refreshing?: boolean
  // Parcours CONOPS : le cadrage (étape 1) et les scénarios (étape 3) se
  // saisissent dans leur étape ; le document les montre en lecture avec un
  // lien « Modifier » vers elle.
  onGoToStep?: (step: JourneyStep) => void
  // Mode Express : « pas encore prêt » renvoie à l'onglet Vérifier.
  onSettle?: () => void
  readOnly?: boolean
}

// Champs saisis à l'étape 1 (Cadrer) — en lecture dans le document.
const CADRAGE_FIELDS = new Set<string>(['problem', 'exclusions', 'limitations', 'assumptions', 'changeReasons', 'changePriorities', 'changesNotRetained'])

const newId = () => `dec_${crypto.randomUUID().slice(0, 8)}`

// Étape 5 en deux modes (refonte ergonomique) : « Aperçu » — le document
// en lecture, une section à la fois (ou le document entier), choisie dans
// le sommaire ; « À compléter » — seulement ce qui se saisit ici (ce que
// les missions ne disent pas : environnement, soutien, décisions,
// validation). Choix mémorisé pour ce navigateur (confort de lecture).
type RedigeMode = 'preview' | 'complete'
interface RedigeView {
  mode: RedigeMode
  // Section affichée en aperçu, ou 'all' (document entier).
  section: string
}
const VIEW_KEY = 'mmm-redige-view'
function loadView(): RedigeView {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '') as Partial<RedigeView>
    return { mode: v.mode === 'complete' ? 'complete' : 'preview', section: typeof v.section === 'string' ? v.section : 'mission' }
  } catch {
    return { mode: 'preview', section: 'mission' }
  }
}

// Ce qui se saisit dans le document même (le reste vient des étapes).
const EDITABLE_FIELDS = new Set<string>([
  'places',
  'regulations',
  'safety',
  'deployment',
  'training',
  'maintenance',
  'retirement',
  'validatedBy',
  'validatedAt',
  // Lot D : analyse du système proposé (§10).
  'advantages',
  'disadvantages',
  'alternatives',
  // Lot F : impacts sur l'organisation et pendant la transition (§8).
  'organizationalImpacts',
  'transitionImpacts',
])
const isEditableBlock = (b: ConopsBlock) =>
  b.kind === 'review' ||
  (b.kind === 'field' && EDITABLE_FIELDS.has(b.field)) ||
  (b.kind === 'listField' && !CADRAGE_FIELDS.has(b.field)) ||
  b.kind === 'decisions' ||
  b.kind === 'snapshots'

// Onglet « CONOPS » du produit : le document assemblé depuis les missions
// liées (conops.ts), avec en place les champs que les missions ne disent
// pas, une liste de vérification des bonnes pratiques et l'export Word.
export function ConopsPanel({
  product,
  onChange,
  missions,
  missionsError,
  refreshing = false,
  onGoToStep,
  onSettle,
  readOnly = false,
}: Props) {
  const [exportError, setExportError] = useState<string | null>(null)
  const [view, setViewState] = useState<RedigeView>(loadView)
  const setView = (patch: Partial<RedigeView>) => {
    const next = { ...view, ...patch }
    setViewState(next)
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(next))
    } catch {
      // Stockage indisponible : le choix vaut pour cette page.
    }
  }
  const [exporting, setExporting] = useState(false)
  // Lot F : relecture du document par l'IA — ses remarques deviennent des
  // commentaires de section (« Relecteur IA »). Même garde que la revue
  // contradictoire : le résultat s'applique au produit le plus récent, et
  // seulement si l'écran est encore affiché.
  const [proofreading, setProofreading] = useState(false)
  const [proofreadInfo, setProofreadInfo] = useState<string | null>(null)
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
  async function proofread() {
    if (!missions) return
    setProofreading(true)
    setExportError(null)
    setProofreadInfo(null)
    const productId = product.id
    try {
      const remarks = await api.proofreadConops(conopsProofreadContext(product, missions))
      const base = latest.current
      if (!mounted.current || base.id !== productId) return
      onChange({ ...base, conops: { ...base.conops, comments: withAiRemarks(base.conops.comments, remarks) } })
      setProofreadInfo(
        remarks.length === 0
          ? 'Relecture faite : aucune remarque.'
          : `${remarks.length === 1 ? 'Une remarque déposée' : `${remarks.length} remarques déposées`} en commentaires, signée${remarks.length > 1 ? 's' : ''} « ${AI_REVIEWER} » : voir 💬 dans le sommaire et sous le titre des sections.`,
      )
    } catch (e) {
      if (mounted.current) setExportError(String(e))
    } finally {
      if (mounted.current) setProofreading(false)
    }
  }
  // Lot G1 : premier jet par l'IA des champs vides (« Combler les
  // manques ») ou de ceux d'une bonne pratique en échec (« Réparer »).
  const [drafting, setDrafting] = useState<string | null>(null)
  async function draft(fields: DraftableField[], origin: string) {
    if (!missions || fields.length === 0) return
    setDrafting(origin)
    setExportError(null)
    setProofreadInfo(null)
    const productId = product.id
    try {
      const drafts = await api.draftConopsFields(conopsDraftContext(product, missions, fields))
      const base = latest.current
      if (!mounted.current || base.id !== productId) return
      const { conops: next, applied } = applyDrafts(base.conops, fields, drafts)
      if (applied.length > 0) onChange({ ...base, conops: next })
      setProofreadInfo(
        applied.length === 0
          ? 'L’IA n’a rien proposé : le document ne lui en dit pas assez sur ces champs.'
          : `${applied.length === 1 ? 'Un champ proposé' : `${applied.length} champs proposés`} par l’IA, marqué${applied.length > 1 ? 's' : ''} ✨ : à relire, puis « Valider » ou modifier.${
              applied.length < fields.length ? ` ${fields.length - applied.length} laissé${fields.length - applied.length > 1 ? 's' : ''} vide${fields.length - applied.length > 1 ? 's' : ''} faute d’éléments.` : ''
            }`,
      )
    } catch (e) {
      if (mounted.current) setExportError(String(e))
    } finally {
      if (mounted.current) setDrafting(null)
    }
  }
  // Lot D : charte de l'export Word, et PDF par l'impression du navigateur
  // — le document entier en aperçu, puis la vue d'avant revient.
  const [charterOpen, setCharterOpen] = useState(false)
  const [printFrom, setPrintFrom] = useState<RedigeView | null>(null)
  useEffect(() => {
    if (!printFrom) return
    const timer = window.setTimeout(() => {
      document.body.classList.add('printing-conops')
      // Lot F : en-tête et pied de page du PDF (titre, charte, pages).
      const pageStyle = document.createElement('style')
      pageStyle.id = 'conops-print-page'
      pageStyle.textContent = printPageCss(`Concept d’opérations — ${product.name}`, loadCharter())
      document.head.appendChild(pageStyle)
      try {
        window.print()
      } finally {
        pageStyle.remove()
        document.body.classList.remove('printing-conops')
        setView(printFrom)
        setPrintFrom(null)
      }
    }, 50)
    return () => window.clearTimeout(timer)
    // setView : nouvelle fermeture à chaque rendu ; seul printFrom compte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printFrom])
  const doc = useMemo(() => (missions ? buildConops(product, missions) : null), [product, missions])
  // Le Word (et la version validée figée) : même contenu rédigé en texte,
  // sans les éléments hors produit (mode document, conops.ts).
  const documentDoc = useMemo(() => (missions ? buildConops(product, missions, { document: true }) : null), [product, missions])
  const checks = useMemo(() => (doc && missions ? conopsChecklist(product, missions, doc) : []), [product, missions, doc])
  // Lot I1 : champs génériques, que « Réparer (IA) » fait réécrire.
  const generic = useMemo(() => (doc && missions ? genericFields(product, missions, doc).map((f) => f.key) : []), [product, missions, doc])
  const conops = product.conops

  // Lot G1 : une saisie fait sienne une proposition de l'IA.
  const update = (patch: Partial<ProductConops>) => onChange({ ...product, conops: withEdit(conops, patch) })
  const updateDecision = (id: string, patch: Partial<ConopsDecision>) =>
    update({ decisions: conops.decisions.map((d) => (d.id === id ? { ...d, ...patch } : d)) })

  if (missionsError) return <p className="error">Missions liées illisibles : {missionsError}</p>
  if (!doc) return <p className="placeholder">Chargement des missions liées…</p>

  const done = checks.filter((c) => c.ok).length
  // Mode Express (audit « simplifier ») : avancement par niveau.
  const byLevel = (['essential', 'recommended', 'advanced'] as const).map((level) => {
    const of = checks.filter((c) => (c.level ?? 'essential') === level)
    return { level, done: of.filter((c) => c.ok).length, total: of.length }
  })
  const improvements = checks.filter((c) => !c.ok && c.level === 'recommended').length
  const readiness = conopsReadiness(checks)

  function renderBlock(b: ConopsBlock, key: string) {
    switch (b.kind) {
      case 'heading':
        return b.level === 3 ? <h5 key={key}>{b.text}</h5> : <h4 key={key}>{b.text}</h4>
      case 'lead':
        return (
          <p key={key} className="conops-lead">
            <strong>{b.text}</strong>
          </p>
        )
      case 'missionMap':
        // Ancien bloc (versions figées antérieures) : la carte figure au
        // §2 et au §5 du modèle courant.
        return null
      case 'mapOrTable':
        return (
          <ConopsMapOrTable
            key={key}
            caption={b.caption}
            mission={missions?.find((m) => m.id === b.missionId)}
            variant={b.variant}
            product={product}
            table={renderBlock({ kind: 'table', headers: b.headers, rows: b.rows }, `${key}-table`)}
          />
        )
      case 'paragraph':
        return <p key={key}>{b.text}</p>
      case 'list':
        return (
          <ul key={key} className="conops-list">
            {b.items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        )
      case 'alert':
        return (
          <p key={key} className="conops-alert" role="alert">
            ⚠ {b.text}
            {onGoToStep && <EditLink onClick={() => onGoToStep('cadrer')} step="1. Cadrer" />}
          </p>
        )
      case 'table':
        return (
          <div key={key} className="conops-table-wrap">
            <table className="conops-table">
              <thead>
                <tr>
                  {b.headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {b.edit && onGoToStep && <EditLink onClick={() => onGoToStep(b.edit!)} step={`${stepDef(b.edit).number}. ${stepDef(b.edit).label}`} />}
          </div>
        )
      case 'missing':
        return (
          <p key={key} className="conops-missing">
            À compléter — {b.text}
          </p>
        )
      case 'field':
        if (CADRAGE_FIELDS.has(b.field))
          return (
            <div key={key} className="conops-field conops-readonly">
              <span>{b.label}</span>
              {conops[b.field]?.trim() ? <p>{conops[b.field]}</p> : <p className="conops-missing">À compléter — {b.label.toLowerCase()}</p>}
              <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
              {onGoToStep && <EditLink onClick={() => onGoToStep('cadrer')} step="1. Cadrer" />}
            </div>
          )
        if (view.mode === 'preview')
          return (
            <div key={key} className="conops-field conops-readonly">
              <span>{b.label}</span>
              {conops[b.field]?.trim() ? (
                <p>{b.inputType === 'date' ? new Date(conops[b.field]!).toLocaleDateString('fr-FR') : conops[b.field]}</p>
              ) : (
                <p className="conops-missing">À compléter — {b.label.toLowerCase()}</p>
              )}
              <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
              {!readOnly && (
                <button type="button" className="conops-edit-link" onClick={() => setView({ mode: 'complete' })}>
                  Compléter — mode « À compléter »
                </button>
              )}
            </div>
          )
        return (
          <label key={key} className="conops-field">
            <span>{b.label}</span>
            {b.inputType === 'date' ? (
              <input type="date" value={conops[b.field] ?? ''} disabled={readOnly} onChange={(e) => update({ [b.field]: e.target.value })} />
            ) : (
              <AutoGrowTextarea
                value={conops[b.field] ?? ''}
                placeholder={b.placeholder}
                disabled={readOnly}
                onChange={(e) => update({ [b.field]: e.target.value })}
              />
            )}
            <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
          </label>
        )
      case 'risks': {
        // Lot K5 : registre des risques, saisi à l'étape Cadrer.
        const rows = riskRows(conops)
        return (
          <div key={key} className="conops-field conops-readonly">
            <span>{b.label}</span>
            {rows.length > 0 ? (
              <div className="conops-table-wrap">
                <table className="conops-table">
                  <thead>
                    <tr>
                      {RISK_HEADERS.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((cell, j) => (
                          <td key={j}>{cell === '?' ? <span className="conops-missing">?</span> : cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="conops-missing">À compléter — {b.label.toLowerCase()}</p>
            )}
            <AiPendingBadge product={product} field="risks" onChange={onChange} readOnly={readOnly} />
            {onGoToStep && <EditLink onClick={() => onGoToStep('cadrer')} step="1. Cadrer" />}
          </div>
        )
      }
      case 'listField':
        if (CADRAGE_FIELDS.has(b.field))
          return (
            <div key={key} className="conops-field conops-readonly">
              <span>{b.label}</span>
              {(conops[b.field] ?? []).length > 0 ? (
                <ol className="conops-list">
                  {(conops[b.field] ?? []).map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ol>
              ) : (
                <p className="conops-missing">À compléter — {b.label.toLowerCase()}</p>
              )}
              <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
              {onGoToStep && <EditLink onClick={() => onGoToStep('cadrer')} step="1. Cadrer" />}
            </div>
          )
        // Lot D : glossaire et documents de référence se saisissent ici
        // (mode « À compléter ») ; en aperçu, ils se lisent.
        if (view.mode === 'preview' || readOnly)
          return (
            <div key={key} className="conops-field conops-readonly">
              <span>{b.label}</span>
              {(conops[b.field] ?? []).length > 0 ? (
                <ul className="conops-list">
                  {(conops[b.field] ?? []).map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="conops-missing">À compléter — {b.label.toLowerCase()}</p>
              )}
              <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
              {!readOnly && (
                <button type="button" className="conops-edit-link" onClick={() => setView({ mode: 'complete' })}>
                  Compléter — mode « À compléter »
                </button>
              )}
            </div>
          )
        return (
          <div key={key} className="conops-field">
            <span>{b.label}</span>
            <LinesTextarea value={conops[b.field] ?? []} onChange={(next) => update({ [b.field]: next })} placeholder={b.placeholder} aria-label={b.label} />
            <AiPendingBadge product={product} field={b.field} onChange={onChange} readOnly={readOnly} />
          </div>
        )
      case 'review':
        return <ReviewCircuit key={key} product={product} onChange={onChange} readOnly={readOnly} />
      case 'snapshots':
        return <ConopsSnapshots key={key} product={product} doc={documentDoc ?? doc!} onChange={onChange} readOnly={readOnly} />
      case 'scenarios':
        // Le récit de chaque scénario, tel qu'il figurera dans le Word ; on
        // le modifie à l'étape 3 (Scénariser).
        return (
          <div key={key} className="conops-scenario-summaries">
            {b.items.map((v) => (
              <article key={v.id} className="conops-scenario conops-scenario-summary" data-scenario={v.code}>
                <h4>
                  {v.code} — {v.title} <small>({scenarioKindLabel(v.kind)}{v.missionName ? `, mission ${v.missionName}` : ''})</small>
                </h4>
                {v.rationale && <p><strong>Pourquoi : </strong>{v.rationale}</p>}
                {(v.hypotheses ?? []).length > 0 && <p><strong>Scénario de rechange de : </strong>{v.hypotheses.join(', ')}</p>}
                {v.trigger ? <p><strong>Déclencheur : </strong>{v.trigger}</p> : <p className="conops-missing">À compléter — déclencheur</p>}
                <ol className="conops-list">
                  {v.steps.map((st, i) => (
                    <li key={i}>
                      <strong>{st.actor}</strong> : {st.action || '…'}
                      {st.decision && (
                        <>
                          {' '}
                          — <em>{DECISION_LABEL[st.decision]}</em>
                        </>
                      )}
                    </li>
                  ))}
                </ol>
                {v.decisionPoint ? <p><strong>Point de décision : </strong>{v.decisionPoint}</p> : <p className="conops-missing">À compléter — point de décision</p>}
                {v.outcome ? <p><strong>Résultat attendu : </strong>{v.outcome}</p> : <p className="conops-missing">À compléter — résultat attendu</p>}
                {v.successCriterion ? <p><strong>Critère de succès : </strong>{v.successCriterion}</p> : <p className="conops-missing">À compléter — critère de succès</p>}
                {(v.needs ?? []).length > 0 && <p><strong>Besoins révélés : </strong>{v.needs.join(' ; ')}</p>}
                <p className="conops-hint">
                  Exigences : {v.specs.join(', ') || 'aucune'} ; tests : {v.tests.join(', ') || 'aucun'}
                </p>
              </article>
            ))}
            {onGoToStep && <EditLink onClick={() => onGoToStep('scenariser')} step="3. Scénariser" />}
          </div>
        )
      case 'decisions':
        return (
          <div key={key} className="conops-decisions">
            {conops.decisions.length === 0 && <p className="placeholder">Aucune décision tracée pour l’instant.</p>}
            {conops.decisions.map((d) => (
              <div key={d.id} className="conops-decision">
                <input type="date" aria-label="Date de la décision" value={d.date ?? ''} disabled={readOnly} onChange={(e) => updateDecision(d.id, { date: e.target.value })} />
                <input aria-label="Sujet" placeholder="Sujet" value={d.subject ?? ''} disabled={readOnly} onChange={(e) => updateDecision(d.id, { subject: e.target.value })} />
                <input aria-label="Décision" placeholder="Décision" value={d.decision ?? ''} disabled={readOnly} onChange={(e) => updateDecision(d.id, { decision: e.target.value })} />
                <input aria-label="Raison" placeholder="Raison" value={d.reason ?? ''} disabled={readOnly} onChange={(e) => updateDecision(d.id, { reason: e.target.value })} />
                <button
                  type="button"
                  className="danger"
                  disabled={readOnly}
                  onClick={() => update({ decisions: conops.decisions.filter((x) => x.id !== d.id) })}
                >
                  supprimer
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={readOnly}
              onClick={() => update({ decisions: [...conops.decisions, { id: newId(), date: new Date().toISOString().slice(0, 10) }] })}
            >
              + Tracer une décision
            </button>
          </div>
        )
    }
  }

  const sectionTodo = (section: ConopsSection) =>
    section.blocks.filter(
      (b) =>
        b.kind === 'missing' ||
        b.kind === 'alert' ||
        (b.kind === 'field' && !conops[b.field]?.trim()) ||
        (b.kind === 'listField' && (conops[b.field] ?? []).length === 0) ||
        (b.kind === 'risks' && statedRisks(conops).length === 0),
    ).length
  const editableSections = doc.sections.filter((s) => s.blocks.some(isEditableBlock))
  const shownSections = view.section === 'all' ? doc.sections : doc.sections.filter((s) => s.id === view.section).slice(0, 1)
  const current = shownSections.length === 1 && view.section !== 'all' ? doc.sections.findIndex((s) => s.id === shownSections[0].id) : -1
  const sectionCard = (section: ConopsSection, blocks: ConopsBlock[], extra?: ReactNode) => (
    <section key={section.id} className="conops-section" data-section={section.id}>
      <h3>
        {/^[A-Z]$/.test(section.number) ? `Annexe ${section.number}` : section.number}. {section.title}
      </h3>
      <p className="conops-purpose">{section.purpose}</p>
      {/* Lot E1 : commentaires de relecture sur la section. */}
      <SectionComments product={product} sectionId={section.id} onChange={onChange} readOnly={readOnly} />
      {blocks.map((b, i) => renderBlock(b, `${section.id}-${i}`))}
      {extra}
    </section>
  )

  return (
    <div className="conops redige">
      {charterOpen && <ExportCharterModal onClose={() => setCharterOpen(false)} />}
      <div className="conops-header">
        <div>
          <h3>{doc.title}</h3>
          <p className="conops-level">{doc.level}</p>
          <p className="conops-hint" aria-live="polite">
            {refreshing ? 'Mise à jour depuis les missions…' : 'À jour des missions et du produit : chaque modification s’y reflète.'}
          </p>
        </div>
        <DocumentActions
          exporting={exporting}
          onExportWord={() => {
            setExporting(true)
            setExportError(null)
            exportConopsToWord(documentDoc ?? doc, conops, '', missions ? { product, missions } : undefined)
              .catch((e) => setExportError(String(e)))
              .finally(() => setExporting(false))
          }}
          printing={printFrom !== null}
          onPrint={() => {
            setPrintFrom(view)
            setView({ mode: 'preview', section: 'all' })
          }}
          onCharter={() => setCharterOpen(true)}
          fill={
            !readOnly && missions && doc
              ? { count: missingFields(doc, conops).length, busy: drafting === 'all', disabled: drafting !== null || missingFields(doc, conops).length === 0, run: () => void draft(missingFields(doc, conops), 'all') }
              : undefined
          }
          proofread={!readOnly && missions ? { busy: proofreading, run: () => void proofread() } : undefined}
          onValidate={
            readOnly
              ? undefined
              : () => {
                  setView({ mode: 'complete' })
                  window.setTimeout(() => document.querySelector('[data-section="validation"]')?.scrollIntoView({ block: 'start' }), 0)
                }
          }
        />
      </div>
      {exportError && <p className="error">{exportError}</p>}
      {proofreadInfo && (
        <p className="conops-hint" role="status">
          {proofreadInfo}
        </p>
      )}

      {readiness.ready ? (
        <p className="conops-ready" role="status">
          ✓ Prêt à valider : les bonnes pratiques essentielles sont tenues. Faites-le valider par l’exploitant (annexe C), puis figez la version.
          {improvements > 0 && ` ${improvements === 1 ? 'Une amélioration recommandée reste' : `${improvements} améliorations recommandées restent`} possible${improvements > 1 ? 's' : ''} (liste ci-dessous).`}
        </p>
      ) : (
        <div className="conops-not-ready" role="status">
          <strong>Pas encore prêt à valider</strong> —{' '}
          {onSettle ? (
            // Mode Express (revue UX) : les mêmes points se règlent dans
            // « 2. Vérifier », sans passer par les étapes du mode Expert.
            <button type="button" className="conops-edit-link" title={readiness.pending.flatMap((p) => p.labels).join('\n')} onClick={onSettle}>
              {nb(readiness.pending.reduce((n, p) => n + p.labels.length, 0), 'point')} à régler dans « 2. Vérifier »
            </button>
          ) : (
            'à reprendre : '
          )}
          {!onSettle && readiness.pending.map((p, i) => (
            <span key={p.step}>
              {i > 0 && ' · '}
              {onGoToStep ? (
                <button type="button" className="conops-edit-link" title={p.labels.join('\n')} onClick={() => onGoToStep(p.step)}>
                  {stepDef(p.step).number}. {stepDef(p.step).label} ({p.labels.length})
                </button>
              ) : (
                <span title={p.labels.join('\n')}>
                  {stepDef(p.step).number}. {stepDef(p.step).label} ({p.labels.length})
                </span>
              )}
            </span>
          ))}
          . Rien n’est bloquant : vous pouvez faire valider et figer une version de travail.
        </div>
      )}

      <details className="conops-checklist" aria-label="Liste de vérification du CONOPS">
        <summary>
          <h4>
            Bonnes pratiques — {byLevel.map((l, i) => `${i > 0 ? ' · ' : ''}${CHECK_LEVEL_LABEL[l.level]} : ${l.done}/${l.total}`).join('')}
          </h4>
          <span className="conops-hint">
            {done}/{checks.length} au total, par étape du parcours — « prêt à valider » ne demande que l’essentiel ; cliquer pour le détail
          </span>
        </summary>
        <div className="checklist-groups">
          {JOURNEY_STEPS.map((st) => {
            const items = checks.filter((c) => (CHECK_STEP[c.id] ?? 'rediger') === st.id)
            if (items.length === 0) return null
            return (
              <div key={st.id} className="checklist-group">
                <h5>
                  {st.number}. {st.label}{' '}
                  <small>
                    {items.filter((c) => c.ok).length}/{items.length}
                  </small>
                </h5>
                <ul>
                  {items.map((c) => (
                    <li key={c.id} className={c.ok ? 'ok' : c.after ? 'todo after' : 'todo'}>
                      <span aria-hidden="true">{c.ok ? '✓' : '○'}</span> {c.label}{' '}
                      <small className={`check-level check-level-${c.level ?? 'essential'}`}>{CHECK_LEVEL_LABEL[c.level ?? 'essential']}</small>
                      {!c.ok && (
                        <span className="conops-hint"> — {c.after === 'target' ? 'à faire après la Cible (étape 2, Cartographier)' : c.hint}</span>
                      )}
                      {!c.ok && !readOnly && missions && doc && fieldsToRepair(c.id, doc, conops, generic).length > 0 && (
                        <button
                          type="button"
                          className="conops-edit-link checklist-repair"
                          disabled={drafting !== null}
                          onClick={() => void draft(fieldsToRepair(c.id, doc, conops, generic), c.id)}
                        >
                          {drafting === c.id ? 'Rédaction…' : '✨ Réparer (IA)'}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      </details>

      <div className="redige-layout">
        <nav className="redige-toc" aria-label="Sommaire du CONOPS">
          <div className="variant-switch" role="radiogroup" aria-label="Mode de l’étape Rédiger">
            <button type="button" role="radio" aria-checked={view.mode === 'preview'} className={view.mode === 'preview' ? 'active' : ''} onClick={() => setView({ mode: 'preview' })}>
              Aperçu
            </button>
            <button type="button" role="radio" aria-checked={view.mode === 'complete'} className={view.mode === 'complete' ? 'active' : ''} onClick={() => setView({ mode: 'complete' })}>
              À compléter
            </button>
          </div>
          {view.mode === 'preview' ? (
            <ol>
              <li>
                <button type="button" className={view.section === 'all' ? 'active' : ''} onClick={() => setView({ section: 'all' })}>
                  Document entier
                </button>
              </li>
              {doc.sections.map((s) => {
                const todo = sectionTodo(s)
                const pending = openComments(conops.comments, s.id).length
                const ai = sectionPending(conops, s.blocks)
                return (
                  <li key={s.id}>
                    <button type="button" data-toc={s.id} className={view.section === s.id ? 'active' : ''} onClick={() => setView({ section: s.id })}>
                      <span className="toc-title">
                        {s.number}. {s.title}
                      </span>
                      {ai > 0 && (
                        <span className="toc-ai" title={`${ai} proposition${ai > 1 ? 's' : ''} de l’IA à relire`}>
                          ✨{ai}
                        </span>
                      )}
                      {pending > 0 && (
                        <span className="toc-comments" title={`${pending} commentaire(s) en suspens`}>
                          💬{pending}
                        </span>
                      )}
                      <span className={todo > 0 ? 'toc-todo' : 'toc-ok'} title={todo > 0 ? `${todo} élément(s) à compléter` : 'Complète'}>
                        {todo > 0 ? todo : '✓'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="conops-hint">
              Seulement ce qui se saisit ici — ce que les missions ne disent pas. Le reste se modifie dans son étape (lien « Modifier » dans l’aperçu).
            </p>
          )}
        </nav>

        <div className="redige-body">
          {view.mode === 'preview' ? (
            <>
              {shownSections.map((section) =>
                sectionCard(
                  section,
                  // L'aperçu ne fige pas : les versions validées se gèrent en
                  // mode « À compléter ».
                  section.blocks.filter((b) => b.kind !== 'snapshots'),
                ),
              )}
              {current >= 0 && (
                <div className="redige-pager">
                  {current > 0 ? (
                    <button type="button" onClick={() => setView({ section: doc.sections[current - 1].id })}>
                      ← {doc.sections[current - 1].number}. {doc.sections[current - 1].title}
                    </button>
                  ) : (
                    <span />
                  )}
                  {current < doc.sections.length - 1 && (
                    <button type="button" onClick={() => setView({ section: doc.sections[current + 1].id })}>
                      {doc.sections[current + 1].number}. {doc.sections[current + 1].title} →
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            editableSections.map((section) =>
              sectionCard(
                section,
                // Un sous-titre n'est gardé que s'il introduit un champ à saisir.
                section.blocks.filter((b, i, all) => isEditableBlock(b) || (b.kind === 'heading' && all[i + 1] !== undefined && isEditableBlock(all[i + 1]))),
              ),
            )
          )}
        </div>
      </div>
    </div>
  )
}


// Annexe C : figer le CONOPS validé pour une version du produit, voir si
// le document vivant a changé depuis, réexporter une version figée.
function ConopsSnapshots({ product, doc, onChange, readOnly }: { product: Product; doc: ConopsDocument; onChange: (p: Product) => void; readOnly: boolean }) {
  const conops = product.conops
  const frozenVersionIds = new Set(conops.snapshots.map((s) => s.versionId))
  const [versionId, setVersionId] = useState(() => product.versions.find((v) => !frozenVersionIds.has(v.id))?.id ?? product.versions[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const validated = Boolean(conops.validatedBy?.trim() && conops.validatedAt)
  const latest = conops.snapshots[conops.snapshots.length - 1]
  const unchanged = latest ? conopsFingerprint(latest.document, latest.context) === conopsFingerprint(doc, snapshotContext(conops)) : false
  const setSnapshots = (snapshots: Product['conops']['snapshots']) => onChange({ ...product, conops: { ...conops, snapshots } })

  return (
    <div className="conops-snapshots">
      <h4>Versions validées</h4>
      {latest && (
        <p className={unchanged ? 'conops-hint' : 'conops-missing'} data-testid="conops-snapshot-status">
          {unchanged
            ? `✓ Identique à la dernière version validée (${latest.versionName ?? 'sans version'}).`
            : `Modifié depuis la dernière version validée (${latest.versionName ?? 'sans version'}) : à faire revalider par l’exploitant.`}
        </p>
      )}
      {latest && !unchanged && <SnapshotChanges latest={latest} doc={doc} conops={conops} />}
      {!readOnly && (
        <div className="conops-snapshot-freeze">
          <select aria-label="Version du produit validée" value={versionId} onChange={(e) => setVersionId(e.target.value)}>
            <option value="">(sans version)</option>
            {product.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name || '(sans nom)'}
              </option>
            ))}
          </select>
          <button type="button" disabled={!validated} onClick={() => setSnapshots([...conops.snapshots, freezeConops(product, doc, versionId)])}>
            Figer la version validée
          </button>
          {!validated && <span className="conops-hint">Renseignez « Validé par » et « Le » pour figer.</span>}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {conops.snapshots.length === 0 ? (
        <p className="placeholder">Aucune version figée pour l’instant.</p>
      ) : (
        <ul className="conops-snapshot-list">
          {[...conops.snapshots].reverse().map((s) => (
            <li key={s.id}>
              <span>{snapshotLabel(s)}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  exportConopsToWord(s.document as ConopsDocument, { ...s.context, snapshots: [] }, [s.versionName, s.validatedAt ? `validation du ${s.validatedAt}` : 'validation'].filter(Boolean).join(' - ')).catch((e) =>
                    setError(String(e)),
                  )
                }}
              >
                Exporter cette version (Word)
              </button>
              {!readOnly && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    if (window.confirm(`Supprimer la version figée « ${snapshotLabel(s)} » ?`)) setSnapshots(conops.snapshots.filter((x) => x.id !== s.id))
                  }}
                >
                  supprimer
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Lot F : ce qui a changé depuis la dernière version figée, section par
// section — l'exploitant ne relit que cela pour revalider.
const CHANGES_SHOWN = 12
function SnapshotChanges({ latest, doc, conops }: { latest: Product['conops']['snapshots'][number]; doc: ConopsDocument; conops: ProductConops }) {
  const changes = useMemo(() => conopsChanges(latest.document, latest.context, doc, conops), [latest, doc, conops])
  if (changes.length === 0) return null
  return (
    <details className="conops-snapshot-diff" data-testid="conops-snapshot-diff">
      <summary>
        Voir ce qui a changé ({changes.length === 1 ? 'une section' : `${changes.length} sections`})
      </summary>
      {changes.map((ch) => {
        const lines = [...ch.removed.map((text) => ({ text, kind: 'removed' as const })), ...ch.added.map((text) => ({ text, kind: 'added' as const }))]
        return (
          <section key={ch.id} data-change={ch.id}>
            <h5>
              {ch.number}. {ch.title}
              {ch.isNew && ' (section nouvelle)'}
            </h5>
            <ul>
              {lines.slice(0, CHANGES_SHOWN).map((l, i) => (
                <li key={i} className={`diff-${l.kind}`}>
                  <span aria-hidden="true">{l.kind === 'added' ? '+ ' : '− '}</span>
                  <span className="visually-hidden">{l.kind === 'added' ? 'Ajouté : ' : 'Retiré : '}</span>
                  {l.text}
                </li>
              ))}
              {lines.length > CHANGES_SHOWN && <li className="conops-hint">… et {lines.length - CHANGES_SHOWN} autres lignes.</li>}
            </ul>
          </section>
        )
      })}
    </details>
  )
}

function EditLink({ onClick, step }: { onClick: () => void; step: string }) {
  return (
    <button type="button" className="conops-edit-link" onClick={onClick}>
      Modifier — étape {step}
    </button>
  )
}
