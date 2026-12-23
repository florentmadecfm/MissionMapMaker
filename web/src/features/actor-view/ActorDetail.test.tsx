import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { ActorDetail } from './ActorDetail'

function baseProject(): Project {
  return {
    id: 'p1',
    name: 'Test',
    createdAt: '',
    updatedAt: '',
    actors: [{ id: 'a1', name: 'Serveur', color: '#000', description: '', subLanes: 0, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Accueil', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      {
        id: 'act1',
        name: 'Accueillir le client',
        actorId: 'a1',
        phaseId: 'ph1',
        order: 0,
        column: 0,
        subRow: 0,
        offsetX: 0,
        offsetY: 0,
        description: '',
        userStories: [],
        traceLinks: [],
        painPoints: [],
        kpiLinks: ['kpi1'],
      },
    ],
    interactions: [],
  }
}

function baseProduct(): Product {
  return {
    id: 'prod1',
    name: 'Produit test',
    createdAt: '',
    updatedAt: '',
    differentiators: [],
    pillars: [],
    kpis: [{ id: 'kpi1', name: "Temps d'attente réduit", baseline: '12', target: '5', unit: 'min' }],
    specifications: [],
    testScenarios: [],
    userStories: [],
    pendingImpactReviewMissionIds: [],
    pendingScopeReviewMissionIds: [],
    versions: [],
    conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
  }
}

describe('ActorDetail — angle "Produit → Persona"', () => {
  it('affiche le bloc "Valeur apportée" avec le cadrage de valeur quand un produit est fourni', () => {
    render(<ActorDetail project={baseProject()} actorId="a1" product={baseProduct()} />)
    expect(screen.getByText(/Valeur apportée par Produit test/)).toBeInTheDocument()
    expect(screen.getByText("Temps d'attente réduit")).toBeInTheDocument()
    expect(screen.getByText('12 → 5 min')).toBeInTheDocument()
  })

  it("n'affiche aucun bloc de valeur sans produit associé (état explicite, pas une erreur)", () => {
    render(<ActorDetail project={baseProject()} actorId="a1" />)
    expect(screen.queryByText(/Valeur apportée par/)).not.toBeInTheDocument()
  })

  it('reste silencieux (pas de chip KPI) quand le produit fourni ne touche aucun KPI de la persona', () => {
    const emptyProduct: Product = { ...baseProduct(), kpis: [] }
    render(<ActorDetail project={baseProject()} actorId="a1" product={emptyProduct} />)
    expect(screen.queryByText(/Valeur apportée par/)).not.toBeInTheDocument()
  })
})

describe('ActorDetail — traçabilité SSS → User Stories → tests', () => {
  function tracedProject(): Project {
    const project = baseProject()
    return { ...project, activities: project.activities.map((a) => ({ ...a, traceLinks: ['spec1'] })) }
  }
  function tracedProduct(): Product {
    return {
      ...baseProduct(),
      specifications: [{ id: 'spec1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Accueillir sans attente', status: 'draft', priority: 'must' }],
      userStories: [
        {
          id: 'us1',
          code: 'US-001',
          specificationId: 'spec1',
          title: 'Être accueilli',
          asA: 'client',
          iWant: 'être placé',
          soThat: 'ne pas attendre',
          scenarios: [],
          acceptanceCriteria: [],
          status: 'draft',
        },
      ],
      testScenarios: [
        { id: 't1', code: 'TC-001', title: 'Accueil', specificationId: 'spec1', userStoryId: 'us1', steps: [], acceptanceCriteria: ['Moins de 2 min'], status: 'draft' },
      ],
    }
  }

  it('affiche les puces SSS, User Story et test, cliquables vers le produit', () => {
    const opened: string[] = []
    render(
      <ActorDetail
        project={tracedProject()}
        actorId="a1"
        product={tracedProduct()}
        onOpenProductItem={(tab, id) => opened.push(`${tab}:${id}`)}
      />,
    )
    screen.getByRole('button', { name: 'US-001' }).click()
    screen.getByRole('button', { name: 'TC-001' }).click()
    screen.getByRole('button', { name: 'SSS-001' }).click()
    expect(opened).toEqual(['stories:us1', 'tests:t1', 'specifications:spec1'])
    expect(screen.getByText('0 sans User Story')).toBeInTheDocument()
  })

  it('remplace compteurs et alertes par le message de variante quand la traçabilité est sur la Cible', () => {
    render(<ActorDetail project={baseProject()} actorId="a1" product={tracedProduct()} traceHint="Tracé sur la Cible" />)
    expect(screen.getByText('Tracé sur la Cible')).toBeInTheDocument()
    expect(screen.queryByText(/sans spécification liée/)).not.toBeInTheDocument()
    expect(screen.queryByText('Aucune spécification liée.')).not.toBeInTheDocument()
  })
})
