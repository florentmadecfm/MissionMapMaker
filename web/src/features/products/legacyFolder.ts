import JSZip from 'jszip'

// Import d'une ancienne version (LegacyImportModal) : lecture du dossier
// data choisi — dossier entier (input « webkitdirectory ») ou archive .zip
// de ce dossier. On ne garde que ce que l'import reprend : products.json
// et le project.json de chaque mission ; les sauvegardes horodatées
// (backups/) et le reste sont ignorés. Rien n'est interprété ici au-delà
// de l'aperçu (noms, nombres) : la reprise elle-même passe par le serveur
// et sa normalisation (internal/service/legacy_import.go).

export interface LegacyFile {
  path: string
  text: () => Promise<string>
}

export interface LegacyMissionSummary {
  id: string
  name: string
  productId?: string
  activities: number
  targetActivities: number | null
}

interface LegacyProductSummary {
  id: string
  name: string
}

export interface LegacyFolder {
  productsJson: string
  projects: string[]
  products: LegacyProductSummary[]
  missions: LegacyMissionSummary[]
  // Fichiers project.json illisibles (JSON abîmé) : signalés, pas importés.
  unreadable: string[]
}

const segments = (path: string) => path.replace(/\\/g, '/').split('/').filter(Boolean)
const basename = (path: string) => segments(path).at(-1) ?? ''

export function isLegacyFile(path: string): boolean {
  const parts = segments(path)
  if (parts.includes('backups') || parts.includes('__MACOSX')) return false
  const name = parts.at(-1)
  return name === 'products.json' || name === 'project.json'
}

export async function readLegacyFolder(files: LegacyFile[]): Promise<LegacyFolder> {
  const wanted = files.filter((f) => isLegacyFile(f.path))
  // products.json le moins profond : celui du dossier data, pas une copie
  // rangée plus bas.
  const productsFile = wanted.filter((f) => basename(f.path) === 'products.json').sort((a, b) => segments(a.path).length - segments(b.path).length)[0]
  const productsJson = productsFile ? await productsFile.text() : ''
  const products: LegacyProductSummary[] = []
  if (productsJson) {
    try {
      const parsed = JSON.parse(productsJson) as Record<string, { id?: string; name?: string }>
      for (const [id, p] of Object.entries(parsed ?? {})) products.push({ id, name: p?.name?.trim() || id })
    } catch {
      // products.json abîmé : les missions restent importables, sans les informations produit.
    }
  }
  const projects: string[] = []
  const missions: LegacyMissionSummary[] = []
  const unreadable: string[] = []
  const seen = new Set<string>()
  for (const f of wanted.filter((x) => basename(x.path) === 'project.json')) {
    const text = await f.text()
    try {
      const p = JSON.parse(text) as { id?: string; name?: string; productId?: string | null; activities?: unknown[]; target?: { activities?: unknown[] } | null }
      if (!p?.id || seen.has(p.id)) continue
      seen.add(p.id)
      projects.push(text)
      missions.push({
        id: p.id,
        name: p.name?.trim() || p.id,
        productId: p.productId ?? undefined,
        activities: p.activities?.length ?? 0,
        targetActivities: p.target ? (p.target.activities?.length ?? 0) : null,
      })
    } catch {
      unreadable.push(f.path)
    }
  }
  missions.sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  products.sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  return { productsJson, projects, products, missions, unreadable }
}

// Fichiers d'un dossier choisi (input webkitdirectory) : chemin relatif.
export function filesFromInput(list: FileList | File[]): LegacyFile[] {
  return [...list].map((f) => ({ path: f.webkitRelativePath || f.name, text: () => f.text() }))
}

export async function filesFromZip(data: Blob | ArrayBuffer): Promise<LegacyFile[]> {
  const zip = await JSZip.loadAsync(data)
  return Object.values(zip.files)
    .filter((e) => !e.dir)
    .map((e) => ({ path: e.name, text: () => e.async('string') }))
}

// Missions d'une source : celles d'un ancien produit, ou celles qui n'en
// avaient pas (ou dont le produit manque au dossier).
export const NO_PRODUCT = ''
export function missionsOf(folder: LegacyFolder, sourceProductId: string): LegacyMissionSummary[] {
  const known = new Set(folder.products.map((p) => p.id))
  return folder.missions.filter((m) => (sourceProductId === NO_PRODUCT ? !m.productId || !known.has(m.productId) : m.productId === sourceProductId))
}

// Ce que l'import a ajouté, en une phrase.
const ADDED_LABELS: [string, string, string][] = [
  ['kpis', 'mesure d’efficacité', 'mesures d’efficacité'],
  ['specifications', 'exigence', 'exigences'],
  ['testScenarios', 'test', 'tests'],
  ['userStories', 'User Story', 'User Stories'],
  ['versions', 'version du produit', 'versions du produit'],
  ['differentiators', 'différenciateur', 'différenciateurs'],
  ['pillars', 'pilier', 'piliers'],
  ['conops.scenarios', 'scénario', 'scénarios'],
  ['conops.hypotheses', 'hypothèse', 'hypothèses'],
  ['conops.risks', 'risque', 'risques'],
  ['conops.decisions', 'décision', 'décisions'],
]
export function addedSummary(added: Record<string, number>, filled: string[]): string {
  const parts = ADDED_LABELS.filter(([k]) => (added[k] ?? 0) > 0).map(([k, one, many]) => `${added[k]} ${added[k] > 1 ? many : one}`)
  if (filled.length > 0) parts.push(`${filled.length} champ${filled.length > 1 ? 's' : ''} de texte`)
  return parts.length > 0 ? parts.join(', ') : 'aucune information produit nouvelle'
}
