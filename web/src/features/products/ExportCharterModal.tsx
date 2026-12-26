import { useState } from 'react'
import { CHARTER_FONTS, charterColor, DEFAULT_FONT, DEFAULT_TITLE_COLOR, loadCharter, saveCharter, type ExportCharter } from './exportCharter'

// Taille au-delà de laquelle un logo risque de ne pas tenir dans le
// stockage du navigateur (quelques Mo en tout).
const MAX_LOGO_BYTES = 400_000

// Charte de l'export Word (lot D) : nom de l'organisation, logo, mention de
// diffusion, couleur des titres, police — appliqués à la page de garde, aux
// titres, à l'en-tête et au pied de chaque page.
export function ExportCharterModal({ onClose }: { onClose: () => void }) {
  const [charter, setCharter] = useState<ExportCharter>(loadCharter)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ExportCharter>) => setCharter((c) => ({ ...c, ...patch }))

  function readLogo(file: File) {
    setError(null)
    if (file.size > MAX_LOGO_BYTES) {
      setError('Logo trop lourd (400 Ko au plus) : réduisez-le avant de l’importer.')
      return
    }
    const type = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpg' : null
    if (!type) {
      setError('Logo en PNG ou JPEG uniquement.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      const img = new Image()
      img.onload = () => set({ logo: { data: url.slice(url.indexOf(',') + 1), type, width: img.naturalWidth, height: img.naturalHeight } })
      img.onerror = () => setError('Image illisible.')
      img.src = url
    }
    reader.readAsDataURL(file)
  }

  const color = charterColor(charter.color) ?? DEFAULT_TITLE_COLOR
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal export-charter-modal" role="dialog" aria-label="Charte de l’export" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Charte de l’export Word</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>
        <p className="nl-hint">Appliquée à la page de garde, aux titres, à l’en-tête et au pied de chaque page. Gardée dans ce navigateur.</p>
        <label className="conops-field">
          <span>Organisation</span>
          <input value={charter.organisation ?? ''} placeholder="Ex. Service départemental d’incendie et de secours" onChange={(e) => set({ organisation: e.target.value })} />
        </label>
        <label className="conops-field">
          <span>Mention de diffusion</span>
          <input value={charter.classification ?? ''} placeholder="Ex. Diffusion restreinte" onChange={(e) => set({ classification: e.target.value })} />
        </label>
        <div className="export-charter-row">
          <label className="conops-field">
            <span>Couleur des titres</span>
            <input type="color" value={`#${color}`} onChange={(e) => set({ color: charterColor(e.target.value) })} />
          </label>
          <label className="conops-field">
            <span>Police</span>
            <select value={charter.font ?? DEFAULT_FONT} onChange={(e) => set({ font: e.target.value })}>
              {CHARTER_FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="conops-field">
          <span>Logo (page de garde)</span>
          {charter.logo && (
            <div className="export-charter-logo">
              <img src={`data:image/${charter.logo.type === 'jpg' ? 'jpeg' : 'png'};base64,${charter.logo.data}`} alt="Logo de l’organisation" />
              <button type="button" onClick={() => set({ logo: undefined })}>
                Retirer le logo
              </button>
            </div>
          )}
          <input type="file" accept="image/png,image/jpeg" aria-label="Importer un logo" onChange={(e) => e.target.files?.[0] && readLogo(e.target.files[0])} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              saveCharter(charter)
              onClose()
            }}
          >
            Enregistrer la charte
          </button>
        </div>
      </div>
    </div>
  )
}
