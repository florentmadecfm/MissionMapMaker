import { describe, expect, it, vi } from 'vitest'
import type { Product, Project } from '../../api/types'
import { buildConops, conopsChecklist, scenarioCoverage } from '../products/conops'
import { EXAMPLE_MISSION_NAME, EXAMPLE_PRODUCT_NAME, emergencyMission, emergencyProduct, loadEmergencyExample } from './emergencyExample'
import { findTerm, GLOSSARY, searchGlossary } from './glossary'

const baseProduct = {
  id: 'p112',
  name: 'x',
  createdAt: '',
  updatedAt: '',
  differentiators: [],
  pillars: [],
  kpis: [],
  specifications: [],
  testScenarios: [],
  userStories: [],
  pendingImpactReviewMissionIds: [],
  pendingScopeReviewMissionIds: [],
  versions: [],
  conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
} as unknown as Product

const mission = { id: 'm112', name: EXAMPLE_MISSION_NAME, createdAt: '', updatedAt: '', productId: 'p112', ...emergencyMission() } as Project
const product = emergencyProduct(baseProduct, mission.id)

describe('exemple « centre d’appels d’urgence 112 »', () => {
  it('a une carte cohérente : personas, phases et activités référencés existent', () => {
    for (const variant of [mission, mission.target!]) {
      const actors = new Set(variant.actors.map((a) => a.id))
      const phases = new Set(variant.phases.map((p) => p.id))
      const activities = new Set(variant.activities.map((a) => a.id))
      for (const a of variant.activities) {
        expect(actors.has(a.actorId)).toBe(true)
        expect(phases.has(a.phaseId)).toBe(true)
      }
      for (const i of variant.interactions) {
        expect(activities.has(i.fromActivityId) && activities.has(i.toActivityId)).toBe(true)
      }
    }
  })

  it('relie ses scénarios, hypothèses, objections et versions à ce qui existe', () => {
    const targetActivities = new Set(mission.target!.activities.map((a) => a.id))
    const scenarioIds = new Set(product.conops.scenarios.map((s) => s.id))
    const codes = new Set(product.conops.scenarios.map((s) => s.code))
    const versions = new Set([...product.versions.map((v) => v.id), 'out-of-product'])
    for (const sc of product.conops.scenarios) {
      expect(sc.missionId).toBe(mission.id)
      for (const st of sc.steps) expect(targetActivities.has(st.activityId!)).toBe(true)
    }
    for (const h of product.conops.hypotheses) if (h.scenarioId) expect(scenarioIds.has(h.scenarioId)).toBe(true)
    for (const ch of product.conops.challenges) expect(codes.has(ch.target!)).toBe(true)
    for (const a of mission.target!.activities) expect(versions.has(a.productVersionId!)).toBe(true)
  })

  it('montre un CONOPS déjà bien avancé, avec ce qui reste à faire', () => {
    const checks = Object.fromEntries(conopsChecklist(product, [mission], buildConops(product, [mission])).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({ problem: true, missions: true, scope: true, irritants: true, coverage: true, hypotheses: true, review: true, moe: true, moeMeasured: true, successMeasurable: true })
    // Il en reste à faire (validation, nombre de scénarios…) : l'exemple montre aussi le chemin.
    expect(checks.validation).toBe(false)
    expect(scenarioCoverage(product, [mission])[0].cells.load).toHaveLength(1)
  })

  // Lot I6 de l'audit qualité : l'exemple montré comme modèle passe toutes
  // les bonnes pratiques, sauf ce que seul l'exploitant peut faire —
  // relire, approuver, valider.
  it('est un modèle : toutes les bonnes pratiques tenues, hors relecture et validation par l’exploitant', () => {
    const failing = conopsChecklist(product, [mission], buildConops(product, [mission], { document: true })).filter((c) => !c.ok)
    expect(failing.map((c) => c.id)).toEqual(['reviewApproved', 'validation'])
    const specs = new Set(product.specifications.map((sp) => sp.id))
    for (const sc of product.conops.scenarios) for (const id of sc.specificationIds) expect(specs.has(id)).toBe(true)
  })

  it('se charge comme un produit ordinaire : le produit, puis sa mission rattachée', async () => {
    const api = {
      createProduct: vi.fn(async (name: string) => ({ ...baseProduct, name })),
      saveProduct: vi.fn(async (p: Product) => p),
      createProject: vi.fn(async (name: string) => ({ id: 'new-m', name, createdAt: '', updatedAt: '', actors: [], phases: [], activities: [], interactions: [] }) as Project),
      saveProject: vi.fn(async (p: Project) => p),
    }
    expect(await loadEmergencyExample(api)).toBe('p112')
    expect(api.createProduct).toHaveBeenCalledWith(EXAMPLE_PRODUCT_NAME)
    expect(api.saveProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-m', productId: 'p112' }))
    expect(api.saveProduct.mock.calls[0][0].conops.scenarios.every((s: { missionId?: string }) => s.missionId === 'new-m')).toBe(true)
  })
})

describe('glossaire', () => {
  it('retrouve un terme par son nom ou un alias, casse et apostrophes ignorées', () => {
    expect(findTerm('cible')?.term).toBe('Cible')
    expect(findTerm('point de friction')?.term).toBe('Irritant')
    expect(findTerm("maîtrise d'ouvrage")?.term).toBe('MOA')
    expect(findTerm('inconnu')).toBeUndefined()
  })

  it('cherche dans les termes et les définitions', () => {
    expect(searchGlossary('').length).toBe(GLOSSARY.length)
    expect(searchGlossary('gherkin').map((e) => e.term)).toContain('User Story')
  })

  it('n’a pas deux entrées pour le même terme ou alias', () => {
    const names = GLOSSARY.flatMap((e) => [e.term, ...(e.aliases ?? [])].map((n) => n.toLocaleLowerCase('fr')))
    expect(new Set(names).size).toBe(names.length)
  })
})
