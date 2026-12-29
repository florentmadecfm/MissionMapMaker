import { useRef, useState } from 'react'
import { FolderOpen, FileArchive } from 'lucide-react'
import { api } from '../../api/client'
import type { LegacyImportResult, Product } from '../../api/types'
import { Spinner } from '../../components/Spinner'
import { addedSummary, filesFromInput, filesFromZip, missionsOf, NO_PRODUCT, readLegacyFolder, type LegacyFolder } from './legacyFolder'

// Demande utilisateur : « les /data des versions précédentes, avant la
// refonte, doivent pouvoir être importés dans cette nouvelle version pour
// un produit (diagrammes, informations produit) ». On choisit le dossier
// data de l'ancienne version (ou son archive .zip), ce qu'on en reprend
// (un ancien produit et ses missions, ou les missions sans produit), et le
// produit qui le reçoit — un nouveau, ou celui qui est ouvert. Rien n'est
// écrasé dans un produit existant (voir legacy_import.go).

interface Props {
  // Produit ouvert : proposé comme destination.
  current: Product | null
  // Avant d'écrire dans le produit ouvert : ses modifications en attente
  // sont enregistrées d'abord.
  beforeImportInto: (productId: string) => Promise<void>
  onImported: (result: LegacyImportResult) => void
  onClose: () => void
}

type Step = { kind: 'choose' } | { kind: 'reading' } | { kind: 'ready'; folder: LegacyFolder } | { kind: 'done'; result: LegacyImportResult }

export function LegacyImportModal({ current, beforeImportInto, onImported, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'choose' })
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<string>(NO_PRODUCT)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [withProductInfo, setWithProductInfo] = useState(true)
  const [into, setInto] = useState<'new' | 'current'>('new')
  const [newName, setNewName] = useState('')
  const [importing, setImporting] = useState(false)
  const folderInput = useRef<HTMLInputElement>(null)
  const zipInput = useRef<HTMLInputElement>(null)

  async function read(load: () => Promise<Parameters<typeof readLegacyFolder>[0]>) {
    setError(null)
    setStep({ kind: 'reading' })
    try {
      const folder = await readLegacyFolder(await load())
      if (folder.missions.length === 0 && folder.products.length === 0) {
        setError('Aucune donnée d’une ancienne version ici : choisissez le dossier data lui-même (il contient products.json et un dossier par mission).')
        setStep({ kind: 'choose' })
        return
      }
      const first = folder.products.find((p) => missionsOf(folder, p.id).length > 0) ?? folder.products[0]
      const initial = first?.id ?? NO_PRODUCT
      setSource(initial)
      setNewName(first?.name ?? 'Produit importé')
      setInto(initial === NO_PRODUCT && current ? 'current' : 'new')
      setExcluded(new Set())
      setStep({ kind: 'ready', folder })
    } catch (e) {
      setError(`Lecture impossible : ${String(e)}`)
      setStep({ kind: 'choose' })
    }
  }

  async function runImport(folder: LegacyFolder) {
    const missionIds = missionsOf(folder, source)
      .map((m) => m.id)
      .filter((id) => !excluded.has(id))
    const toCurrent = into === 'current' && current
    setImporting(true)
    setError(null)
    try {
      if (toCurrent) await beforeImportInto(current.id)
      const result = await api.importLegacy({
        productsJson: folder.productsJson,
        projects: folder.projects,
        sourceProductId: source !== NO_PRODUCT && withProductInfo ? source : '',
        missionIds,
        ...(toCurrent ? { targetProductId: current.id } : { newProductName: newName.trim() }),
      })
      onImported(result)
      setStep({ kind: 'done', result })
    } catch (e) {
      setError(String(e))
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={importing ? undefined : onClose}>
      <div className="modal legacy-import-modal" role="dialog" aria-label="Importer d’une ancienne version" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Importer d’une ancienne version</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer" disabled={importing}>
            ×
          </button>
        </header>

        {(step.kind === 'choose' || step.kind === 'reading') && (
          <>
            <p className="nl-hint">
              Choisissez le dossier <strong>data</strong> de l’ancienne version (il contient products.json et un dossier par mission), ou une archive .zip
              de ce dossier. Il est seulement lu : rien n’y est modifié.
            </p>
            <div className="legacy-import-pick">
              <button type="button" disabled={step.kind === 'reading'} onClick={() => folderInput.current?.click()}>
                <FolderOpen size={16} aria-hidden="true" /> Choisir le dossier data…
              </button>
              <button type="button" disabled={step.kind === 'reading'} onClick={() => zipInput.current?.click()}>
                <FileArchive size={16} aria-hidden="true" /> Choisir une archive .zip…
              </button>
              {step.kind === 'reading' && (
                <span className="document-actions-busy" role="status">
                  <Spinner /> Lecture du dossier…
                </span>
              )}
            </div>
            <input
              ref={folderInput}
              type="file"
              hidden
              aria-label="Dossier data de l’ancienne version"
              // Attribut non standard (tous les navigateurs courants) : choisir un dossier entier.
              {...{ webkitdirectory: '', directory: '' }}
              multiple
              onChange={(e) => e.target.files && void read(async () => filesFromInput(e.target.files!))}
            />
            <input
              ref={zipInput}
              type="file"
              hidden
              accept=".zip,application/zip"
              aria-label="Archive .zip du dossier data"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void read(() => filesFromZip(file))
              }}
            />
          </>
        )}

        {step.kind === 'ready' && renderReady(step.folder)}

        {step.kind === 'done' && (
          <div className="legacy-import-done" role="status">
            <p>
              <strong>« {step.result.product.name} »</strong> : {step.result.imported.length} mission{step.result.imported.length > 1 ? 's' : ''} importée
              {step.result.imported.length > 1 ? 's' : ''}, {addedSummary(step.result.added, step.result.filled)}.
            </p>
            {step.result.skipped.length > 0 && (
              <ul className="legacy-import-notes">
                {step.result.skipped.map((m) => (
                  <li key={m.id}>
                    « {m.name || m.id} » non importée : {m.reason}
                  </li>
                ))}
              </ul>
            )}
            {step.result.dropped.length > 0 && <p className="conops-hint">Écartés (référence absente de l’ancien dossier) : {step.result.dropped.join(', ')}.</p>}
            <div className="modal-actions">
              <span />
              <button type="button" className="btn-primary" onClick={onClose}>
                Ouvrir le produit
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )

  // Fonction de rendu, pas un composant : un composant défini ici serait
  // recréé à chaque rendu, et le champ du nom perdrait le focus à chaque
  // frappe.
  function renderReady(folder: LegacyFolder) {
    const loose = missionsOf(folder, NO_PRODUCT)
    const missions = missionsOf(folder, source)
    const chosen = missions.filter((m) => !excluded.has(m.id))
    const nothing = chosen.length === 0 && (source === NO_PRODUCT || !withProductInfo)
    return (
      <>
        <fieldset className="legacy-import-group">
          <legend>Que reprendre ?</legend>
          {folder.products.map((p) => (
            <label key={p.id} className="legacy-import-option">
              <input
                type="radio"
                name="legacy-source"
                checked={source === p.id}
                onChange={() => {
                  setSource(p.id)
                  setNewName(p.name)
                  setExcluded(new Set())
                }}
              />
              Le produit « {p.name} » ({missionsOf(folder, p.id).length} mission{missionsOf(folder, p.id).length > 1 ? 's' : ''})
            </label>
          ))}
          {loose.length > 0 && (
            <label className="legacy-import-option">
              <input
                type="radio"
                name="legacy-source"
                checked={source === NO_PRODUCT}
                onChange={() => {
                  setSource(NO_PRODUCT)
                  setExcluded(new Set())
                }}
              />
              Les missions sans produit ({loose.length})
            </label>
          )}
          {missions.length > 0 && (
            <ul className="legacy-import-missions">
              {missions.map((m) => (
                <li key={m.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!excluded.has(m.id)}
                      onChange={(e) => {
                        const next = new Set(excluded)
                        if (e.target.checked) next.delete(m.id)
                        else next.add(m.id)
                        setExcluded(next)
                      }}
                    />
                    {m.name}
                    <span className="conops-hint">
                      {' '}
                      — {m.activities} activité{m.activities > 1 ? 's' : ''} aujourd’hui,{' '}
                      {m.targetActivities === null ? 'pas de Cible' : `Cible : ${m.targetActivities} activité${m.targetActivities > 1 ? 's' : ''}`}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {source !== NO_PRODUCT && (
            <label className="legacy-import-option">
              <input type="checkbox" checked={withProductInfo} onChange={(e) => setWithProductInfo(e.target.checked)} />
              Avec les informations du produit (vision, différenciateurs, piliers, mesures d’efficacité, exigences et tests, CONOPS)
            </label>
          )}
          {folder.unreadable.length > 0 && <p className="conops-hint">Illisible(s), ignoré(s) : {folder.unreadable.join(', ')}.</p>}
        </fieldset>

        <fieldset className="legacy-import-group">
          <legend>Dans quel produit ?</legend>
          <label className="legacy-import-option">
            <input type="radio" name="legacy-target" checked={into === 'new'} onChange={() => setInto('new')} />
            Un nouveau produit
          </label>
          {into === 'new' && <input className="legacy-import-name" aria-label="Nom du nouveau produit" value={newName} onChange={(e) => setNewName(e.target.value)} />}
          {current && (
            <label className="legacy-import-option">
              <input type="radio" name="legacy-target" checked={into === 'current'} onChange={() => setInto('current')} />
              Le produit ouvert, « {current.name} » — rien de ce qu’il contient n’est remplacé : seuls les champs vides et les éléments absents sont repris
            </label>
          )}
        </fieldset>

        <div className="modal-actions">
          <button type="button" onClick={() => setStep({ kind: 'choose' })} disabled={importing}>
            ← Autre dossier
          </button>
          <button type="button" className="btn-primary" disabled={importing || nothing || (into === 'new' && !newName.trim())} onClick={() => void runImport(folder)}>
            {importing ? 'Import en cours…' : 'Importer'}
          </button>
        </div>
      </>
    )
  }
}
