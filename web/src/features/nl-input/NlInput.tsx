import { useRef, useState } from 'react'
import { classifyGenerationError } from '../../api/generationErrors'
import type { Project } from '../../api/types'
import { Spinner } from '../../components/Spinner'
import { generateAndMerge } from './generateUpdate'
import { extractPdfText, type PdfExtractionProgress } from './pdfText'

interface Props {
  project: Project
  onChange: (project: Project) => void
  // Reçoit le projet (variante affichée) tel qu'après la génération — le
  // shell en a besoin pour enchaîner, le cas échéant, la génération des
  // SSS/User Stories/tests de la Cible (ProjectShell.handleNlGenerated).
  onGenerated: (updated: Project) => void
}

// Doit rester cohérent avec maxTextLength côté serveur
// (internal/service/generate_service.go) : au-delà, la génération est de
// toute façon rejetée, autant tronquer et prévenir tout de suite plutôt
// que de laisser échouer l'appel.
const MAX_TEXT_LENGTH = 20000

const EXAMPLE =
  "Le fonctionnement d'un restaurant : les personas sont les clients, les serveurs, le sommelier, les cuisiniers, " +
  "les plongeurs et le manager de salle. Le processus se déroule en cinq phases : la réservation, l'arrivée des " +
  "clients, le repas, le paiement, puis le départ. " +
  "Pendant la réservation, le client réserve une table et le serveur confirme la réservation. " +
  "À l'arrivée, le manager vérifie la disponibilité des tables, le serveur accueille et installe les clients, " +
  "et le sommelier présente la carte des vins. " +
  "Pendant le repas, le serveur prend la commande et transmet un bon de commande au cuisinier ; le sommelier " +
  "conseille un accord mets-vins ; le cuisinier prépare les plats et gère aussi les allergies alimentaires en " +
  "tenant compte des alertes transmises par le serveur ; le serveur sert ensuite les plats, puis vérifie la " +
  "satisfaction des clients et signale toute réclamation au manager, qui la traite ; le plongeur débarrasse et " +
  "lave la vaisselle. " +
  "Au moment de payer, le client demande l'addition et le serveur la prépare ; si le client conteste le montant, " +
  "le manager valide une remise avant que le serveur encaisse le paiement, sinon le serveur encaisse directement. " +
  "Au départ, le plongeur débarrasse et nettoie la table, et le serveur remercie et salue les clients."

// L'OCR (tesseract.js) est nettement plus lent que la lecture du texte
// natif — un libellé générique "Lecture du PDF…" laisserait croire à un
// blocage sur un document de plusieurs pages scannées. mode indique la
// branche empruntée pour la page en cours (voir pdfText.ts).
function pdfButtonLabel(progress: PdfExtractionProgress | null): string {
  if (!progress) return 'Lecture du PDF…'
  const { page, totalPages, mode } = progress
  switch (mode) {
    case 'ocr':
      return `OCR page ${page}/${totalPages}…`
    case 'schema':
      return `Analyse schéma page ${page}/${totalPages}…`
    default:
      return `Lecture page ${page}/${totalPages}…`
  }
}

export function NlInput({ project, onChange, onGenerated }: Props) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notConfigured, setNotConfigured] = useState(false)
  const [rateLimited, setRateLimited] = useState(false)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [pdfProgress, setPdfProgress] = useState<PdfExtractionProgress | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [pdfInfo, setPdfInfo] = useState<string | null>(null)
  const [noEffect, setNoEffect] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function handleGenerate() {
    if (!text.trim()) return
    setLoading(true)
    setError(null)
    setNotConfigured(false)
    setRateLimited(false)
    setNoEffect(false)
    try {
      const { project: updated, changed } = await generateAndMerge(project, text)
      if (!changed) {
        // Rien n'a pu être ajouté/modifié (ébauche vide, ou noms d'acteur/
        // phase/activité non reconnus) : le laisser passer pour un succès
        // silencieux donnerait l'impression d'un bug plutôt que d'inviter
        // à reformuler — voir mergeDraft.ts/MergeResult. Le texte est
        // conservé pour permettre un ajustement sans tout retaper.
        setNoEffect(true)
        return
      }
      onChange(updated)
      onGenerated(updated)
    } catch (e) {
      switch (classifyGenerationError(e)) {
        case 'not-configured':
          setNotConfigured(true)
          break
        case 'rate-limited':
          setRateLimited(true)
          break
        default:
          setError(String(e))
      }
    } finally {
      setLoading(false)
    }
  }

  async function handlePdfSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // permet de reselectionner le même fichier après un échec
    if (!file) return

    setPdfLoading(true)
    setPdfProgress(null)
    setPdfError(null)
    setPdfInfo(null)
    let ocrPages = 0
    try {
      const extracted = (
        await extractPdfText(file, (progress) => {
          setPdfProgress(progress)
          if (progress.mode === 'ocr') ocrPages++
        })
      ).trim()
      if (!extracted) {
        setPdfError(
          "Aucun texte n'a pu être extrait de ce PDF, même par OCR — vérifiez qu'il contient bien des pages lisibles (texte net, sans rotation).",
        )
        return
      }
      const truncated = extracted.length > MAX_TEXT_LENGTH
      // Le mode 'schema' de la progression signale une simple TENTATIVE
      // d'analyse (voir pdfText.ts) — la plupart n'ajoutent rien de neuf
      // (schéma décoratif, logo déjà dans le texte natif). Compter les
      // marqueurs effectivement présents dans le texte final donne le
      // vrai nombre de pages où du contenu a été ajouté, plutôt que de
      // prétendre à tort qu'un ajout a eu lieu sur chaque page analysée.
      const schemaMarker = '[Texte détecté dans un schéma/diagramme de la page '
      const schemaPagesWithContent = extracted.split(schemaMarker).length - 1
      const notes = [
        ocrPages > 0 && `dont ${ocrPages} page(s) via OCR`,
        schemaPagesWithContent > 0 && `texte de schéma ajouté sur ${schemaPagesWithContent} page(s)`,
      ].filter(Boolean)
      setText(truncated ? extracted.slice(0, MAX_TEXT_LENGTH) : extracted)
      setPdfInfo(
        `Texte extrait de « ${file.name} » (${extracted.length} caractères)` +
          (notes.length > 0 ? ` ${notes.join(', ')} (relisez ces passages avec attention)` : '') +
          (truncated ? `, tronqué à ${MAX_TEXT_LENGTH} caractères — relisez avant de générer.` : '.'),
      )
    } catch (err) {
      setPdfError(`Échec de la lecture du PDF : ${String(err)}`)
    } finally {
      setPdfLoading(false)
      setPdfProgress(null)
    }
  }

  return (
    <div className="nl-input">
      <p className="nl-hint">
        Décrivez le processus en langage naturel (personas, phases, qui fait quoi, ce qui est échangé), ou chargez un
        PDF dont le contenu sera extrait dans la zone ci-dessous (texte natif, ou OCR si le PDF est scanné). Claude
        propose une ébauche que vous pourrez relire et modifier dans l'onglet Édition avant de sauvegarder.
      </p>
      <textarea
        rows={8}
        maxLength={MAX_TEXT_LENGTH}
        placeholder="Ex. le fonctionnement d'un restaurant..."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {/* Ordre pensé comme un flux de gauche à droite : d'abord remplir la
          zone de texte (PDF ou exemple), puis lancer la génération —
          plutôt que l'action finale en premier, avant même d'avoir de
          quoi générer quoi que ce soit. */}
      <div className="nl-actions">
        <input ref={fileInputRef} type="file" accept="application/pdf" hidden onChange={handlePdfSelected} />
        <button type="button" onClick={() => fileInputRef.current?.click()} disabled={loading || pdfLoading}>
          {pdfLoading ? pdfButtonLabel(pdfProgress) : 'Charger un PDF'}
        </button>
        <button type="button" onClick={() => setText(EXAMPLE)} disabled={loading}>
          Charger l'exemple restaurant
        </button>
        <button
          type="button"
          className={`btn-primary${loading ? ' btn-loading' : ''}`}
          onClick={handleGenerate}
          disabled={loading || !text.trim()}
        >
          {loading ? (
            <>
              <Spinner /> Génération…
            </>
          ) : (
            'Générer'
          )}
        </button>
      </div>

      {pdfError && <p className="error">{pdfError}</p>}
      {pdfInfo && <p className="generate-info">{pdfInfo}</p>}

      {notConfigured && (
        <div className="nl-warning">
          Génération indisponible : aucune clé API n'est configurée. Ouvrez <strong>Paramètres</strong> en bas de
          la barre latérale pour en saisir une, ou utilisez la saisie manuelle dans l'onglet Édition.
        </div>
      )}
      {rateLimited && (
        <div className="nl-warning">
          Le fournisseur LLM limite temporairement le nombre d'appels (429) — réessayez dans quelques instants, ou
          changez de fournisseur depuis <strong>Paramètres</strong> si cela persiste.
        </div>
      )}
      {noEffect && (
        <div className="nl-warning">
          Cette demande n'a entraîné aucun ajout ni modification détectable — reformulez-la en étant plus explicite
          (par ex. en reprenant les noms exacts des personas/phases/activités déjà présents), ou apportez le
          changement manuellement dans l'onglet Édition.
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
