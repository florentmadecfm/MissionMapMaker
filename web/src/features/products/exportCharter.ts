// Charte de l'export Word du CONOPS (lot D de l'audit : l'export Word ne
// suivait aucun modèle d'organisation). Ce qu'une organisation impose à
// ses documents : son nom, son logo, la mention de diffusion, la couleur
// des titres et la police. Gardée dans le navigateur (localStorage) :
// réglage de l'utilisateur tant qu'il n'existe pas de paramètres partagés
// (lot E, comptes).

export interface ExportCharter {
  organisation?: string
  // Mention de diffusion (ex. « Diffusion restreinte »), en en-tête et en
  // pied de page de chaque page.
  classification?: string
  // Couleur des titres, « RRGGBB » (sans #).
  color?: string
  font?: string
  // Logo de la page de garde : base64 sans préfixe, et sa taille en pixels.
  logo?: { data: string; type: 'png' | 'jpg'; width: number; height: number }
}

export const CHARTER_FONTS = ['Calibri', 'Arial', 'Helvetica', 'Times New Roman', 'Georgia', 'Marianne']
export const DEFAULT_TITLE_COLOR = '1D2A37'
export const DEFAULT_FONT = 'Calibri'

const KEY = 'mmm-export-charter'

// « #1d2a37 » ou « 1D2A37 » → « 1D2A37 » ; toute autre valeur est ignorée.
export function charterColor(value?: string): string | undefined {
  const v = value?.trim().replace(/^#/, '')
  return v && /^[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : undefined
}

export function loadCharter(): ExportCharter {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as ExportCharter) : {}
  } catch {
    return {}
  }
}

export function saveCharter(charter: ExportCharter): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(charter))
  } catch {
    // stockage indisponible (navigation privée, quota — un logo trop lourd) : la charte ne survivra pas au rechargement
  }
}

// Texte de l'en-tête de chaque page : organisation — mention de diffusion.
export function charterHeaderText(charter: ExportCharter): string {
  return [charter.organisation?.trim(), charter.classification?.trim()].filter(Boolean).join(' — ')
}

// Lot F (audit : « le PDF n'a ni en-tête ni pied de page ») : boîtes de
// marge de la page imprimée — titre du document et mention de la charte en
// haut, mention de diffusion et numéro de page en bas. Injectées le temps
// de l'impression (Chromium ≥ 131, Firefox ≥ 138 ; ignorées ailleurs, le
// document s'imprime alors comme avant).
const cssString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`

export function printPageCss(title: string, charter: ExportCharter): string {
  const header = charterHeaderText(charter)
  const classification = charter.classification?.trim() ?? ''
  const box = 'font-size: 8.5pt; color: #64748b;'
  return [
    '@page {',
    '  margin: 18mm 15mm;',
    `  @top-left { content: ${cssString(title)}; ${box} }`,
    header ? `  @top-right { content: ${cssString(header)}; ${box} }` : '',
    classification ? `  @bottom-left { content: ${cssString(classification)}; ${box} }` : '',
    `  @bottom-right { content: "Page " counter(page) " / " counter(pages); ${box} }`,
    '}',
  ]
    .filter(Boolean)
    .join('\n')
}

