import { useMemo } from 'react'
import { ReactFlow, Background, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { ConopsScenario, Product, Project } from '../../api/types'
import { dotMarkerId, gradientId, scenarioLinkEdge, toFlowEdge } from './edgeRendering'
import { computeScenarioOverlay, scenarioCardData } from './scenarioOverlay'
import { computeLayout } from './layout'
import { nodeTypes } from './nodes'
import './process-diagram.css'

interface Props {
  project: Project
  // Produit associé (compteurs US/tests, étiquettes de version des
  // activités) — absent : rendu sans ces informations.
  product?: Product | null
  // Scénario opérationnel à surligner (parcours d'un scénario du CONOPS,
  // export Word) — `project` est alors la Cible (projet de travail).
  scenario?: ConopsScenario | null
  // Intégré dans une page qui défile (onglet CONOPS) : la molette fait
  // défiler la page au lieu de zoomer/déplacer le diagramme (glisser
  // reste possible pour le déplacer).
  embedded?: boolean
}

// Rendu en LECTURE SEULE du diagramme de processus — réutilise le même
// calcul de disposition (computeLayout) et les mêmes cartes/flèches
// (nodeTypes, toFlowEdge) que ProcessDiagram.tsx, mais sans aucune des
// interactions qui n'ont pas de sens hors d'un projet ouvert pour édition
// (glisser-déposer, création d'interaction, modales de détail, boutons
// "+"). Utilisé par VariantComparisonScreen.tsx (ADR-063) pour afficher
// côte à côte le diagramme de plusieurs variantes d'une même mission.
//
// Les nœuds "+ Phase"/"+ Activité" (colonne ajoutée après la dernière
// phase par computeLayout) sont filtrés plutôt que simplement désactivés :
// ce sont des actions d'édition, sans équivalent en lecture seule, les
// laisser visibles mais inertes serait trompeur. Les petits boutons "+"
// en coin des en-têtes de phase/acteur restent dans le DOM (portés par
// PhaseHeaderNode/ActorHeaderNode) mais sont masqués en CSS (voir
// .diagram-readonly, process-diagram.css).
export function ReadOnlyProcessDiagram({ project, product, scenario, embedded = false }: Props) {
  const { nodes, edges } = useMemo(() => computeLayout(project, undefined, product), [project, product])
  const overlay = useMemo(() => (scenario ? computeScenarioOverlay(scenario, project, project) : null), [scenario, project])
  const displayNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.type !== 'addPhase' && n.type !== 'addActivity')
        .map((n) => (overlay && n.type === 'activity' ? { ...n, data: { ...n.data, scenario: scenarioCardData(overlay, n.id, null) } } : n)),
    [nodes, overlay],
  )
  const startColors = useMemo(() => [...new Set(edges.map((e) => e.sourceColor))], [edges])

  if (project.actors.length === 0 || project.phases.length === 0) {
    return <p className="placeholder">Aucun diagramme pour cette variante.</p>
  }

  return (
    <div className="process-diagram diagram-readonly">
      <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          {edges.map((e) => (
            <linearGradient
              key={e.id}
              id={gradientId(e.id)}
              gradientUnits="userSpaceOnUse"
              x1={e.gradient.x1}
              y1={e.gradient.y1}
              x2={e.gradient.x2}
              y2={e.gradient.y2}
            >
              <stop offset="0%" stopColor={e.sourceColor} />
              <stop offset="100%" stopColor={e.targetColor} />
            </linearGradient>
          ))}
          {startColors.map((color) => (
            <marker key={color} id={dotMarkerId(color)} markerWidth={8} markerHeight={8} refX={4} refY={4} viewBox="0 0 8 8">
              <circle cx={4} cy={4} r={3.2} fill={color} />
            </marker>
          ))}
        </defs>
      </svg>
      <ReactFlow
        nodes={displayNodes as unknown as Node[]}
        edges={[
          ...edges.map((e) =>
            toFlowEdge(e, undefined, undefined, undefined, overlay ? (overlay.pathEdgeIds.has(e.id) ? 'path' : 'outside') : undefined),
          ),
          ...(overlay ? overlay.virtualLinks.map(scenarioLinkEdge) : []),
        ]}
        nodeTypes={nodeTypes}
        fitView
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnScroll={!embedded}
        zoomOnScroll={!embedded}
        preventScrolling={!embedded}
        // Voir le même réglage sur ProcessDiagram.tsx (ADR-072) : le zoom
        // minimal par défaut (0.5) empêchait fitView() de dézoomer assez
        // pour un diagramme à beaucoup de phases/acteurs, tronquant la
        // colonne d'acteurs hors du cadre visible.
        minZoom={0.1}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={24} />
      </ReactFlow>
    </div>
  )
}
