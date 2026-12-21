import type { Activity, Interaction, Product, ProductVersion, Project } from '../../api/types'

// Versions du produit et vue CONOPS de la mission map. Demande
// utilisateur : « avoir dans le graphique une vue claire du CONOPS du
// produit dans la mission map globale, car l'outil peut ne s'insérer que
// dans une partie du processus global à l'instant t » — puis « un champ
// "version" : l'utilisateur peut en créer des customs puis les
// sélectionner », « toutes les modifications doivent être dynamiques ».
//
// Décisions :
// - chaque activité (Cible) porte l'id de la version du produit à partir
//   de laquelle il la prend en charge, OUT_OF_PRODUCT, ou rien (non
//   précisée) ; les versions sont des objets {id, name} du produit, dans
//   l'ordre de livraison ;
// - rien de dérivé n'est stocké : périmètre à une version, interfaces et
//   synthèse sont recalculés à l'affichage — un renommage, un
//   réordonnancement ou une suppression se voit partout immédiatement ;
// - un id inconnu (version supprimée ailleurs) vaut « non précisée ».

export const OUT_OF_PRODUCT = 'out-of-product'

export type VersionState = { kind: 'unset' } | { kind: 'out' } | { kind: 'version'; version: ProductVersion; index: number }

export function versionState(activity: Pick<Activity, 'productVersionId'>, versions: ProductVersion[]): VersionState {
  const id = activity.productVersionId
  if (!id) return { kind: 'unset' }
  if (id === OUT_OF_PRODUCT) return { kind: 'out' }
  const index = versions.findIndex((v) => v.id === id)
  return index < 0 ? { kind: 'unset' } : { kind: 'version', version: versions[index], index }
}

// Activité qui attend une spécification : aucune SSS liée, et pas « Hors
// produit » (vue CONOPS) — le produit ne la prendra
// jamais en charge, lui générer des exigences serait faux. Une activité
// non précisée reste traitée comme avant ce champ.
export function awaitsSpecification(activity: Pick<Activity, 'traceLinks' | 'productVersionId'>): boolean {
  return activity.traceLinks.length === 0 && activity.productVersionId !== OUT_OF_PRODUCT
}

export function versionLabel(version: ProductVersion): string {
  return version.name.trim() || '(sans nom)'
}

export const OUT_OF_PRODUCT_LABEL = 'Hors produit'

// Code couleur par numéro de version (demandes utilisateur : « un code
// couleur par numéro de version », puis « des couleurs plus pastel, plus
// jolies, mais qu'on nuance bien »). La couleur suit le RANG de la version
// dans l'ordre de livraison — V1 = 1re couleur, V2 = 2e… —, en boucle
// au-delà de la palette. Dérivée, jamais stockée : réordonner les versions
// réattribue les couleurs par numéro, sans rien réécrire.
//
// Deux tons de la même teinte par version : `fill`, pastel, pour les
// SURFACES (fond d'étiquette, halo de carte, pastille, cellule Excel) ;
// `ink`, foncé, pour le TEXTE et les traits fins — un pastel seul ne se lit
// pas en texte, et une teinte vive seule n'est pas douce. Teintes espacées
// sur le cercle chromatique (les cinq premières les plus éloignées), aucune
// jaune (réservé à la sélection et aux interfaces du filtre) ni grise
// (« Hors produit »).
export interface VersionColor {
  fill: string
  ink: string
}

export const VERSION_PALETTE: VersionColor[] = [
  { fill: '#c7dbff', ink: '#1e40af' }, // bleu ciel
  { fill: '#ffd9bf', ink: '#9a3412' }, // pêche
  { fill: '#c3ecd4', ink: '#065f46' }, // menthe
  { fill: '#ded0ff', ink: '#5b21b6' }, // lavande
  { fill: '#ffcfe2', ink: '#9d174d' }, // rose
  { fill: '#beecf2', ink: '#155e75' }, // turquoise
  { fill: '#e0f0b8', ink: '#3f6212' }, // anis
  { fill: '#ffc9c4', ink: '#991b1b' }, // corail
]

export function versionColor(index: number): VersionColor {
  const n = VERSION_PALETTE.length
  return VERSION_PALETTE[((index % n) + n) % n]
}

// Couleur de la version d'une activité — null si non précisée ou hors
// produit (pas de numéro de version).
export function versionColorOf(activity: Pick<Activity, 'productVersionId'>, versions: ProductVersion[]): VersionColor | null {
  const state = versionState(activity, versions)
  return state.kind === 'version' ? versionColor(state.index) : null
}

// Variables CSS d'une couleur de version (styles des cartes, pastilles,
// numéros…).
export function versionColorStyle(color: VersionColor): Record<string, string> {
  return { '--version-fill': color.fill, '--version-ink': color.ink }
}

// Étiquette de version d'une activité, la même partout où elle apparaît
// (cartes du diagramme et leurs exports PNG, exports Excel) : nom de la
// version, « Hors produit », ou null (non précisée, ou version disparue).
export function versionTagOf(activity: Pick<Activity, 'productVersionId'>, versions: ProductVersion[]): string | null {
  const state = versionState(activity, versions)
  if (state.kind === 'out') return OUT_OF_PRODUCT_LABEL
  return state.kind === 'version' ? versionLabel(state.version) : null
}

// Filtre du diagramme : '' (désactivé), ALL_VERSIONS, ou l'id de la
// version « à l'instant t » (ce qui est pris en charge jusqu'à elle).
export const ALL_VERSIONS = 'all'

// Statut d'une activité pour le filtre :
// - covered : prise en charge à la version choisie (ou avant) ;
// - later : prévue dans une version ultérieure ;
// - out : hors produit ;
// - unset : non précisée (à qualifier).
export type CoverageStatus = 'covered' | 'later' | 'out' | 'unset'

export function coverageStatus(state: VersionState, selectedIndex: number): CoverageStatus {
  if (state.kind === 'unset') return 'unset'
  if (state.kind === 'out') return 'out'
  return state.index <= selectedIndex ? 'covered' : 'later'
}

export interface Coverage {
  // Version choisie (null : toutes).
  selected: ProductVersion | null
  status: Map<string, CoverageStatus>
  // Version de chaque activité qui en a une (badge).
  versionName: Map<string, string>
  // Interactions qui franchissent la frontière du produit : une extrémité
  // prise en charge, l'autre non — les interfaces du produit.
  interfaces: Set<string>
  counts: Record<CoverageStatus, number>
  total: number
}

// null si le filtre est désactivé ou désigne une version qui n'existe plus.
export function computeCoverage(
  variant: { activities: Activity[]; interactions: Interaction[] },
  versions: ProductVersion[],
  filter: string,
): Coverage | null {
  if (!filter) return null
  let selectedIndex = versions.length - 1
  let selected: ProductVersion | null = null
  if (filter !== ALL_VERSIONS) {
    selectedIndex = versions.findIndex((v) => v.id === filter)
    if (selectedIndex < 0) return null
    selected = versions[selectedIndex]
  }
  const status = new Map<string, CoverageStatus>()
  const versionName = new Map<string, string>()
  const counts: Record<CoverageStatus, number> = { covered: 0, later: 0, out: 0, unset: 0 }
  for (const activity of variant.activities) {
    const state = versionState(activity, versions)
    const s = coverageStatus(state, selectedIndex)
    status.set(activity.id, s)
    counts[s]++
    if (state.kind === 'version') versionName.set(activity.id, versionLabel(state.version))
  }
  const interfaces = new Set<string>()
  for (const interaction of variant.interactions) {
    const from = status.get(interaction.fromActivityId)
    const to = status.get(interaction.toActivityId)
    if (from === undefined || to === undefined) continue
    if ((from === 'covered') !== (to === 'covered')) interfaces.add(interaction.id)
  }
  return { selected, status, versionName, interfaces, counts, total: variant.activities.length }
}

// Rôle d'une interaction dans la vue CONOPS : interface du produit (une
// extrémité prise en charge, l'autre non), échange interne au produit, ou
// échange qui ne le concerne pas (à atténuer).
export type InteractionRole = 'interface' | 'internal' | 'outside'

export function interactionRole(coverage: Coverage, interaction: Pick<Interaction, 'id' | 'fromActivityId' | 'toActivityId'>): InteractionRole {
  if (coverage.interfaces.has(interaction.id)) return 'interface'
  return coverage.status.get(interaction.fromActivityId) === 'covered' && coverage.status.get(interaction.toActivityId) === 'covered'
    ? 'internal'
    : 'outside'
}

const plural = (n: number, singular: string, pluralForm: string) => `${n} ${n > 1 ? pluralForm : singular}`

export function coverageSummary(coverage: Coverage): string {
  const where = coverage.selected ? `En ${versionLabel(coverage.selected)}` : 'Toutes versions'
  const parts = [
    `${coverage.counts.covered}/${plural(coverage.total, 'activité prise', 'activités prises')} en charge par le produit`,
    plural(coverage.interfaces.size, 'interface', 'interfaces'),
  ]
  if (coverage.counts.later > 0) parts.push(`${plural(coverage.counts.later, 'prévue', 'prévues')} plus tard`)
  if (coverage.counts.out > 0) parts.push(`${coverage.counts.out} hors produit`)
  if (coverage.counts.unset > 0) parts.push(`${plural(coverage.counts.unset, 'non précisée', 'non précisées')}`)
  return `${where} : ${parts.join(' · ')}`
}

// --- Gestion des versions (édition du produit) ---

export function newVersionId(): string {
  return `ver_${crypto.randomUUID().slice(0, 8)}`
}

// Nom proposé pour une nouvelle version : « V<n> » libre suivant.
export function nextVersionName(versions: ProductVersion[]): string {
  const used = new Set(versions.map((v) => v.name.trim().toLowerCase()))
  let n = versions.length + 1
  while (used.has(`v${n}`)) n++
  return `V${n}`
}

export function addVersion(product: Product, name: string): { product: Product; version: ProductVersion } {
  const version = { id: newVersionId(), name: name.trim() || nextVersionName(product.versions) }
  return { product: { ...product, versions: [...product.versions, version] }, version }
}

export function renameVersion(product: Product, id: string, name: string): Product {
  return { ...product, versions: product.versions.map((v) => (v.id === id ? { ...v, name } : v)) }
}

export function moveVersion(product: Product, id: string, delta: -1 | 1): Product {
  const index = product.versions.findIndex((v) => v.id === id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= product.versions.length) return product
  const versions = [...product.versions]
  ;[versions[index], versions[target]] = [versions[target], versions[index]]
  return { ...product, versions }
}

export function removeVersion(product: Product, id: string): Product {
  return { ...product, versions: product.versions.filter((v) => v.id !== id) }
}

function clearActivities(activities: Activity[], versionId: string): Activity[] {
  if (!activities.some((a) => a.productVersionId === versionId)) return activities
  return activities.map((a) => {
    if (a.productVersionId !== versionId) return a
    const { productVersionId: _removed, ...rest } = a
    return rest
  })
}

// Version supprimée : ses activités redeviennent « non précisées » (Actuel
// et Cible). Renvoie le même objet si rien ne change (aucune sauvegarde
// inutile).
export function clearVersionFromProject(project: Project, versionId: string): Project {
  const activities = clearActivities(project.activities, versionId)
  const targetActivities = project.target ? clearActivities(project.target.activities, versionId) : undefined
  if (activities === project.activities && targetActivities === project.target?.activities) return project
  return {
    ...project,
    activities,
    ...(project.target && targetActivities ? { target: { ...project.target, activities: targetActivities } } : {}),
  }
}

// Nombre d'activités qui utilisent une version, et missions concernées
// (confirmation de suppression).
export function versionUsage(projects: Project[], versionId: string): { activities: number; missionNames: string[] } {
  let activities = 0
  const missionNames: string[] = []
  for (const p of projects) {
    const n = [...p.activities, ...(p.target?.activities ?? [])].filter((a) => a.productVersionId === versionId).length
    if (n > 0) {
      activities += n
      missionNames.push(p.name)
    }
  }
  return { activities, missionNames }
}
