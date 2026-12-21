import type { Product, ProductVersion, Project } from '../../api/types'
import { versionColorOf, versionTagOf } from '../products/productVersions'
import { traceForSpecIds } from '../products/traceability'

export const LANE_LABEL_WIDTH = 190
// Assez haut pour l'emoji illustratif d'une phase (mode storyboard,
// ADR-059) au-dessus de son nom — une phase sans icône garde simplement
// son nom centré dans cette même hauteur, sans repli visuel forcé.
export const PHASE_HEADER_HEIGHT = 112
// Largeur d'une sous-colonne : l'espace réservé à une activité au sein
// d'une phase. Une phase qui a besoin de plusieurs sous-colonnes (voir
// computeLayout) voit sa largeur totale — et son en-tête — s'étendre d'un
// multiple de SUBCOLUMN_WIDTH plutôt que de rester figée à une seule.
export const SUBCOLUMN_WIDTH = 300
// Hauteur d'une sous-ligne : l'espace réservé à une activité au sein de la
// ligne d'un acteur. Un acteur qui a plusieurs sous-lignes (Actor.subLanes,
// ou une activité positionnée sur Activity.subRow > 0) voit sa ligne totale
// — et son en-tête — s'étendre d'un multiple de SUBLANE_HEIGHT, symétrique
// de SUBCOLUMN_WIDTH mais sur l'axe vertical.
export const SUBLANE_HEIGHT = 160
export const CARD_MARGIN = 16
// Largeur fixe (voir .activity-card en CSS) et hauteur approximative d'une
// carte d'activité, utilisées uniquement pour estimer un point central par
// carte (repère du dégradé des flèches, cf. LayoutEdge.gradient) : la
// hauteur réelle varie légèrement avec le contenu, mais une approximation
// suffit pour orienter un dégradé de couleur.
// Exportées : réutilisées par ProcessDiagram.tsx pour convertir la
// position de dépose d'une carte glissée-déposée en cellule (acteur,
// phase) cible — voir computeDropTarget.
export const CARD_WIDTH = 210
export const CARD_HEIGHT_ESTIMATE = 60

// Espace encore libre dans une case (sous-colonne/sous-ligne) une fois la
// carte posée à sa position par défaut (voir CARD_MARGIN ci-dessus) :
// borne le décalage fin (Activity.offsetX/offsetY, ADR-051) pour qu'une
// carte nudgée ne chevauche jamais la case voisine. CARD_HEIGHT_ESTIMATE
// n'étant qu'une approximation (voir plus haut), la borne verticale l'est
// aussi — tolérable pour un simple ajustement visuel.
export const MAX_OFFSET_X = SUBCOLUMN_WIDTH - CARD_WIDTH - CARD_MARGIN
export const MAX_OFFSET_Y = SUBLANE_HEIGHT - CARD_HEIGHT_ESTIMATE - CARD_MARGIN

// Hauteur de la ligne de synthèse des points de friction, tout en bas du
// diagramme (une cellule par phase, largeur alignée sur PhaseHeaderNode —
// voir computeLayout) : fixe plutôt que dépendante du nombre de points de
// friction de chaque phase (qui varie), avec défilement interne
// (overflow-y, voir process-diagram.css) au-delà — même compromis que
// CARD_HEIGHT_ESTIMATE ailleurs dans ce fichier, simplicité du calcul de
// disposition plutôt qu'une hauteur dynamique par cellule.
export const PAIN_POINT_ROW_HEIGHT = 160

// Hauteur (en pixels internes du canevas) réservée au nœud de la ligne de
// visibilité (VisibilityLineNode, service blueprint, ADR-064) — le trait
// lui-même est centré verticalement dans cette hauteur (voir CSS), pour
// qu'il tombe exactement sur la frontière entre le dernier acteur
// front-stage et le premier back-stage plutôt que de déborder sur l'un
// des deux.
export const VISIBILITY_LINE_HEIGHT = 20

// Hauteur (en pixels internes du canevas) du nœud combinant durée et
// courbe de satisfaction par phase (SatisfactionRowNode, ADR-065) —
// positionné en Y NÉGATIF (juste au-dessus des en-têtes de phase, y=0)
// plutôt que de décaler tout le reste du diagramme vers le bas : aucun
// autre calcul de position (acteurs, activités, ligne de visibilité...)
// n'a donc besoin d'en tenir compte.
export const SATISFACTION_ROW_HEIGHT = 92
// Zone interne du nœud ci-dessus réservée au tracé de la courbe elle-même
// (au-dessus de la ligne de texte "durée") : SatisfactionRowNode mappe un
// score de 1 (bas) à 5 (haut) sur cette hauteur.
export const SATISFACTION_CURVE_HEIGHT = 56

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

// Largeur du bouton "+" ajouté après la dernière phase, pour ajouter une
// phase (en tête) ou une activité pour l'acteur de la ligne (le reste de
// la colonne) directement depuis le diagramme — voir ProcessDiagram.tsx.
export const ADD_LANE_WIDTH = 130

// Nombre de points d'ancrage répartis verticalement de chaque côté d'une
// carte d'activité (voir nodes.tsx) : plusieurs interactions partant/
// arrivant sur le même acteur/activité sont ainsi réparties sur des
// points différents plutôt que de toutes converger au même endroit, ce
// qui évite que les flèches se superposent.
export const HANDLES_PER_SIDE = 3

export interface LayoutNode {
  id: string
  type:
    | 'phaseHeader'
    | 'actorHeader'
    | 'activity'
    | 'addPhase'
    | 'addActivity'
    | 'painPointRowLabel'
    | 'painPointCell'
    | 'visibilityLine'
    | 'satisfactionRow'
    | 'laneGrid'
  position: { x: number; y: number }
  data: Record<string, unknown>
  // Seules les cartes d'activité sont déplaçables (glisser-déposer pour
  // réassigner acteur/phase, voir computeDropTarget) ; les en-têtes de
  // ligne/colonne restent fixes.
  draggable: boolean
  selectable: boolean
}

// Un point de friction affiché dans la ligne de synthèse (PainPointCellNode,
// voir nodes.tsx) : conserve le contexte (acteur, activité) perdu par le
// simple regroupement par phase, pour rester lisible une fois sorti de sa
// carte d'origine.
export interface PainPointRowEntry {
  activityId: string
  activityName: string
  actorName: string
  actorColor: string
  text: string
}

// Une entrée par phase dans le nœud combiné durée/satisfaction
// (SatisfactionRowNode, ADR-065) — x/width en coordonnées LOCALES au
// nœud (déjà égales aux coordonnées absolues du canevas puisque ce nœud
// est positionné en x=0, même patron que VisibilityLineNode).
export interface PhaseMetricEntry {
  id: string
  x: number
  width: number
  duration: string
  satisfactionScore: number
}

export interface LayoutEdge {
  id: string
  source: string
  target: string
  sourceHandle: string
  targetHandle: string
  label: string
  // Condition sous laquelle cette interaction se produit (embranchement,
  // ADR-060) — vide pour un flux normal, systématique.
  condition: string
  // Preuve(s) physique(s) perceptibles par le client lors de cet échange
  // (service blueprint, ADR-071) — vide si non renseignée.
  physicalEvidence: string
  // Couleur de l'acteur au départ (source) et à l'arrivée (target) de
  // l'interaction : les deux bouts de la flèche restent identifiables même
  // quand ils traversent plusieurs acteurs, en écho à la couleur de bordure
  // des cartes d'activité (voir nodes.tsx).
  sourceColor: string
  targetColor: string
  // Repères (en coordonnées internes du canevas, "userSpaceOnUse") du
  // centre de la carte de départ et de celle d'arrivée : sert d'axe au
  // dégradé de couleur de la flèche. Un dégradé en pourcentage relatif à
  // la boîte englobante du tracé (objectBoundingBox) ne fonctionne pas ici
  // : les tracés "smoothstep" sont faits de segments droits horizontaux ou
  // verticaux, dont la boîte englobante a une largeur ou une hauteur nulle
  // sur ces segments — un dégradé objectBoundingBox y devient invisible.
  gradient: { x1: number; y1: number; x2: number; y2: number }
  // Nombre de caractères disponibles pour le libellé SANS déborder sur la
  // carte voisine (voir MAX_EDGE_LABEL_LENGTH, edgeRendering.ts) — calculé
  // uniquement pour une interaction entre deux activités de la MÊME ligne
  // (même acteur, tracé horizontal direct) : c'est le seul cas où le
  // libellé occupe un couloir de largeur connue et fixe (l'écart réel
  // entre les deux cartes, pas juste une estimation). undefined partout
  // ailleurs (tracé vertical/diagonal) : le libellé y dispose de plus de
  // marge de manœuvre, la limite par défaut suffit.
  maxLabelChars?: number
}

// Estimation prudente de la largeur d'un caractère du libellé d'une
// flèche (police 11px, graisse 600 — voir labelStyle, edgeRendering.ts) :
// mieux vaut sous-estimer légèrement le nombre de caractères qui tiennent
// (libellé un peu plus tronqué que nécessaire) que le surestimer (libellé
// qui déborde quand même sur la carte voisine, l'exact problème que ce
// calcul cherche à éviter).
const EDGE_LABEL_CHAR_WIDTH = 7.2
// Marge horizontale du fond du libellé (labelBgPadding, edgeRendering.ts)
// des DEUX côtés, plus une marge de sécurité supplémentaire : le texte
// réel n'est jamais parfaitement monospace, un caractère large (M, W...)
// isolé peut dépasser l'estimation moyenne ci-dessus.
const EDGE_LABEL_SAFETY_MARGIN = 24
const MIN_LABEL_CHARS = 6

// Longueur de libellé maximale pour une interaction entre deux activités
// de la même ligne, à partir de l'écart RÉEL (en pixels) entre les deux
// cartes — voir LayoutEdge.maxLabelChars ci-dessus. Peut dépasser la
// limite par défaut (MAX_EDGE_LABEL_LENGTH, edgeRendering.ts) quand les
// deux activités sont loin l'une de l'autre (plusieurs phases sans
// activité de cet acteur entre les deux) : edgeRendering.ts prend de
// toute façon le plus petit des deux.
function maxLabelCharsForGap(gapPx: number): number {
  return Math.max(MIN_LABEL_CHARS, Math.floor((gapPx - EDGE_LABEL_SAFETY_MARGIN) / EDGE_LABEL_CHAR_WIDTH))
}

// Résout, pour chaque activité, sa sous-colonne finale au sein de sa
// cellule (acteur, phase, sous-ligne — voir `subRow`, chaque sous-ligne
// empile ses propres sous-colonnes indépendamment des autres). Les
// activités dont `column` a été fixé explicitement (> 0, via
// glisser-déposer — voir ProcessDiagram.tsx) gardent cette valeur telle
// quelle, même seules dans leur cellule : c'est ce qui permet à une
// activité isolée de s'aligner sur une sous-colonne qu'un autre acteur a
// fait apparaître dans la phase. Les autres (`column` à 0, la valeur par
// défaut y compris pour les projets enregistrés avant l'introduction de
// ce champ) sont réparties automatiquement, dans leur ordre relatif
// (`order`), sur les sous-colonnes encore libres de leur acteur dans
// cette phase — en sautant celles déjà prises par une activité du même
// acteur positionnée explicitement.
function resolveColumns(activities: Project['activities']): Map<string, number> {
  const byCell = new Map<string, Project['activities']>()
  for (const activity of activities) {
    const key = `${activity.actorId}:${activity.phaseId}:${Math.max(activity.subRow, 0)}`
    const list = byCell.get(key) ?? []
    list.push(activity)
    byCell.set(key, list)
  }

  const result = new Map<string, number>()
  for (const cellActivities of byCell.values()) {
    const sorted = [...cellActivities].sort((a, b) => a.order - b.order)
    const usedColumns = new Set<number>()
    for (const a of sorted) {
      if (a.column > 0) {
        result.set(a.id, a.column)
        usedColumns.add(a.column)
      }
    }
    let nextFree = 0
    for (const a of sorted) {
      if (a.column > 0) continue
      while (usedColumns.has(nextFree)) nextFree++
      result.set(a.id, nextFree)
      usedColumns.add(nextFree)
      nextFree++
    }
  }
  return result
}

// Calcule une disposition en swimlanes : les phases forment les colonnes
// (triées par `order`), les acteurs forment les lignes, et chaque activité
// est placée dans la cellule (acteur, phase, sous-ligne) correspondante.
//
// Quand un acteur a plusieurs activités concurrentes dans la même phase
// (même sous-ligne), celles-ci sont réparties sur des sous-colonnes côte
// à côte plutôt qu'empilées verticalement dans une case étroite : la
// phase s'élargit d'autant (jusqu'à la plus grande sous-colonne utilisée
// par n'importe quel acteur dans cette phase — voir resolveColumns).
// Symétriquement, un acteur peut avoir plusieurs sous-lignes (réservées
// manuellement via Actor.subLanes, ou occupées via Activity.subRow) : sa
// ligne s'étend alors d'autant, sur toute la largeur du diagramme (toutes
// les phases partagent les mêmes sous-lignes d'un acteur donné) — ce qui
// garde le diagramme lisible même quand une phase ou un acteur concentre
// beaucoup d'activités.
// validKpiIds (Phase 3 du plan Produit/Vision/KPI) : ensemble des ids de
// KPI réellement connus du produit associé à la mission (résolu par
// ProjectShell.tsx/ProcessDiagram.tsx) — absent (undefined, ex. appelants
// sans contexte produit comme ReadOnlyProcessDiagram.tsx, ou le second
// appel interne de ProcessDiagram.tsx qui ne calcule qu'une position) :
// aucun KPI compté plutôt qu'une longueur brute potentiellement gonflée
// par un id orphelin (KPI supprimé du produit depuis).
// product (optionnel) : sert à compter, par activité, les User Stories
// Gherkin et les tests V&V des spécifications qu'elle trace (voir
// traceability.ts) — absent, ces compteurs restent à 0.
export function computeLayout(
  project: Project,
  validKpiIds?: Set<string>,
  product?: (Pick<Product, 'specifications' | 'userStories' | 'testScenarios'> & { versions?: ProductVersion[] }) | null,
): { nodes: LayoutNode[]; edges: LayoutEdge[] } {
  const phases = [...project.phases].sort((a, b) => a.order - b.order)
  // Acteurs front-stage (visibles/en interaction directe avec le client)
  // groupés avant les back-stage (support interne) — tri STABLE, qui
  // conserve l'ordre relatif au sein de chaque groupe tel qu'il était dans
  // project.actors, pour ne rien bouleverser d'autre que ce regroupement
  // (voir Actor.backstage, ADR-064). La ligne de visibilité elle-même est
  // dessinée plus bas (visibilityLine), une fois actorOffsets connu.
  const actors = [...project.actors].sort((a, b) => Number(Boolean(a.backstage)) - Number(Boolean(b.backstage)))

  const phaseIndex = new Map(phases.map((p, i) => [p.id, i]))
  const actorIndex = new Map(actors.map((a, i) => [a.id, i]))
  const actorById = new Map(actors.map((a) => [a.id, a]))

  // Voir le commentaire sur validKpiIds ci-dessus.
  const countValidKpis = (ids: string[]) => (validKpiIds ? ids.filter((id) => validKpiIds.has(id)).length : 0)

  const activityColumn = resolveColumns(project.activities)

  // Largeur de chaque phase : un multiple de SUBCOLUMN_WIDTH couvrant la
  // plus grande sous-colonne effectivement utilisée dans cette phase
  // (explicite ou auto-assignée), au moins `phase.subColumns` (réservation
  // manuelle, voir ProcessDiagram.tsx), au moins 1.
  const subColumnsByPhase = new Map<string, number>()
  for (const phase of phases) {
    subColumnsByPhase.set(phase.id, Math.max(1, phase.subColumns))
  }
  for (const activity of project.activities) {
    const col = activityColumn.get(activity.id) ?? 0
    subColumnsByPhase.set(activity.phaseId, Math.max(subColumnsByPhase.get(activity.phaseId) ?? 1, col + 1))
  }

  // Hauteur de la ligne de chaque acteur : un multiple de SUBLANE_HEIGHT
  // couvrant la plus grande sous-ligne effectivement utilisée par cet
  // acteur (toutes phases confondues), au moins `actor.subLanes`
  // (réservation manuelle), au moins 1.
  const subLanesByActor = new Map<string, number>()
  for (const actor of actors) {
    subLanesByActor.set(actor.id, Math.max(1, actor.subLanes))
  }
  for (const activity of project.activities) {
    subLanesByActor.set(activity.actorId, Math.max(subLanesByActor.get(activity.actorId) ?? 1, activity.subRow + 1))
  }

  const phaseWidths = phases.map((p) => (subColumnsByPhase.get(p.id) ?? 1) * SUBCOLUMN_WIDTH)
  const phaseOffsets: number[] = []
  let phaseCumulative = LANE_LABEL_WIDTH
  for (const w of phaseWidths) {
    phaseOffsets.push(phaseCumulative)
    phaseCumulative += w
  }

  const actorHeights = actors.map((a) => (subLanesByActor.get(a.id) ?? 1) * SUBLANE_HEIGHT)
  const actorOffsets: number[] = []
  let actorCumulative = PHASE_HEADER_HEIGHT
  for (const h of actorHeights) {
    actorOffsets.push(actorCumulative)
    actorCumulative += h
  }

  const nodes: LayoutNode[] = []

  // Quadrillage de repère (ADR-077) : une fine ligne verticale à chaque
  // frontière de phase et horizontale à chaque frontière d'acteur, sur
  // toute la hauteur/largeur du diagramme — pas seulement au niveau des
  // en-têtes — pour qu'on puisse encore repérer dans quelle
  // phase/persona on se trouve en regardant une carte au milieu d'un
  // grand diagramme, sans avoir à remonter des yeux jusqu'à l'en-tête
  // (potentiellement hors champ). Poussé en PREMIER dans `nodes` : React
  // Flow empile les nœuds dans l'ordre du tableau, ce nœud reste donc
  // TOUJOURS sous les en-têtes/cartes (fonds opaques), invisible sauf
  // dans l'espace encore vide entre deux cartes — un simple repère, non
  // interactif (voir .lane-grid, process-diagram.css). Exclu de l'export
  // PNG/sketch (voir PNG_EXPORT_EXCLUDED_CLASSES, pngExport.ts), comme le
  // quadrillage de points de React Flow : utile en édition, pas sur une
  // image destinée à être partagée.
  nodes.push({
    id: 'lane-grid',
    type: 'laneGrid',
    position: { x: 0, y: 0 },
    data: {
      width: phaseCumulative,
      height: actorCumulative + PAIN_POINT_ROW_HEIGHT,
      phaseLines: [...phaseOffsets, phaseCumulative],
      actorLines: [...actorOffsets, actorCumulative],
    },
    draggable: false,
    selectable: false,
  })

  phases.forEach((phase, i) => {
    nodes.push({
      id: `phase-header-${phase.id}`,
      type: 'phaseHeader',
      position: { x: phaseOffsets[i], y: 0 },
      data: {
        label: phase.name,
        icon: phase.icon,
        width: phaseWidths[i],
        phaseId: phase.id,
        kpiCount: countValidKpis(phase.kpiLinks),
        criticality: phase.criticality ?? '',
      },
      draggable: false,
      selectable: false,
    })
  })

  // Durée + courbe de satisfaction par phase (ADR-065, fusion des backlog
  // #6 et #9) : UN SEUL nœud pleine largeur (même patron que
  // VisibilityLineNode) plutôt qu'une cellule par phase comme la ligne de
  // points de friction — la courbe a besoin de tracer un trait continu
  // d'une phase à l'autre, ce que des nœuds séparés ne permettraient pas
  // facilement. N'apparaît que si au moins une phase porte une donnée
  // (sinon rien à afficher, et une ligne vide gâcherait de l'espace
  // au-dessus du diagramme) — comportement inchangé pour les diagrammes
  // existants tant que l'utilisateur n'a rien renseigné.
  const hasSatisfactionData = phases.some(
    (p) => Boolean(p.duration?.trim()) || (p.satisfactionScore ?? 0) > 0,
  )
  if (hasSatisfactionData) {
    nodes.push({
      id: 'satisfaction-row',
      type: 'satisfactionRow',
      position: { x: 0, y: -SATISFACTION_ROW_HEIGHT },
      data: {
        width: phaseCumulative + ADD_LANE_WIDTH,
        phases: phases.map((p, i) => ({
          id: p.id,
          x: phaseOffsets[i],
          width: phaseWidths[i],
          duration: p.duration ?? '',
          satisfactionScore: p.satisfactionScore ?? 0,
        })),
      },
      draggable: false,
      selectable: false,
    })
  }

  actors.forEach((actor, i) => {
    nodes.push({
      id: `actor-header-${actor.id}`,
      type: 'actorHeader',
      position: { x: 0, y: actorOffsets[i] },
      data: {
        label: actor.name,
        color: actor.color,
        height: actorHeights[i],
        actorId: actor.id,
        backstage: Boolean(actor.backstage),
      },
      draggable: false,
      selectable: false,
    })
  })

  // Ligne de visibilité (service blueprint, ADR-064) : séparateur visuel
  // entre le dernier acteur front-stage et le premier acteur back-stage —
  // seulement si les deux groupes sont non vides (findIndex renvoie -1 si
  // aucun acteur n'est back-stage, et 0 si TOUS le sont : les deux cas
  // n'ont rien à séparer, d'où la condition `> 0` qui les exclut ensemble).
  const firstBackstageIndex = actors.findIndex((a) => a.backstage)
  if (firstBackstageIndex > 0) {
    nodes.push({
      id: 'visibility-line',
      type: 'visibilityLine',
      // Centré verticalement SUR la frontière (voir VISIBILITY_LINE_HEIGHT
      // en CSS, process-diagram.css) plutôt que posé juste en dessous :
      // sinon la ligne empiéterait visuellement sur la marge de la
      // première carte back-stage au lieu de séparer les deux groupes.
      position: { x: 0, y: actorOffsets[firstBackstageIndex] - VISIBILITY_LINE_HEIGHT / 2 },
      data: { width: phaseCumulative + ADD_LANE_WIDTH },
      draggable: false,
      selectable: false,
    })
  }

  // Ligne de synthèse des points de friction, tout en bas du diagramme
  // (sous la dernière ligne d'acteur) : une cellule par phase, largeur
  // alignée sur celle de son en-tête (comme les cartes d'activité),
  // regroupant les points de friction de TOUTES les activités de cette
  // phase, toutes acteurs confondus — chaque entrée reste étiquetée par
  // son acteur et son activité d'origine pour ne pas perdre ce contexte
  // (voir ADR-054).
  const painPointsByPhase = new Map<string, PainPointRowEntry[]>()
  for (const activity of project.activities) {
    if (activity.painPoints.length === 0) continue
    const actor = actorById.get(activity.actorId)
    const list = painPointsByPhase.get(activity.phaseId) ?? []
    for (const pp of activity.painPoints) {
      list.push({
        activityId: activity.id,
        activityName: activity.name,
        actorName: actor?.name ?? '(acteur supprimé)',
        actorColor: actor?.color ?? '#64748b',
        text: pp.text,
      })
    }
    painPointsByPhase.set(activity.phaseId, list)
  }
  nodes.push({
    id: 'pain-point-row-label',
    type: 'painPointRowLabel',
    position: { x: 0, y: actorCumulative },
    data: { height: PAIN_POINT_ROW_HEIGHT },
    draggable: false,
    selectable: false,
  })
  phases.forEach((phase, i) => {
    nodes.push({
      id: `pain-point-cell-${phase.id}`,
      type: 'painPointCell',
      position: { x: phaseOffsets[i], y: actorCumulative },
      data: { width: phaseWidths[i], entries: painPointsByPhase.get(phase.id) ?? [] },
      draggable: false,
      selectable: false,
    })
  })

  // Colonne "+" après la dernière phase : ajouter une phase (en tête,
  // même hauteur que les en-têtes de phase) ou une activité pour l'acteur
  // de la ligne (le reste de la colonne, une cellule par acteur) sans
  // repasser par l'onglet Édition.
  nodes.push({
    id: 'add-phase-button',
    type: 'addPhase',
    position: { x: phaseCumulative, y: 0 },
    data: { height: PHASE_HEADER_HEIGHT },
    draggable: false,
    selectable: false,
  })
  actors.forEach((actor, i) => {
    nodes.push({
      id: `add-activity-${actor.id}`,
      type: 'addActivity',
      position: { x: phaseCumulative, y: actorOffsets[i] },
      data: { actorId: actor.id, height: actorHeights[i] },
      draggable: false,
      selectable: false,
    })
  })

  const activitiesByOrder = [...project.activities].sort((a, b) => a.order - b.order)
  // Centre approximatif de chaque carte d'activité (voir gradient dans
  // LayoutEdge), rempli au fur et à mesure du placement ci-dessous.
  const activityCenters = new Map<string, { x: number; y: number }>()

  // Nombre d'interactions SORTANTES conditionnelles par activité (voir
  // Interaction.condition, ADR-060) : une activité d'où partent une ou
  // plusieurs interactions conditionnelles est un embranchement — signalé
  // sur sa carte (voir ActivityNode, nodes.tsx), avant même de suivre
  // chaque flèche pour le découvrir.
  const branchCountByActivity = new Map<string, number>()
  for (const interaction of project.interactions) {
    if (!interaction.condition?.trim()) continue
    branchCountByActivity.set(
      interaction.fromActivityId,
      (branchCountByActivity.get(interaction.fromActivityId) ?? 0) + 1,
    )
  }

  for (const activity of activitiesByOrder) {
    const pi = phaseIndex.get(activity.phaseId)
    const ai = actorIndex.get(activity.actorId)
    if (pi === undefined || ai === undefined) continue // acteur/phase supprimé entre-temps

    const stackPos = activityColumn.get(activity.id) ?? 0
    const subRow = Math.max(activity.subRow, 0)

    const actor = actors[ai]
    // Le décalage fin (ADR-051) ajuste la position À L'INTÉRIEUR de la
    // case sans jamais changer la case elle-même (stackPos/subRow
    // ci-dessus, seuls déterminés par actorId/phaseId/column/subRow) —
    // reborné ici (et non fait confiance tel quel) au cas où la case
    // effectivement disponible ait changé depuis l'enregistrement de ce
    // décalage (ex. import Excel d'une valeur arbitraire).
    const position = {
      x: phaseOffsets[pi] + stackPos * SUBCOLUMN_WIDTH + CARD_MARGIN + clamp(activity.offsetX, 0, MAX_OFFSET_X),
      y: actorOffsets[ai] + subRow * SUBLANE_HEIGHT + CARD_MARGIN + clamp(activity.offsetY, 0, MAX_OFFSET_Y),
    }
    activityCenters.set(activity.id, { x: position.x + CARD_WIDTH / 2, y: position.y + CARD_HEIGHT_ESTIMATE / 2 })
    const trace = traceForSpecIds(product, activity.traceLinks)
    nodes.push({
      id: activity.id,
      type: 'activity',
      position,
      data: {
        label: activity.name,
        color: actor.color,
        storyCount: activity.userStories.length,
        specCount: activity.traceLinks.length,
        gherkinStoryCount: trace.userStories.length,
        testCount: trace.tests.length,
        painPointCount: activity.painPoints.length,
        branchCount: branchCountByActivity.get(activity.id) ?? 0,
        kpiCount: countValidKpis(activity.kpiLinks),
        duration: activity.duration ?? '',
        satisfactionScore: activity.satisfactionScore ?? 0,
        criticality: activity.criticality ?? '',
        // Étiquette de version du produit (vue CONOPS) : portée par la
        // carte elle-même, donc présente dans tout rendu du diagramme et
        // ses exports PNG — absente si non précisée.
        versionTag: versionTagOf(activity, product?.versions ?? []) ?? undefined,
        // Code couleur par numéro de version (productVersions.ts).
        versionColor: versionColorOf(activity, product?.versions ?? []) ?? undefined,
      },
      draggable: true,
      selectable: true,
    })
  }

  const activityIds = new Set(project.activities.map((a) => a.id))
  const activityById = new Map(project.activities.map((a) => [a.id, a]))

  // Répartit les poignées de sortie/entrée de chaque nœud sur
  // HANDLES_PER_SIDE points distincts (round-robin), pour que plusieurs
  // interactions partageant une même activité ne partent/arrivent pas
  // toutes exactement au même endroit.
  const handleCount = new Map<string, number>()
  const nextHandle = (nodeId: string, group: string) => {
    const key = `${nodeId}:${group}`
    const n = handleCount.get(key) ?? 0
    handleCount.set(key, n + 1)
    return n % HANDLES_PER_SIDE
  }

  // Corrige un cas que le round-robin par nœud ci-dessus ne peut pas voir
  // venir : une interaction A→B et son retour B→A (typiquement une
  // "boucle" — ex. escalade vers un responsable PUIS retour à l'étape de
  // départ, ADR-060) sont comptées sur des compteurs indépendants (nœuds
  // différents), et obtiennent chacune indépendamment l'index de poignée
  // n°0 — les deux flèches se superposent alors EXACTEMENT l'une sur
  // l'autre (labels illisibles, aucune boucle visible). On force ici
  // l'index effectivement utilisé par une paire de nœuds à rester
  // distinct entre toutes les interactions qui la relient, quel que soit
  // le sens : la première interaction d'une paire garde l'index que le
  // round-robin par nœud lui donnait déjà (aucun changement de
  // comportement pour le cas courant, sans réciproque) ; toute interaction
  // suivante sur la MÊME paire se voit décalée vers le prochain index
  // encore libre.
  const pairUsedIndices = new Map<string, Set<number>>()
  const reserveDistinctIndex = (a: string, b: string, natural: number): number => {
    const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`
    const used = pairUsedIndices.get(pairKey) ?? new Set<number>()
    if (!used.has(natural)) {
      used.add(natural)
      pairUsedIndices.set(pairKey, used)
      return natural
    }
    // Parmi les index encore libres, privilégie le plus ÉLOIGNÉ de
    // `natural` (pas juste le premier disponible) : pour le cas le plus
    // courant — deux interactions sur une même paire, l'aller et son
    // retour — les deux lignes se retrouvent alors aux deux extrémités de
    // la largeur de la carte plutôt que sur deux poignées voisines, avec
    // le plus d'écart possible entre leurs libellés.
    const free = Array.from({ length: HANDLES_PER_SIDE }, (_, i) => i).filter((i) => i !== natural && !used.has(i))
    free.sort((x, y) => Math.abs(y - natural) - Math.abs(x - natural))
    const index = free[0] ?? natural
    used.add(index)
    pairUsedIndices.set(pairKey, used)
    return index
  }

  const edges: LayoutEdge[] = project.interactions
    .filter((i) => activityIds.has(i.fromActivityId) && activityIds.has(i.toActivityId))
    .map((i) => {
      const fromActivity = activityById.get(i.fromActivityId)
      const toActivity = activityById.get(i.toActivityId)
      const fromActor = actorById.get(fromActivity?.actorId ?? '')
      const toActor = actorById.get(toActivity?.actorId ?? '')

      // Les deux cartes tombent-elles dans la même sous-colonne de la même
      // phase (donc alignées verticalement) ? Route alors par le haut/bas
      // plutôt que les côtés, pour ne pas partager le couloir horizontal
      // utilisé par les interactions entre sous-colonnes ou phases
      // différentes. La comparaison se fait sur la position Y réelle des
      // cartes (activityCenters), pas sur l'index de ligne de l'acteur
      // seul : deux activités du même acteur mais de sous-lignes
      // différentes (voir subRow) doivent aussi être routées verticalement
      // entre elles, exactement comme deux acteurs différents.
      const sameColumn =
        fromActivity?.phaseId === toActivity?.phaseId &&
        activityColumn.get(i.fromActivityId) === activityColumn.get(i.toActivityId)
      const fromCenter = activityCenters.get(i.fromActivityId) ?? { x: 0, y: 0 }
      const toCenter = activityCenters.get(i.toActivityId) ?? { x: 0, y: 0 }
      const sameVerticalPosition = fromCenter.y === toCenter.y
      // Une autre activité de ce même acteur se trouve-t-elle entre les
      // deux (ex. une interaction qui saute une phase alors que l'acteur a
      // aussi une activité dans la phase intermédiaire, ADR-080) ? Un
      // tracé horizontal direct (même ligne) passerait alors tout droit
      // AU-DESSUS de cette carte intermédiaire, avec le milieu du tracé —
      // où React Flow pose le libellé par défaut — tombant souvent dessus,
      // quelle que soit la longueur du libellé. Voir plus bas : ce cas
      // reroute PAR-DESSOUS la ligne plutôt que de se contenter de
      // raccourcir le libellé.
      let hasIntermediateCard = false
      if (sameVerticalPosition) {
        const lo = Math.min(fromCenter.x, toCenter.x)
        const hi = Math.max(fromCenter.x, toCenter.x)
        for (const [otherId, center] of activityCenters) {
          if (otherId === i.fromActivityId || otherId === i.toActivityId) continue
          if (center.y === fromCenter.y && center.x > lo && center.x < hi) {
            hasIntermediateCard = true
            break
          }
        }
      }
      // Symétrique du cas horizontal ci-dessus, sur l'axe vertical cette
      // fois : une interaction entre deux activités du même acteur ET de
      // la même phase (sameColumn), mais séparées par la ligne d'un autre
      // acteur (ex. "retour au client" qui saute par-dessus la ligne d'un
      // acteur intermédiaire) — le tracé vertical par défaut passerait en
      // plein milieu de la carte de cet acteur intermédiaire.
      let hasVerticalIntermediateCard = false
      if (sameColumn && !sameVerticalPosition) {
        const lo = Math.min(fromCenter.y, toCenter.y)
        const hi = Math.max(fromCenter.y, toCenter.y)
        const column = activityColumn.get(i.fromActivityId)
        for (const other of project.activities) {
          if (other.id === i.fromActivityId || other.id === i.toActivityId) continue
          if (other.phaseId !== fromActivity?.phaseId || activityColumn.get(other.id) !== column) continue
          const center = activityCenters.get(other.id)
          if (center && center.y > lo && center.y < hi) {
            hasVerticalIntermediateCard = true
            break
          }
        }
      }
      // Uniquement pour un tracé direct SANS carte intermédiaire (rerouté
      // par-dessous/par la marge sinon, voir ci-dessous) : l'écart réel
      // entre les deux cartes est un couloir de largeur CONNUE, celui où
      // React Flow positionne le libellé par défaut (au milieu du tracé) —
      // voir maxLabelCharsForGap ci-dessus. Un tracé diagonal (ni même
      // ligne ni même colonne) n'a pas cette contrainte, `maxLabelChars` y
      // reste absent (limite par défaut, edgeRendering.ts). Le couloir de
      // la marge (tracé vertical rerouté) est nettement plus étroit que
      // celui entre deux cartes voisines (CARD_MARGIN plutôt que
      // SUBCOLUMN_WIDTH - CARD_WIDTH) — mieux vaut un libellé court mais
      // fiable qu'une estimation optimiste.
      const maxLabelChars = sameVerticalPosition
        ? hasIntermediateCard
          ? undefined
          : maxLabelCharsForGap(Math.abs(toCenter.x - fromCenter.x) - CARD_WIDTH)
        : hasVerticalIntermediateCard
          ? maxLabelCharsForGap(SUBCOLUMN_WIDTH - CARD_WIDTH - CARD_MARGIN)
          : undefined

      let sourceHandle: string
      let targetHandle: string
      if (sameVerticalPosition && hasIntermediateCard) {
        // Repasse par le dessous des deux cartes (espace libre avant la
        // ligne d'acteur suivante, voir SUBLANE_HEIGHT/CARD_HEIGHT_ESTIMATE)
        // plutôt que tout droit par-dessus la carte intermédiaire — seul
        // moyen de garantir que le libellé (au milieu du tracé) ne tombe
        // sur AUCUNE carte, contrairement à un simple raccourcissement du
        // texte qui n'aurait fait que réduire, sans l'éliminer, le
        // chevauchement. Pas de correction par paire (reserveDistinctIndex)
        // ici : une interaction ET son retour, toutes deux dans ce cas,
        // restent déjà séparées par le round-robin propre à chaque nœud.
        sourceHandle = `bottom-out-h${nextHandle(i.fromActivityId, 'bottom-out')}`
        targetHandle = `bottom-in-h${nextHandle(i.toActivityId, 'bottom-in')}`
      } else if (sameColumn && !sameVerticalPosition && hasVerticalIntermediateCard) {
        // Repasse par la marge à droite de la colonne (espace libre avant
        // la sous-colonne suivante ou le bord de la phase, voir
        // SUBCOLUMN_WIDTH/CARD_WIDTH/CARD_MARGIN) plutôt que tout droit à
        // travers la carte intermédiaire — poignée `right-in-h` dédiée
        // (nodes.tsx), seule cible disponible du même côté que `out-h`.
        sourceHandle = `out-h${nextHandle(i.fromActivityId, 'out')}`
        targetHandle = `right-in-h${nextHandle(i.toActivityId, 'right-in')}`
      } else if (sameColumn && !sameVerticalPosition) {
        // Un seul "canal" possible entre le bas de la carte du dessus et le
        // haut de celle du dessous : contrairement à une interaction
        // routée par les côtés (ci-dessous), une interaction A→B et son
        // retour B→A touchent ici FORCÉMENT les deux mêmes bords (bas de
        // A, haut de B), quel que soit le sens — d'où un index PARTAGÉ
        // entre les deux bouts (plutôt que le round-robin propre à chaque
        // nœud, potentiellement différent à chaque bout), seule façon pour
        // reserveDistinctIndex de séparer visiblement une interaction de
        // son retour éventuel (la ligne se décale tout entière vers un
        // autre point de la largeur de la carte).
        const goingDown = toCenter.y > fromCenter.y
        const natural = nextHandle(i.fromActivityId, goingDown ? 'bottom-out' : 'top-out')
        const index = reserveDistinctIndex(i.fromActivityId, i.toActivityId, natural)
        sourceHandle = goingDown ? `bottom-out-h${index}` : `top-out-h${index}`
        targetHandle = goingDown ? `top-in-h${index}` : `bottom-in-h${index}`
      } else {
        // Routage par les côtés : une interaction A→B et son retour B→A
        // touchent ici des bords DIFFÉRENTS de chaque carte (le bord droit
        // de A pour la sortie de l'une devient son bord gauche pour
        // l'entrée de l'autre) — déjà naturellement séparés, sans besoin
        // de la correction par paire ci-dessus (qui casserait la
        // répartition round-robin propre à chaque nœud, utile quand
        // plusieurs interactions distinctes convergent vers — ou partent
        // de — la même activité).
        sourceHandle = `out-h${nextHandle(i.fromActivityId, 'out')}`
        targetHandle = `in-h${nextHandle(i.toActivityId, 'in')}`
      }

      const gradient = { x1: fromCenter.x, y1: fromCenter.y, x2: toCenter.x, y2: toCenter.y }

      return {
        id: i.id,
        source: i.fromActivityId,
        target: i.toActivityId,
        sourceHandle,
        targetHandle,
        label: i.information,
        condition: i.condition ?? '',
        physicalEvidence: i.physicalEvidence ?? '',
        sourceColor: fromActor?.color ?? '#64748b',
        targetColor: toActor?.color ?? '#64748b',
        gradient,
        maxLabelChars,
      }
    })

  return { nodes, edges }
}

export interface DropTarget {
  actorId: string
  phaseId: string
  // Position souhaitée au sein de la pile de cette cellule (acteur,
  // phase, sous-ligne), déduite du décalage horizontal du point de dépose
  // au sein de la colonne de phase. Non bornée à la taille réelle de la
  // pile cible : à charge de l'appelant de la ramener dans l'intervalle
  // valide, qui dépend du nombre d'activités déjà présentes dans cette
  // cellule (en excluant celle qu'on déplace).
  subColumnIndex: number
  // Sous-ligne visée au sein de la ligne de l'acteur, déduite du décalage
  // vertical du point de dépose. Contrairement à subColumnIndex, toujours
  // utilisée telle quelle (pas d'empilement automatique sur cet axe, voir
  // Activity.subRow) — à charge de l'appelant de la ramener dans
  // l'intervalle réservé pour cet acteur si besoin.
  subRowIndex: number
}

// À partir de la position (coordonnées internes du canevas, celles que
// React Flow rapporte dans l'événement de fin de glisser-déposer) où une
// carte d'activité a été lâchée, détermine la cellule (acteur, phase,
// sous-ligne, sous-colonne) cible : la ligne d'acteur et la colonne de
// phase dont la bande contient le centre de la carte, puis la sous-ligne/
// sous-colonne au sein de cette bande. Un dépôt hors de la grille
// (au-dessus de la première ligne, à droite de la dernière phase, etc.)
// se rabat sur la ligne/colonne la plus proche plutôt que d'ignorer le
// geste — glisser une carte franchement à gauche ou à droite du canevas
// revient ainsi à la déposer dans la première ou la dernière phase.
//
// ownActorId/ownPhaseId (optionnels, l'acteur et la phase ACTUELS de la
// carte qu'on glisse) : sans eux, les bandes d'acteurs (verticalement) et
// de phases (horizontalement) étant contiguës (aucun espace entre elles),
// dépasser même légèrement le bord de sa propre ligne/colonne fait
// immédiatement basculer sur l'acteur/la phase SUIVANT(E) — un simple
// geste pour créer une seule "case" de plus (une sous-ligne pour son
// acteur, une sous-colonne pour sa phase) réassignait donc la carte à un
// acteur ou une phase entièrement différent(e). Avec ces deux paramètres,
// un dépôt qui déborde d'au plus une SUBLANE_HEIGHT/SUBCOLUMN_WIDTH au-delà
// de la zone déjà réservée par son propre acteur/sa propre phase y reste,
// sur la nouvelle sous-ligne/sous-colonne qui vient d'apparaître sous le
// curseur — un dépôt plus franc continue de basculer sur l'acteur/la phase
// suivant(e) comme avant (voir ADR-049, ADR-050).
export function computeDropTarget(
  project: Project,
  nodes: LayoutNode[],
  dropPosition: { x: number; y: number },
  ownActorId?: string,
  ownPhaseId?: string,
): DropTarget | null {
  const actorHeaders = nodes.filter((n) => n.type === 'actorHeader')
  const phaseHeaders = nodes.filter((n) => n.type === 'phaseHeader')
  if (actorHeaders.length === 0 || phaseHeaders.length === 0) return null

  // Le centre de la carte représente mieux l'intention de dépose que son
  // coin haut-gauche (la position brute rapportée par React Flow).
  const centerX = dropPosition.x + CARD_WIDTH / 2
  const centerY = dropPosition.y + CARD_HEIGHT_ESTIMATE / 2

  const ownHeader = ownActorId ? actorHeaders.find((n) => n.id === `actor-header-${ownActorId}`) : undefined
  // Même plafond que pour les phases ci-dessous (voir le commentaire sur
  // staysOwnPhase) : les lignes d'acteurs sont elles aussi dessinées bord à
  // bord (actorOffsets, computeLayout), donc la marge collante ne doit
  // jamais empiéter sur la ligne d'acteur SUIVANTE quand il y en a une —
  // sans ce plafond, un glisser légèrement diagonal (le geste naturel d'un
  // vrai glisser humain, rarement parfaitement horizontal) pouvait rester
  // rattaché à l'acteur d'origine avec une sous-ligne fantôme, au lieu de
  // basculer sur l'acteur visuellement visé.
  const ownActorIndex = ownHeader ? actorHeaders.indexOf(ownHeader) : -1
  const nextActorHeader = ownActorIndex >= 0 ? actorHeaders[ownActorIndex + 1] : undefined
  const staysOwnActor =
    ownHeader !== undefined &&
    centerY >= ownHeader.position.y &&
    centerY <
      Math.min(
        ownHeader.position.y + (ownHeader.data.height as number) + SUBLANE_HEIGHT,
        nextActorHeader ? nextActorHeader.position.y : Infinity,
      )

  const actorRow = staysOwnActor
    ? ownHeader
    : (actorHeaders.find((n) => centerY >= n.position.y && centerY < n.position.y + (n.data.height as number)) ??
      (centerY < actorHeaders[0].position.y ? actorHeaders[0] : actorHeaders[actorHeaders.length - 1]))

  const ownPhaseHeader = ownPhaseId ? phaseHeaders.find((n) => n.id === `phase-header-${ownPhaseId}`) : undefined
  // La marge collante ci-dessous (jusqu'à une SUBCOLUMN_WIDTH au-delà du
  // bord propre de la phase) ne doit jamais empiéter sur la phase
  // SUIVANTE quand il y en a une : les phases sont dessinées bord à bord,
  // sans espace entre elles (phaseOffsets, plus haut), donc au-delà de son
  // propre bord droit, l'ombre de dépose se retrouve visuellement DANS la
  // phase suivante — sans ce plafond, un dépôt qui semblait viser cette
  // phase suivante restait pourtant rattaché à la phase d'origine (une
  // sous-colonne fantôme s'y ajoutait) au lieu d'y déplacer réellement la
  // carte. Une phase sans voisine (la dernière) garde la marge complète :
  // rien n'y est rendu au-delà, aucune ambiguïté possible.
  const ownPhaseIndex = ownPhaseHeader ? phaseHeaders.indexOf(ownPhaseHeader) : -1
  const nextPhaseHeader = ownPhaseIndex >= 0 ? phaseHeaders[ownPhaseIndex + 1] : undefined
  const staysOwnPhase =
    ownPhaseHeader !== undefined &&
    centerX >= ownPhaseHeader.position.x &&
    centerX <
      Math.min(
        ownPhaseHeader.position.x + (ownPhaseHeader.data.width as number) + SUBCOLUMN_WIDTH,
        nextPhaseHeader ? nextPhaseHeader.position.x : Infinity,
      )

  const phaseColumn = staysOwnPhase
    ? ownPhaseHeader
    : (phaseHeaders.find((n) => centerX >= n.position.x && centerX < n.position.x + (n.data.width as number)) ??
      (centerX < phaseHeaders[0].position.x ? phaseHeaders[0] : phaseHeaders[phaseHeaders.length - 1]))

  const actorId = actorRow.id.replace('actor-header-', '')
  const phaseId = phaseColumn.id.replace('phase-header-', '')
  if (!project.actors.some((a) => a.id === actorId) || !project.phases.some((p) => p.id === phaseId)) return null

  const subColumnIndex = Math.round((centerX - phaseColumn.position.x) / SUBCOLUMN_WIDTH)
  const subRowIndex = Math.round((centerY - actorRow.position.y) / SUBLANE_HEIGHT)

  return { actorId, phaseId, subColumnIndex, subRowIndex }
}

// Coin haut-gauche (mêmes coordonnées internes que LayoutNode.position) de
// la cellule visée par un DropTarget — sert à positionner l'aperçu de
// dépose (voir ProcessDiagram.tsx, "ombre" affichée sous la carte pendant
// le glisser). Réutilise les en-têtes déjà calculés par computeLayout
// plutôt que de refaire le calcul des largeurs/offsets de phase.
export function cellTopLeft(nodes: LayoutNode[], target: DropTarget): { x: number; y: number } | null {
  const actorHeader = nodes.find((n) => n.id === `actor-header-${target.actorId}`)
  const phaseHeader = nodes.find((n) => n.id === `phase-header-${target.phaseId}`)
  if (!actorHeader || !phaseHeader) return null

  return {
    x: phaseHeader.position.x + Math.max(target.subColumnIndex, 0) * SUBCOLUMN_WIDTH + CARD_MARGIN,
    y: actorHeader.position.y + Math.max(target.subRowIndex, 0) * SUBLANE_HEIGHT + CARD_MARGIN,
  }
}
