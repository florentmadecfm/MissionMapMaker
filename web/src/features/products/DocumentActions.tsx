import { useId, type ReactNode } from 'react'
import { BadgeCheck, ChevronDown, FileDown, FileText, MessageSquareText, Palette, Printer, Sparkles, type LucideIcon } from 'lucide-react'
import { HeaderMenu } from '../project-shell/HeaderMenu'
import { Spinner } from '../../components/Spinner'

// Actions du document (onglet Exporter, étape Rédiger) — demande
// utilisateur : six boutons côte à côte en haut à droite (Word, charte,
// impression, IA ×2, validation) faisaient un bloc touffu, sans ordre.
// Désormais : l'action la plus courante en bouton principal, le reste
// dans un menu « Actions » rangé en trois groupes (Exporter, IA,
// Validation), chaque entrée avec une ligne d'explication. Des groupes
// titrés plutôt que des sous-menus en cascade : six entrées tiennent dans
// un seul panneau, et un sous-menu qui s'ouvre au survol ne marche pas au
// doigt sur un téléphone.

interface AiAction {
  run: () => void
  busy: boolean
  disabled?: boolean
}

interface Props {
  exporting: boolean
  onExportWord: () => void
  onPrint: () => void
  printing: boolean
  onCharter: () => void
  // Absentes en lecture seule ou sans missions chargées.
  fill?: AiAction & { count: number }
  proofread?: AiAction
  onValidate?: () => void
}

export function DocumentActions({ exporting, onExportWord, onPrint, printing, onCharter, fill, proofread, onValidate }: Props) {
  // Le menu se ferme au clic : ce qui tourne encore se lit à côté.
  const busy = exporting ? 'Export en cours (cartes des missions)…' : fill?.busy ? 'L’IA rédige les champs vides…' : proofread?.busy ? 'L’IA relit le document…' : null
  return (
    <div className="conops-header-actions document-actions">
      {busy && (
        <span className="document-actions-busy" role="status">
          <Spinner /> {busy}
        </span>
      )}
      <button type="button" className="btn-primary document-actions-main" disabled={exporting} onClick={onExportWord}>
        <FileDown size={16} aria-hidden="true" />
        Exporter (Word)
      </button>
      <HeaderMenu
        trigger={
          <>
            Actions <ChevronDown size={15} aria-hidden="true" />
          </>
        }
        triggerClassName="document-actions-trigger"
        triggerLabel="Actions du document"
        dropdownClassName="header-menu-dropdown document-actions-menu"
      >
        <MenuGroup label="Exporter">
          <MenuItem icon={FileText} label="Document Word (.docx)" hint="Le document complet, cartes des missions comprises" disabled={exporting} onClick={onExportWord} />
          <MenuItem icon={Printer} label="Imprimer / PDF" hint="Par la boîte d’impression du navigateur (« Enregistrer au format PDF »)" disabled={printing} onClick={onPrint} />
          <MenuItem icon={Palette} label="Charte de l’export…" hint="Organisation, logo, mention de diffusion, couleur, police" onClick={onCharter} />
        </MenuGroup>
        {(fill || proofread) && (
          <MenuGroup label="IA">
            {fill && (
              <MenuItem
                icon={Sparkles}
                ai
                label={`✨ Combler les manques (${fill.count})`}
                hint="Un premier jet de chaque champ encore vide, à partir du document ; marqué ✨ jusqu’à sa relecture"
                disabled={fill.busy || fill.disabled}
                onClick={fill.run}
              />
            )}
            {proofread && (
              <MenuItem
                icon={MessageSquareText}
                label="Faire relire (IA)"
                hint="Relu comme l’exploitant le lira (clarté, jargon, cohérence) ; remarques déposées en commentaires"
                disabled={proofread.busy || proofread.disabled}
                onClick={proofread.run}
              />
            )}
          </MenuGroup>
        )}
        {onValidate && (
          <MenuGroup label="Validation">
            <MenuItem icon={BadgeCheck} label="Valider et figer…" hint="Relecteurs, validation par l’exploitant, version figée" onClick={onValidate} />
          </MenuGroup>
        )}
      </HeaderMenu>
    </div>
  )
}

function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="document-actions-group" role="group" aria-label={label}>
      <span className="document-actions-group-label" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  )
}

// Le nom accessible est le libellé seul (les tests et lecteurs d'écran
// le retrouvent tel quel) ; la ligne d'explication en est la description.
function MenuItem({ icon: Icon, label, hint, onClick, disabled, ai }: { icon: LucideIcon; label: string; hint: string; onClick: () => void; disabled?: boolean; ai?: boolean }) {
  const hintId = useId()
  return (
    <button type="button" className={`document-actions-item${ai ? ' is-ai' : ''}`} aria-label={label} aria-describedby={hintId} disabled={disabled} onClick={onClick}>
      <Icon size={16} aria-hidden="true" />
      <span className="document-actions-text">
        <span className="document-actions-label">{label.replace(/^✨ /, '')}</span>
        <span id={hintId} className="document-actions-hint">
          {hint}
        </span>
      </span>
    </button>
  )
}
