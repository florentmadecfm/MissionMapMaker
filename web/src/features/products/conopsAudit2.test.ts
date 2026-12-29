import { describe, expect, it } from 'vitest'
import type { Product, Project } from '../../api/types'
import { migrateRisks, normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { buildConops, kpiDeadline, systemsByFrontier } from './conopsDocument'
import { conopsChanges, conopsPlainText } from './conopsText'
import { conopsChecklist } from './conopsChecklist'
import { absentDeciders } from './conopsSubstance'
import { degradedLikeNominal, duplicateScenarios, orphanSteps, withoutOrphanSteps } from './conopsScenarios'
import { kpiProblem } from './conopsChecklist'
import { applyScenarioDetails, fillHole, holeSpots, scenarioDetailContext } from './conopsEssentials'
import { mergeRiskDrafts, parseRiskLine } from './conopsRisks'
import { applyDrafts, draftableFields, fieldsToRepair } from './conopsDraft'
import * as docx from 'docx'
import { buildConopsDocx } from './exportConops'
import { goneRoles, roleImpacts } from './conopsImpacts'

// Lots K du 2e audit qualité du CONOPS produit.
const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const mission = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project
const example = normalizeProduct(emergencyProduct(base, 'm1'))
const check = (p: Product, id: string, missions: Project[] = [mission]) => conopsChecklist(p, missions, buildConops(p, missions, { document: true })).find((c) => c.id === id)!
const text = (p: Product, missions: Project[] = [mission]) => conopsPlainText(buildConops(p, missions, { document: true }), p.conops)
const scenario = (p: Product, code: string) => p.conops.scenarios.find((s) => s.code === code)!
const withScenario = (p: Product, code: string, patch: object): Product => ({
  ...p,
  conops: { ...p.conops, scenarios: p.conops.scenarios.map((s) => (s.code === code ? { ...s, ...patch } : s)) },
})

describe('lot K1 : ce qui était faux dans le livrable', () => {
  it('un système voisin est hors du produit ; un système qui porte une activité du produit en fait partie', () => {
    expect(systemsByFrontier(example, [mission])).toEqual({ neighbours: ['Service de localisation'], components: [] })
    expect(check(example, 'systems').ok).toBe(true)
    // Localisation remise dans le produit (V2) : composant, plus voisin.
    const inside = {
      ...mission,
      target: { ...mission.target!, activities: mission.target!.activities.map((a) => (a.id === 't-localiser' ? { ...a, productVersionId: example.versions[1].id } : a)) },
    } as Project
    expect(systemsByFrontier(example, [inside])).toEqual({ neighbours: [], components: ['Service de localisation'] })
    expect(text(example, [inside])).toContain('Le système Service de localisation porte des activités du produit : il en fait partie (§3).')
    expect(check(example, 'systems', [inside]).ok).toBe(false)
  })

  it('une étape dont l’activité a quitté la carte est dite, contrôlée et se retire', () => {
    const gone = { ...mission, target: { ...mission.target!, activities: mission.target!.activities.filter((a) => a.id !== 't-fiche') } } as Project
    expect(orphanSteps(example, [gone]).map((o) => o.scenario.code)).toEqual(['SCN-001'])
    const doc = text(example, [gone])
    expect(doc).toContain('[À compléter] : étape dont l’activité a été retirée de la carte Cible')
    expect(doc).not.toContain('? : …')
    const c = check(example, 'orphanSteps', [gone])
    expect([c.ok, c.level]).toEqual([false, 'essential'])
    expect(c.hint).toContain('SCN-001 (1 étape)')
    const repaired = { ...example, conops: withoutOrphanSteps(example.conops, orphanSteps(example, [gone])) }
    expect(check(repaired, 'orphanSteps', [gone]).ok).toBe(true)
    expect(scenario(repaired, 'SCN-001').steps).toHaveLength(scenario(example, 'SCN-001').steps.length - 1)
  })

  it('un rôle qui disparaît de la mission est signalé tant que son devenir n’est pas dit', () => {
    // Le chef de salle perd sa seule activité dans la Cible.
    const gone = { ...mission, target: { ...mission.target!, activities: mission.target!.activities.filter((a) => a.id !== 't-engager') } } as Project
    expect(roleImpacts(example, gone, true).find((r) => r.actor === 'Chef de salle')?.isGone).toBe(true)
    expect(goneRoles(example, [gone]).map((g) => g.actor)).toEqual(['Chef de salle'])
    // Des impacts sur l'organisation qui ne disent rien du chef de salle.
    const silent = { ...example, conops: { ...example.conops, organizationalImpacts: 'Les opérateurs des trois services travaillent sur une file unique.' } }
    const doc = text(silent, [gone])
    expect(doc).toContain('Chef de salle (plus aucune activité dans la mission)')
    expect(doc).toContain('devenir de « Chef de salle », qui n’a plus aucune activité dans la mission')
    expect(check(silent, 'goneRoles', [gone]).ok).toBe(false)
    const told = { ...example, conops: { ...example.conops, organizationalImpacts: 'Les chefs de salle deviennent superviseurs de la file unique.' } }
    expect(check(told, 'goneRoles', [gone]).ok).toBe(true)
    expect(text(told, [gone])).not.toContain('devenir de « Chef de salle »')
  })

  it('le décideur agit à une étape de son scénario (l’exemple 112 corrigé)', () => {
    expect(absentDeciders(example, [mission])).toEqual([])
    expect(check(example, 'decisionMakers').ok).toBe(true)
    // SCN-003 : le chef de salle déciderait sans intervenir à aucune étape.
    const wrong = withScenario(example, 'SCN-003', { decisionPoint: { ...scenario(example, 'SCN-003').decisionPoint, who: 'Chef de salle' } })
    const [d] = absentDeciders(wrong, [mission])
    expect([d.scenario.code, d.who, d.stepActors, d.activities.map((a) => a.name)]).toEqual(['SCN-003', 'Chef de salle', ['Opérateur de prise d’appel'], ['Engager les moyens depuis la fiche']])
    const c = check(wrong, 'decisionMakers')
    expect(c.ok).toBe(false)
    expect(c.hint).toContain('SCN-003 : « Chef de salle » — n’intervient à aucune étape du scénario')
  })

  it('l’exemple 112 ne bute que sur la relecture et la validation par l’exploitant', () => {
    const failing = conopsChecklist(example, [mission], buildConops(example, [mission], { document: true }))
      .filter((c) => !c.ok)
      .map((c) => c.id)
    expect(failing).toEqual(['reviewApproved', 'validation'])
  })
})

describe('lot K2 : les contrôles qui laissaient passer', () => {
  it('une cible égale au départ ne mesure aucun effet', () => {
    expect(kpiProblem({ baseline: '25', target: '10' })).toBeNull()
    expect(kpiProblem({ baseline: '4,5', target: '4.5 min' })).toBe('same')
    expect(kpiProblem({ baseline: '25', target: '[à chiffrer]' })).toBe('figures')
    const flat = { ...example, kpis: example.kpis.map((k, i) => (i === 0 ? { ...k, target: k.baseline } : k)) }
    const c = check(flat, 'moe')
    expect([c.ok, c.level]).toEqual([false, 'essential'])
    expect(c.hint).toContain('cible égale au départ, aucun effet mesuré : « Délai de décroché »')
  })

  it('deux scénarios qui racontent la même chose', () => {
    expect(duplicateScenarios(example.conops)).toEqual([])
    const copy = { ...scenario(example, 'SCN-001'), id: 'copie', code: 'SCN-009', title: 'Un témoin appelle depuis la route' }
    const twice = { ...example, conops: { ...example.conops, scenarios: [...example.conops.scenarios, copy] } }
    expect(duplicateScenarios(twice.conops).map(([a, b]) => [a.code, b.code])).toEqual([['SCN-001', 'SCN-009']])
    expect(check(twice, 'duplicates').hint).toContain('SCN-001 et SCN-009 — racontent la même chose')
  })

  it('une panne qui déroule les étapes du nominal ne montre aucun mode dégradé', () => {
    expect(degradedLikeNominal(example.conops)).toEqual([])
    const lazy = withScenario(example, 'SCN-003', { steps: scenario(example, 'SCN-001').steps })
    expect(degradedLikeNominal(lazy.conops).map((d) => [d.scenario.code, d.nominal.code])).toEqual([['SCN-003', 'SCN-001']])
    expect(check(lazy, 'degradedDiffers').ok).toBe(false)
  })
})

describe('lot K4 : ce qui est décidé au point de décision', () => {
  it('le document dit qui décide quoi', () => {
    expect(text(example)).toContain('Point de décision : Chef de salle décide de regrouper les appels sur l’événement, au 5e appel pour un même lieu')
  })

  it('une fiche sans « quoi » est incomplète ; l’IA ne remplit que ce qui manque', () => {
    const vague = withScenario(example, 'SCN-002', { decisionPoint: { who: 'Chef de salle', when: 'au 5e appel' } })
    expect(check(vague, 'scenarioDetails').ok).toBe(false)
    const sc = scenario(vague, 'SCN-002')
    expect(scenarioDetailContext(vague, [mission])!.fields.map((f) => f.key)).toEqual([`scn:${sc.id}:decisionWhat`])
    const { conops } = applyScenarioDetails(vague.conops, [
      { key: `scn:${sc.id}:decisionWhat`, text: 'Ce qui est décidé : de regrouper les appels' },
      { key: `scn:${sc.id}:decisionWho`, text: 'Opérateur' },
    ])
    const dp = conops.scenarios.find((s) => s.id === sc.id)!.decisionPoint
    // Le libellé répété par l'IA est retiré (majuscule rendue en minuscule
    // au milieu de la phrase du document) ; le décideur écrit reste.
    expect(dp).toMatchObject({ who: 'Chef de salle', what: 'De regrouper les appels', when: 'au 5e appel' })
    const filledIn = { ...vague, conops }
    expect(text(filledIn)).toContain('Chef de salle décide de regrouper les appels, au 5e appel')
  })
})

describe('lot K5 : risques qualifiés, échéance et version des KPI', () => {
  const doc = (p: Product) => buildConops(p, [mission], { document: true })

  it('un risque d’avant (une ligne) se relit en risque à qualifier, avec un code stable', () => {
    const risks = migrateRisks(['Refus du personnel', { id: 'r9', code: 'RSQ-001', text: 'Panne réseau' }, ' '])
    expect(risks).toMatchObject([
      { id: 'risk_m1', code: 'RSQ-002', text: 'Refus du personnel' },
      { id: 'r9', code: 'RSQ-001', text: 'Panne réseau' },
      { id: 'risk_m3', code: 'RSQ-003', text: '' },
    ])
    expect(migrateRisks(['Refus du personnel'])).toEqual(migrateRisks(['Refus du personnel']))
  })

  it('le §8 présente chaque risque avec sa conséquence et sa parade ; ce qui manque est contrôlé', () => {
    expect(text(example)).toContain('RSQ-001 — Résistance au changement des services habitués à leur propre numéro | Les services gardent leurs numéros en parallèle')
    expect(check(example, 'riskMitigation').ok).toBe(true)
    const bare = { ...example, conops: { ...example.conops, risks: [{ id: 'r1', code: 'RSQ-001', text: 'Panne réseau', effect: 'Appels perdus' }] } }
    expect(text(bare)).toContain('RSQ-001 — Panne réseau | Appels perdus | ?')
    expect(check(bare, 'riskMitigation')).toMatchObject({ ok: false, hint: 'RSQ-001 (parade à dire) — étape 1 (Cadrer), §8.' })
  })

  it('l’IA écrit un risque par ligne ; il se relit en trois parties, sans rien écraser', () => {
    expect(parseRiskLine('RSQ-002 — Panne réseau — conséquence : appels perdus ; parade : lien de secours')).toEqual({
      code: 'RSQ-002',
      text: 'Panne réseau',
      effect: 'appels perdus',
      mitigation: 'lien de secours',
    })
    expect(parseRiskLine('Refus des opérateurs')).toEqual({ text: 'Refus des opérateurs' })
    const mine = [{ id: 'r1', code: 'RSQ-001', text: 'Panne réseau', effect: 'Appels perdus (écrit par moi)' }]
    const merged = mergeRiskDrafts(mine, ['RSQ-001 — Panne du réseau — conséquence : autre chose — parade : lien de secours', 'Refus des opérateurs — parade : formation'])
    expect(merged).toMatchObject([
      { id: 'r1', code: 'RSQ-001', text: 'Panne réseau', effect: 'Appels perdus (écrit par moi)', mitigation: 'lien de secours' },
      { code: 'RSQ-002', text: 'Refus des opérateurs', mitigation: 'formation' },
    ])
    // « Réparer (IA) » : l'IA reçoit les risques existants, avec leur code,
    // et la consigne de compléter.
    const p = { ...example, conops: { ...example.conops, risks: mine } }
    const [field] = fieldsToRepair('riskMitigation', doc(p), p.conops)
    expect(field).toMatchObject({ key: 'risks', list: true })
    expect(field.hint).toContain('en reprenant son code')
    expect(fieldsToRepair('riskMitigation', doc(example), example.conops)).toEqual([])
    const fields = draftableFields(doc(p)).filter((f) => f.key === 'risks')
    const { conops, applied } = applyDrafts(p.conops, fields, [{ key: 'risks', items: ['- RSQ-001 — Panne réseau — parade : lien de secours'] }])
    expect(applied).toEqual(['risks'])
    expect(conops.risks[0]).toMatchObject({ effect: 'Appels perdus (écrit par moi)', mitigation: 'lien de secours' })
    expect(conops.aiPending).toContain('field:risks')
  })

  it('un trou laissé par l’IA dans une parade se comble sur place', () => {
    const p = { ...example, conops: { ...example.conops, risks: [{ id: 'r1', code: 'RSQ-001', text: 'Panne réseau', effect: 'Appels perdus', mitigation: '[à préciser]' }] } }
    const spot = holeSpots(p, [mission]).find((h) => h.id === 'risk:r1:mitigation')!
    expect(spot.label).toBe('RSQ-001 — parade')
    expect(fillHole(p, spot, 'Lien de secours').conops.risks[0].mitigation).toBe('Lien de secours')
  })

  it('une version figée d’avant (risques en lignes) se relit et s’exporte encore', async () => {
    const frozenDoc = {
      ...doc(example),
      sections: doc(example).sections.map((sec) =>
        sec.id === 'impacts' ? { ...sec, blocks: [{ kind: 'listField', field: 'risks', label: 'Risques', placeholder: '' }] } : sec,
      ),
    }
    const frozenContext = { ...example.conops, risks: ['Résistance au changement'] } as unknown as typeof example.conops
    const changes = conopsChanges(frozenDoc, frozenContext, doc(example), example.conops)
    expect(changes.find((ch) => ch.id === 'impacts')?.removed).toContain('- Résistance au changement')
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, frozenDoc as ReturnType<typeof doc>, { ...frozenContext, snapshots: [] }))
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
  })

  it('une mesure d’efficacité dit pour quand et avec quelle version', () => {
    const [decroche] = example.kpis
    expect(kpiDeadline(example, decroche)).toBe('V1 — Prise d’appel unifiée, 6 mois après la mise en service')
    expect(kpiDeadline({ versions: [] }, decroche)).toBe('6 mois après la mise en service')
    expect(check(example, 'moeHorizon').ok).toBe(true)
    const undated = { ...example, kpis: example.kpis.map((k, i) => (i === 0 ? { ...k, versionId: undefined, horizon: undefined } : k)) }
    expect(check(undated, 'moeHorizon')).toMatchObject({ ok: false, hint: 'Sans échéance : « Délai de décroché » — Cadrer › Stratégie, §9.' })
    expect(text(undated)).toContain('délai de décroché, de 25 à 10 s ; délai de mise en alerte')
  })
})
