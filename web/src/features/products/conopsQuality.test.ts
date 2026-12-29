import { describe, expect, it } from 'vitest'
import * as docx from 'docx'
import type { Product, Project } from '../../api/types'
import { normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { buildConops } from './conopsDocument'
import { condensedBlocks, conopsPlainText } from './conopsText'
import { buildConopsDocx } from './exportConops'
import { withoutLabel } from './conopsShared'
import { applyDrafts, draftableFields } from './conopsDraft'
import { applyScenarioDetails, rolesFromDrafts } from './conopsEssentials'
import { unzipText } from './testDocx'

// Lots I de l'audit qualité du CONOPS produit : le document remis à
// l'exploitant doit être propre (I4), substantiel (I1), couvrir les modes
// dégradés (I2), décrire un vrai concept (I3) et définir ses sigles (I5).
const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const mission = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project
const example = normalizeProduct(emergencyProduct(base, 'm1'))
const empty = normalizeProduct(base)
const bareMission = { id: 'm2', name: 'Mission vide', productId: 'p', actors: [], phases: [], activities: [], interactions: [] } as unknown as Project

const wordText = async (product: Product, missions: Project[]) => {
  const doc = buildConops(product, missions, { document: true })
  const xml = unzipText(await docx.Packer.toBuffer(buildConopsDocx(docx, doc, product.conops)), 'word/document.xml')
  return xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
}

describe('I4 — un document propre', () => {
  it('aucune consigne de l’outil (onglet, étape, colonne, menu) dans le Word, même vide', async () => {
    for (const [product, missions] of [
      [example, [mission]],
      [empty, [bareMission]],
      [empty, []],
    ] as const) {
      const text = await wordText(product, [...missions])
      expect(text).not.toMatch(/onglet|colonne|Produit ›|étape \d|variante (Actuel|Cible)|Scénariser|Exiger et essayer|5 à 10 scénarios/)
    }
  })

  it('n’affirme pas « une personne décide » quand personne ne l’a saisi', async () => {
    const steps = example.conops.scenarios[0].steps
    const stated = {
      ...example,
      conops: { ...example.conops, scenarios: [{ ...example.conops.scenarios[0], steps: steps.map((st, i) => (i === 0 ? { ...st, decision: 'shared' as const } : { ...st, decision: undefined })) }] },
    }
    const text = await wordText(stated, [mission])
    expect(text).not.toContain('une personne décide')
    expect(text.split('le système propose, une personne valide').length - 1).toBeGreaterThanOrEqual(1)
  })

  it('les champs vides qui se suivent tiennent en une ligne, un champ vide isolé garde la sienne', () => {
    const doc = buildConops(empty, [bareMission], { document: true })
    const support = doc.sections.find((s) => s.id === 'support')!
    const condensed = condensedBlocks(support.blocks, empty.conops).filter((b) => b.kind === 'missing')
    expect(condensed.map((b) => b.kind === 'missing' && b.text)).toContain('Modalités de déploiement, formation, maintenance et support, retrait')
    const validation = condensedBlocks(doc.sections.find((s) => s.id === 'validation')!.blocks, empty.conops)
    expect(validation.find((b) => b.kind === 'missing')).toMatchObject({ text: 'Validé par, date de validation' })
    // Un champ rempli coupe la suite : la place de chaque manque est gardée.
    const withTraining = { ...empty.conops, training: 'Une demi-journée par équipe.' }
    const after = condensedBlocks(support.blocks, withTraining).filter((b) => b.kind === 'field' || b.kind === 'missing')
    expect(after.map((b) => (b.kind === 'field' ? b.field : b.kind === 'missing' ? b.text : ''))).toEqual(['Aucune version définie.', 'deployment', 'training', 'Maintenance et support, retrait'])
    expect(conopsPlainText(doc, empty.conops)).toContain('[À compléter] Pourquoi changer, priorités entre les changements, changements envisagés mais non retenus')
  })
})

describe('I4 — l’intitulé répété en tête d’une proposition de l’IA est retiré', () => {
  it('withoutLabel : intitulé suivi de « : », « — » ou « - » entouré d’espaces, casse et apostrophes indifférentes', () => {
    expect(withoutLabel('Priorités entre les changements : d’abord la localisation.', ['Priorités entre les changements'])).toBe('D’abord la localisation.')
    expect(withoutLabel("**Impacts sur l'organisation** — deux postes en salle.", ['Impacts sur l’organisation'])).toBe('Deux postes en salle.')
    expect(withoutLabel('Formation - une demi-journée.', ['Formation'])).toBe('Une demi-journée.')
    expect(withoutLabel('Formation-action des chefs de salle.', ['Formation'])).toBe('Formation-action des chefs de salle.')
    expect(withoutLabel('Formation :', ['Formation'])).toBe('Formation :')
  })

  it('dans les champs, les fiches de scénario et les rôles', () => {
    const fields = draftableFields(buildConops(empty, [bareMission], { document: true })).filter((f) => f.key === 'changePriorities' || f.key === 'risks')
    const { conops } = applyDrafts(empty.conops, fields, [
      { key: 'changePriorities', text: 'Priorités entre les changements : la localisation d’abord.' },
      { key: 'risks', items: ['Risques : refus des opérateurs'] },
    ])
    expect(conops.changePriorities).toBe('La localisation d’abord.')
    expect(conops.risks).toEqual(['Refus des opérateurs'])
    const sc = { id: 's1', code: 'SCN-001', steps: [], specificationIds: [] }
    const details = applyScenarioDetails({ ...empty.conops, scenarios: [sc] }, [
      { key: 'scn:s1:trigger', text: 'Déclencheur : un appel arrive.' },
      { key: 'scn:s1:decisionWho', text: 'Qui décide : Chef de salle' },
      { key: 'scn:s1:outcome', text: 'Résultat attendu — les moyens partent.' },
    ]).conops.scenarios[0]
    expect([details.trigger, details.decisionPoint?.who, details.outcome]).toEqual(['Un appel arrive.', 'Chef de salle', 'Les moyens partent.'])
    expect(rolesFromDrafts([{ key: 'role:chef de salle', text: 'Chef de salle : engage les moyens.' }])).toEqual([{ key: 'role:chef de salle', text: 'Engage les moyens.' }])
  })
})
