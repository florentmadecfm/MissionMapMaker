import { useMemo, useState } from 'react'
import type { ConopsDecision, Product, ProductConops, Project } from '../../api/types'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { LinesTextarea } from '../../components/LinesTextarea'
import { buildConops, conopsChecklist, type ConopsBlock } from './conops'
import { ConopsScenarios } from './ConopsScenarios'
import { exportConopsToWord } from './exportConops'

interface Props {
  // Brouillon du produit (sauvegarde automatique de l'écran Produits).
  product: Product
  onChange: (product: Product) => void
  // Missions liées, chargées en entier (actuel + cible) : la matière du
  // document. null pendant le chargement.
  missions: Project[] | null
  missionsError: string | null
  readOnly?: boolean
}

const newId = () => `dec_${crypto.randomUUID().slice(0, 8)}`

// Onglet « CONOPS » du produit : le document assemblé depuis les missions
// liées (conops.ts), avec en place les champs que les missions ne disent
// pas, une liste de vérification des bonnes pratiques et l'export Word.
export function ConopsPanel({ product, onChange, missions, missionsError, readOnly = false }: Props) {
  const [exportError, setExportError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const doc = useMemo(() => (missions ? buildConops(product, missions) : null), [product, missions])
  const checks = useMemo(() => (doc && missions ? conopsChecklist(product, missions, doc) : []), [product, missions, doc])
  const conops = product.conops

  const update = (patch: Partial<ProductConops>) => onChange({ ...product, conops: { ...conops, ...patch } })
  const updateDecision = (id: string, patch: Partial<ConopsDecision>) =>
    update({ decisions: conops.decisions.map((d) => (d.id === id ? { ...d, ...patch } : d)) })

  if (missionsError) return <p className="error">Missions liées illisibles : {missionsError}</p>
  if (!doc) return <p className="placeholder">Chargement des missions liées…</p>

  const done = checks.filter((c) => c.ok).length

  function renderBlock(b: ConopsBlock, key: string) {
    switch (b.kind) {
      case 'heading':
        return <h4 key={key}>{b.text}</h4>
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
          </div>
        )
      case 'missing':
        return (
          <p key={key} className="conops-missing">
            À compléter — {b.text}
          </p>
        )
      case 'field':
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
          </label>
        )
      case 'listField':
        return (
          <div key={key} className="conops-field">
            <span>{b.label}</span>
            <LinesTextarea value={conops[b.field]} onChange={(next) => update({ [b.field]: next })} placeholder={b.placeholder} aria-label={b.label} />
          </div>
        )
      case 'scenarios':
        return <ConopsScenarios key={key} product={product} missions={missions ?? []} onChange={onChange} readOnly={readOnly} />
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

  return (
    <div className="conops">
      <div className="conops-header">
        <div>
          <h3>{doc.title}</h3>
          <p className="conops-level">{doc.level}</p>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={() => {
            setExporting(true)
            setExportError(null)
            exportConopsToWord(doc, conops)
              .catch((e) => setExportError(String(e)))
              .finally(() => setExporting(false))
          }}
        >
          {exporting ? 'Export…' : 'Exporter le CONOPS (Word)'}
        </button>
      </div>
      {exportError && <p className="error">{exportError}</p>}

      <section className="conops-checklist" aria-label="Liste de vérification du CONOPS">
        <h4>
          Bonnes pratiques : {done}/{checks.length}
        </h4>
        <ul>
          {checks.map((c) => (
            <li key={c.id} className={c.ok ? 'ok' : 'todo'}>
              <span aria-hidden="true">{c.ok ? '✓' : '○'}</span> {c.label}
              {!c.ok && <span className="conops-hint"> — {c.hint}</span>}
            </li>
          ))}
        </ul>
      </section>

      {doc.sections.map((section) => (
        <section key={section.id} className="conops-section" data-section={section.id}>
          <h3>
            {section.number}. {section.title}
          </h3>
          <p className="conops-purpose">{section.purpose}</p>
          {section.blocks.map((b, i) => renderBlock(b, `${section.id}-${i}`))}
        </section>
      ))}
    </div>
  )
}
