import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { emergencyMission, emergencyProduct, EXAMPLE_MISSION_NAME } from '../help/emergencyExample'
import { buildConops, conopsChecklist } from './conops'
import { acceptTarget, isTargetPending, markTargetPending, pendingProposals, targetFromProposal, targetProposalContext } from './conopsTarget'
import { OUT_OF_PRODUCT } from './productVersions'
import { acceptAi, applyDrafts, conopsDraftContext, fieldsToRepair, isAiPending, missingFields, sectionPending, withEdit } from './conopsDraft'
import { AI_REVIEWER, conopsChanges, conopsPlainText, conopsProofreadContext, withAiRemarks } from './conopsText'
import { unwritten } from './testExample'

// Lot F de l'audit (« le livrable se lit comme un export de base de
// données », et aucun test ne lisait le texte produit) : le CONOPS de
// l'exemple 112, en mode document (celui du Word), est comparé à un texte
// de référence RELU (__snapshots__/conops-112.txt). Toute modification du
// texte produit apparaît en différence, à relire avant de l'accepter
// (vitest -u).

const base = {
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
const product = emergencyProduct(base, mission.id)
const doc = buildConops(product, [mission], { document: true })

const plain = conopsPlainText

describe('le CONOPS de l’exemple 112, tel que l’exploitant le lit', () => {
  it('correspond au texte de référence relu', async () => {
    await expect(plain(doc, product.conops)).toMatchFileSnapshot('./__snapshots__/conops-112.txt')
  })

  it('présente l’appelant, le service de localisation et les moyens de secours, acteurs de l’opération', () => {
    const actors = doc.sections.find((s) => s.id === 'actors')!
    const others = actors.blocks.filter((b) => b.kind === 'table')[1]
    // Lot K1 : la position vient d'un service externe (AML), hors produit.
    expect(others && others.kind === 'table' && others.rows.map((r) => r[0])).toEqual(['Appelant', 'Service de localisation', 'Moyens de secours'])
  })

  it('ne répète pas une activité dans le paragraphe d’un acteur', () => {
    const paragraphs = doc.sections.find((s) => s.id === 'actors')!.blocks.filter((b) => b.kind === 'paragraph')
    for (const p of paragraphs) {
      if (p.kind !== 'paragraph') continue
      const quoted = p.text.match(/« [^»]+ »/g) ?? []
      expect(new Set(quoted).size).toBe(quoted.length)
    }
  })

  it('ne répète pas « Exigences : aucune ; tests : aucun » sous les scénarios', () => {
    expect(plain(doc, product.conops)).not.toContain('Exigences : aucune')
  })
})

describe('relecture du document par l’IA (lot F)', () => {
  it('envoie le texte du Word, section par section, sans les notes de travail', () => {
    const ctx = conopsProofreadContext(product, [mission])
    expect(ctx.sections.map((s) => s.id)).toEqual(doc.sections.map((s) => s.id))
    const actors = ctx.sections.find((s) => s.id === 'actors')!
    expect(actors.text).toContain('Autres acteurs de l’opération')
    expect(ctx.sections.map((s) => s.text).join('\n')).not.toMatch(/\[(review|snapshots|decisions)\]/)
  })

  it('dépose les remarques en commentaires « Relecteur IA » et remplace celles encore en suspens', () => {
    const human = { id: 'h', sectionId: 'mission', author: 'Alex', text: 'Et la nuit ?' }
    const doneByAi = { id: 'a1', sectionId: 'concept', author: AI_REVIEWER, text: 'Traitée', resolved: true }
    const openByAi = { id: 'a2', sectionId: 'concept', author: AI_REVIEWER, text: 'Ancienne' }
    const next = withAiRemarks([human, doneByAi, openByAi], [{ section: 'mission', category: 'vague', remark: 'Invérifiable.', excerpt: 'plus vite', suggestion: 'Un seuil.' }])
    expect(next.map((c) => c.id).slice(0, 2)).toEqual(['h', 'a1'])
    expect(next).toHaveLength(3)
    expect(next[2]).toMatchObject({ sectionId: 'mission', author: AI_REVIEWER, text: 'Invérifiable — Invérifiable. Passage : « plus vite ». Suggestion : Un seuil.' })
  })
})

describe('ce qui a changé depuis la version figée (lot F)', () => {
  it('dit, section par section, les lignes ajoutées et retirées — rien si rien n’a changé', () => {
    const frozen = JSON.parse(JSON.stringify(doc))
    const context = { ...product.conops }
    expect(conopsChanges(frozen, context, doc, product.conops)).toEqual([])
    const conops = { ...product.conops, safety: 'Tout appel est décroché, même sans localisation.' }
    const changes = conopsChanges(frozen, context, buildConops({ ...product, conops }, [mission], { document: true }), conops)
    expect(changes).toEqual([
      expect.objectContaining({
        id: 'environment',
        added: ['Contraintes de sécurité et de sûreté : Tout appel est décroché, même sans localisation.'],
        removed: [`Contraintes de sécurité et de sûreté : ${product.conops.safety}`],
        isNew: false,
      }),
    ])
  })

  it('lit une version figée d’une forme antérieure sans planter', () => {
    const old = { sections: [{ id: 'environment', number: '4', title: 'Environnement', blocks: [{ kind: 'table' }, { kind: 'inconnu' }] }] }
    const changes = conopsChanges(old, { ...product.conops, decisions: undefined } as never, doc, product.conops)
    expect(changes.find((c) => c.id === 'environment')?.removed).toEqual([])
    expect(changes.find((c) => c.id === 'traceability')?.isNew).toBe(true)
  })
})

describe('annexe D, glossaire (lot F)', () => {
  it('définit les notions pour le lecteur du document, sans parler de l’outil', () => {
    const glossary = doc.sections.find((s) => s.id === 'glossary')!
    const table = glossary.blocks.find((b) => b.kind === 'table')
    const definitions = table && table.kind === 'table' ? table.rows.map((r) => r[1]).join('\n') : ''
    expect(definitions).not.toBe('')
    expect(definitions).not.toMatch(/étape \d|l’outil|cet outil|parcours en|partagée? par nom|alimente le|entité pivot|Robot Framework|couloirs/)
  })
})

describe('premier jet des champs par l’IA (lot G1)', () => {
  // Un CONOPS encore en rédaction (l’exemple 112 est complet, lot I6).
  const draft = unwritten(product)
  const screenDoc = buildConops(draft, [mission])

  it('repère les champs vides à rédiger, jamais la validation ni les anciennes hypothèses', () => {
    const keys = missingFields(screenDoc, draft.conops).map((f) => f.key)
    expect(keys).toEqual(expect.arrayContaining(['changeReasons', 'training', 'organizationalImpacts', 'advantages', 'references']))
    expect(keys).not.toEqual(expect.arrayContaining(['validatedBy']))
    expect(keys).not.toContain('validatedAt')
    expect(keys).not.toContain('assumptions')
    expect(keys).not.toContain('problem')
  })

  it('« Réparer » vise les champs de la bonne pratique, vides ou trop sommaires', () => {
    const conops = { ...draft.conops, changeReasons: 'Trop lent', changePriorities: 'V1 d’abord' }
    expect(fieldsToRepair('justification', screenDoc, conops).map((f) => f.key)).toEqual(['changeReasons'])
    expect(fieldsToRepair('support', screenDoc, conops).map((f) => f.key)).toEqual(['training', 'maintenance', 'retirement'])
    expect(fieldsToRepair('scenarios', screenDoc, conops)).toEqual([])
  })

  it('envoie le document et les champs demandés ; applique et marque les propositions', () => {
    const fields = fieldsToRepair('support', screenDoc, draft.conops)
    const ctx = conopsDraftContext(draft, [mission], fields)
    expect(ctx.fields.map((f) => f.key)).toEqual(['training', 'maintenance', 'retirement'])
    expect(ctx.document.find((s) => s.id === 'actors')?.text).toContain('Opérateur de prise d’appel')
    const refs = missingFields(screenDoc, draft.conops).filter((f) => f.key === 'references')
    const { conops, applied } = applyDrafts(draft.conops, [...fields, ...refs], [
      { key: 'training', text: ' Deux demi-journées par opérateur. ' },
      { key: 'maintenance', text: '  ' },
      { key: 'references', items: ['- RGPD (à vérifier)', ' '] },
      { key: 'problem', text: 'Non demandé' },
    ])
    expect(applied).toEqual(['training', 'references'])
    expect(conops.training).toBe('Deux demi-journées par opérateur.')
    expect(conops.references).toEqual(['RGPD (à vérifier)'])
    expect(conops.problem).toBe(draft.conops.problem)
    expect(isAiPending(conops, 'training') && isAiPending(conops, 'references')).toBe(true)
    // Modifier un champ le fait sien ; « Valider » aussi.
    expect(isAiPending(withEdit(conops, { training: 'Une journée.' }), 'training')).toBe(false)
    expect(acceptAi(conops, ['references']).aiPending).toEqual(['field:training'])
    expect(sectionPending(conops, screenDoc.sections.find((s) => s.id === 'support')!.blocks)).toBe(1)
  })

  it('« prêt à valider » attend la relecture des propositions de l’IA', () => {
    const pending = { ...product, conops: { ...product.conops, aiPending: ['field:training'] } }
    const check = (p: typeof product) => conopsChecklist(p, [mission], buildConops(p, [mission])).find((c) => c.id === 'aiReviewed')?.ok
    expect(check(product)).toBe(true)
    expect(check(pending)).toBe(false)
  })
})

describe('Cible proposée par l’IA (lot G2)', () => {
  it('envoie l’Actuel (activités avec leur ref et leurs irritants), le cadrage et les versions', () => {
    const ctx = targetProposalContext(product, mission)
    expect(ctx.versions).toEqual(['V1 — Prise d’appel unifiée', 'V2 — Localisation automatique'])
    expect(ctx.mission.activities.find((a) => a.ref === 'c-transferer')).toMatchObject({ actor: 'Opérateur de prise d’appel', phase: 'Qualification', painPoints: ['3 appels sur 10 transférés plus d’une fois ; l’appelant se répète'] })
    expect(ctx.mission.actors.find((a) => a.name === 'Service de localisation')?.kind).toBe('system')
  })

  it('construit la Cible : activités reprises (même identifiant), nouvelles, versions résolues ou créées', () => {
    const { target, newVersions } = targetFromProposal(product, mission, {
      activities: [
        { name: 'Composer le 112', actor: 'Appelant', phase: 'Décroché', from: 'c-appeler', version: 'hors produit' },
        { name: 'Décrocher', actor: 'Opérateur de prise d’appel', phase: 'Décroché', from: 'c-decrocher', version: 'V1' },
        { name: 'Localiser le téléphone', actor: 'Plateforme', phase: 'Localisation', version: 'V3 — Prévision' },
        { name: 'Activité fantôme', actor: 'Inconnu', phase: 'Décroché' },
      ],
      interactions: [
        { from: 'Composer le 112', to: 'Décrocher', information: 'Appel' },
        { from: 'Composer le 112', to: 'Décrocher', information: 'Appel' },
        { from: 'Inconnue', to: 'Décrocher' },
      ],
      newActors: [{ name: 'Service de localisation', kind: 'system' }, { name: 'Plateforme', kind: 'system' }],
    })
    expect(target.activities.map((a) => [a.id, a.name, a.productVersionId])).toEqual([
      ['c-appeler', 'Composer le 112', OUT_OF_PRODUCT],
      ['c-decrocher', 'Décrocher', 'v1-prise-unifiee'],
      [target.activities[2].id, 'Localiser le téléphone', newVersions[0].id],
    ])
    // Une activité reprise telle quelle garde ses irritants ; transformée, elle est censée les traiter.
    expect(target.activities[1].painPoints).toHaveLength(1)
    expect(target.activities[0].painPoints).toHaveLength(0)
    expect(newVersions.map((v) => v.name)).toEqual(['V3 — Prévision'])
    expect(target.actors.filter((a) => a.name === 'Service de localisation')).toHaveLength(1)
    expect(target.actors.find((a) => a.name === 'Plateforme')?.kind).toBe('system')
    expect(target.interactions).toHaveLength(1)
    // L'Actuel n'est pas touché.
    expect(mission.activities.find((a) => a.id === 'c-appeler')?.name).toBe('Composer le 18, 15 ou 17')
  })

  it('une Cible proposée reste « à relire » jusqu’à sa validation ; sans objet si elle a été supprimée', () => {
    const c = markTargetPending(product.conops, mission.id)
    expect(isTargetPending(c, mission.id)).toBe(true)
    expect(pendingProposals(c, [mission])).toEqual([`target:${mission.id}`])
    expect(pendingProposals(c, [{ ...mission, target: undefined }])).toEqual([])
    expect(pendingProposals(acceptTarget(c, mission.id), [mission])).toEqual([])
  })
})
