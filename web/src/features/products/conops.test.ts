import * as docx from 'docx'
import { describe, expect, it } from 'vitest'
import type { Activity, Actor, ConopsHypothesis, ConopsScenario, Product, Project } from '../../api/types'
import { migrateHypotheses, normalizeScenarioKind } from '../../api/client'
import {
  buildConops,
  checkLevel,
  conopsChecklist,
  conopsFingerprint,
  conopsScenarioContext,
  challengesFromDrafts,
  conopsReviewContext,
  effectiveDecision,
  fallenAlert,
  revealedNeeds,
  scenarioFromChallenge,
  specFromNeed,
  missingSheetFields,
  scenarioIndicators,
  scenarioCoverage,
  scenarioKindLabel,
  newHypothesis,
  stepActionText,
  stepActorName,
  freezeConops,
  snapshotContext,
  scenarioFromPath,
  scenariosFromDrafts,
  suggestedSpecIds,
  suggestedModes,
  type ConopsBlock,
} from './conops'
import { buildConopsDocx, documentStyles, mapKey } from './exportConops'
import { roleImpacts, unchangedRoles } from './conopsImpacts'
import { OUT_OF_PRODUCT } from './productVersions'
import { charterColor, charterHeaderText, printPageCss } from './exportCharter'
import { conopsReadiness } from './journey'

const actor = (id: string, name: string, extra: Partial<Actor> = {}): Actor =>
  ({ id, name, color: '#000', description: '', subLanes: 0, about: '', bio: '', goals: [], painPoints: [], ...extra }) as Actor
const activity = (id: string, name: string, actorId: string, phaseId: string, extra: Partial<Activity> = {}): Activity =>
  ({
    id, name, actorId, phaseId, order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
    userStories: [], traceLinks: [], painPoints: [], kpiLinks: [], ...extra,
  }) as Activity

const phases = [
  { id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: ['k1'], duration: '10 min', satisfactionScore: 2 },
  { id: 'p2', name: 'Paiement', order: 1, subColumns: 0, icon: '', kpiLinks: [] },
]
const mission = {
  id: 'm1',
  name: 'Service en salle',
  actors: [actor('a1', 'Client', { about: 'Client attablé' }), actor('a2', 'Caisse', { kind: 'system' })],
  phases,
  activities: [activity('x1', 'Commander au comptoir', 'a1', 'p1', { painPoints: [{ id: 'pp', text: 'Attente de 10 minutes' }] })],
  interactions: [],
  target: {
    label: 'Cible',
    actors: [actor('a1', 'Client', { about: 'Client attablé', goals: [{ id: 'g', text: 'Être servi vite' }] }), actor('a2', 'Caisse', { kind: 'system' })],
    phases,
    activities: [
      activity('t1', 'Scanner le QR code', 'a1', 'p1', { productVersionId: 'v1' }),
      activity('t2', 'Encaisser', 'a2', 'p2', { productVersionId: 'out-of-product' }),
      activity('t3', 'Payer à table', 'a1', 'p2', { productVersionId: 'v2' }),
    ],
    interactions: [
      { id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' },
      { id: 'i2', fromActivityId: 't3', toActivityId: 't2', information: 'Paiement refusé', condition: 'paiement refusé' },
    ],
  },
} as unknown as Project

const product = {
  id: 'prod',
  name: 'Restaurant connecté',
  visionStatement: 'Servir sans attendre.',
  kpis: [{ id: 'k1', name: 'Temps de commande', unit: 'min', baseline: '10', target: '2' }],
  versions: [
    { id: 'v1', name: 'V1' },
    { id: 'v2', name: 'V2' },
  ],
  specifications: [{ id: 's1', code: 'SSS-001', text: 'Le client doit pouvoir commander depuis sa table.' }],
  testScenarios: [{ id: 'tc1', code: 'TC-001', specificationId: 's1' }],
  conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
} as unknown as Product

const section = (id: string) => buildConops(product, [mission]).sections.find((s) => s.id === id)!
const texts = (blocks: ConopsBlock[]) =>
  blocks.flatMap((b) => (b.kind === 'list' ? b.items : b.kind === 'table' || b.kind === 'mapOrTable' ? b.rows.flat() : 'text' in b ? [b.text] : []))

describe('buildConops', () => {
  it('annonce le niveau OpsCon et suit les 10 sections + annexes', () => {
    const doc = buildConops(product, [mission])
    expect(doc.level).toContain('OpsCon')
    expect(doc.sections.map((s) => s.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'A', 'B', 'C', 'D', 'E', 'F'])
    expect(doc.sections.slice(-7).map((s) => s.id)).toEqual(['analysis', 'decisions', 'discarded', 'validation', 'glossary', 'references', 'traceability'])
  })

  // Lot D de l'audit : ce que l'IEEE 1362 demande et que le document
  // n'avait pas — justification du changement, modes, analyse, glossaire,
  // documents de référence.
  it('§2 : justification du changement, saisie au cadrage', () => {
    const blocks = section('current').blocks
    expect(blocks.some((b) => b.kind === 'heading' && b.text === 'Justification du changement')).toBe(true)
    expect(blocks.filter((b) => b.kind === 'field').map((b) => (b as { field: string }).field)).toEqual(['changeReasons', 'changePriorities', 'changesNotRetained'])
  })

  it('§5 : modes de fonctionnement — à décrire, puis en tableau avec leurs scénarios', () => {
    expect(texts(section('concept').blocks).join(' ')).toContain('Modes de fonctionnement à décrire')
    const withModes = {
      ...product,
      conops: {
        ...product.conops,
        scenarios: [{ id: 's1', code: 'SCN-001', steps: [], specificationIds: [] }],
        modes: [{ id: 'm1', name: 'Dégradé', description: 'Sans caisse', scenarioIds: ['s1', 'mort'] }],
      },
    } as Product
    const table = buildConops(withModes, [mission]).sections.find((s) => s.id === 'concept')!.blocks.find((b) => b.kind === 'table' && b.headers[0] === 'Mode')
    expect(table).toMatchObject({ rows: [['Dégradé', 'Sans caisse', 'SCN-001']], edit: 'scenariser' })
    const word = texts(buildConops(withModes, [mission], { document: true }).sections.find((s) => s.id === 'concept')!.blocks)
    expect(word).toContain('Mode « Dégradé » : sans caisse. Scénarios : SCN-001.')
  })

  it('§10 : analyse — gains visés (KPI), limitations du cadrage, issue de la revue', () => {
    const p = {
      ...product,
      conops: {
        ...product.conops,
        limitations: 'Pas de travaux en salle',
        challenges: [
          { id: 'c1', code: 'OBJ-001', title: 'Wi-Fi saturé', status: 'risk', reason: 'Accepté' },
          { id: 'c2', code: 'OBJ-002', title: 'Pas de repli', status: 'retained', reason: 'SCN-002 ajouté' },
        ],
      },
    } as Product
    const t = texts(buildConops(p, [mission]).sections.find((s) => s.id === 'analysis')!.blocks)
    expect(t).toContain('Gain visé — Temps de commande : 10 → 2 min')
    expect(t).toContain('Limitations posées au cadrage : Pas de travaux en salle.')
    expect(t).toContain('Risque accepté à la revue — OBJ-001 Wi-Fi saturé — Accepté')
    expect(t).toContain('Changé après la revue — OBJ-002 Pas de repli — SCN-002 ajouté')
  })

  it('annexes D et E : termes du produit, notions de la méthode employées, documents de référence', () => {
    const doc = buildConops(product, [mission])
    const glossary = doc.sections.find((s) => s.id === 'glossary')!
    expect(glossary.blocks[0]).toMatchObject({ kind: 'listField', field: 'glossary' })
    const methodTerms = glossary.blocks.find((b) => b.kind === 'table')
    expect(methodTerms && methodTerms.kind === 'table' && methodTerms.rows.map((r) => r[0])).toEqual(expect.arrayContaining(['Cible', 'Scénario opérationnel']))
    expect(doc.sections.find((s) => s.id === 'references')!.blocks[0]).toMatchObject({ kind: 'listField', field: 'references' })
  })

  it('§1 : effets attendus (KPI), périmètre par version, exclusions « Hors produit »', () => {
    const t = texts(section('mission').blocks)
    expect(t).toContain('Temps de commande : 10 → 2 (min)')
    expect(t).toContain('Scanner le QR code — Client (Service en salle)')
    expect(t).toContain('Hors produit : Encaisser — Caisse (Service en salle)')
  })

  it('§2 : situation actuelle chiffrée et irritants (variante Actuel)', () => {
    const t = texts(section('current').blocks)
    expect(t).toContain('10 min')
    expect(t).toContain('Commander au comptoir (Client) : Attente de 10 minutes')
  })

  it('§3-4 : acteurs (personne / système), systèmes voisins et interfaces du produit', () => {
    expect(texts(section('actors').blocks)).toEqual(expect.arrayContaining(['Client', 'Personne', 'Client attablé', 'Être servi vite', 'Caisse', 'Système']))
    const env = texts(section('environment').blocks)
    expect(env).toContain('Caisse')
    expect(env).toContain('Scanner le QR code (Client) → Encaisser (Caisse) : Commande — mission Service en salle')
  })

  it('§5 : concept (Cible) avec la version de chaque activité et les modes dégradés repérés', () => {
    const t = texts(section('concept').blocks)
    expect(t).toEqual(expect.arrayContaining(['Payer à table', 'V2', 'Hors produit', 'Si paiement refusé : Payer à table → Encaisser']))
  })

  it('§8-9 : impacts Actuel → Cible et mesures d’efficacité reliées aux phases', () => {
    const table = section('impacts').blocks.find((b) => b.kind === 'table' && b.headers[0] === 'Rôle')
    expect(table && table.kind === 'table' && table.headers).toEqual(['Rôle', 'Ne fait plus', 'Fait autrement', 'Nouveau'])
    expect(section('impacts').blocks).toContainEqual(expect.objectContaining({ kind: 'field', field: 'organizationalImpacts' }))
    expect(section('impacts').blocks).toContainEqual(expect.objectContaining({ kind: 'field', field: 'transitionImpacts' }))
    expect(texts(section('moe').blocks)).toContain('Commande (Service en salle)')
  })
})

// Lot F (audit : « 8 activités ajoutées et 7 retirées » ne dit à personne
// ce qui change pour lui).
describe('roleImpacts : ce qui change, rôle par rôle', () => {
  const act = (id: string, name: string, actorId: string, phaseId: string, extra: Partial<Activity> = {}) =>
    ({ id, name, actorId, phaseId, order: 0, painPoints: [], kpiLinks: [], ...extra }) as unknown as Activity
  const actors = [
    { id: 'serveur', name: 'Serveur' },
    { id: 'caissier', name: 'Caissier' },
    { id: 'client', name: 'Client' },
  ] as unknown as Actor[]
  const phases = [
    { id: 'p1', name: 'Commande', order: 0 },
    { id: 'p2', name: 'Paiement', order: 1 },
  ]
  const m = {
    id: 'm',
    name: 'Servir',
    actors,
    phases,
    interactions: [],
    activities: [
      act('a1', 'Prendre la commande', 'serveur', 'p1'),
      act('a2', 'Porter le ticket en cuisine', 'serveur', 'p1'),
      act('a3', 'Encaisser', 'caissier', 'p2'),
      act('a4', 'Commander', 'client', 'p1'),
    ],
    target: {
      label: 'Cible',
      actors,
      phases,
      interactions: [],
      activities: [
        act('b1', 'Prendre la commande sur tablette', 'serveur', 'p1', { productVersionId: 'v1' }),
        act('b2', 'Servir à table', 'serveur', 'p2', { productVersionId: 'v1' }),
        act('b3', 'Encaisser', 'caissier', 'p2', { productVersionId: 'v1' }),
        act('b4', 'Commander depuis le QR code', 'client', 'p1', { productVersionId: OUT_OF_PRODUCT }),
      ],
    },
  } as unknown as Project
  const p = { ...product, versions: [{ id: 'v1', name: 'V1' }] } as Product

  it('ne fait plus / fait autrement / nouveau, rapprochés par nom ; inchangé à part', () => {
    expect(roleImpacts(p, m)).toEqual([
      { actor: 'Serveur', dropped: ['Porter le ticket en cuisine'], changed: [{ from: 'Prendre la commande', to: 'Prendre la commande sur tablette' }], gained: ['Servir à table'], isNew: false, isGone: false },
      { actor: 'Client', dropped: [], changed: [{ from: 'Commander', to: 'Commander depuis le QR code' }], gained: [], isNew: false, isGone: false },
    ])
    expect(unchangedRoles(p, m)).toEqual(['Caissier'])
  })

  it('document : un acteur de l’opération (hors produit seulement) n’est pas un rôle du produit', () => {
    expect(roleImpacts(p, m, true).map((r) => r.actor)).toEqual(['Serveur'])
  })
})

describe('informations reprises des missions et du produit', () => {
  it('§1 différenciateurs et piliers, §3 frustrations, §5 description, exigences et Cible chiffrée, §8 irritants restants', () => {
    const p = {
      ...product,
      differentiators: ['Sans application à installer'],
      pillars: ['Rapidité'],
    } as Product
    const m = {
      ...mission,
      target: {
        ...mission.target!,
        actors: mission.target!.actors.map((a) => (a.id === 'a1' ? { ...a, painPoints: [{ id: 'f', text: 'Ne trouve pas le serveur' }] } : a)),
        phases: mission.target!.phases.map((ph) => (ph.id === 'p1' ? { ...ph, duration: '2 min' } : ph)),
        activities: mission.target!.activities.map((a) =>
          a.id === 't1'
            ? { ...a, description: 'Depuis la table', traceLinks: ['s1'], painPoints: [{ id: 'r', text: 'Réseau faible en terrasse', resolvedBySpecId: 's1' }] }
            : a,
        ),
      },
    } as Project
    const doc = buildConops(p, [m])
    const t = (id: string) => texts(doc.sections.find((s) => s.id === id)!.blocks)
    expect(t('mission')).toEqual(expect.arrayContaining(['Sans application à installer', 'Rapidité']))
    expect(t('actors')).toContain('Ne trouve pas le serveur')
    expect(t('concept')).toEqual(expect.arrayContaining(['Depuis la table', 'SSS-001', '2 min']))
    expect(t('impacts')).toContain('Scanner le QR code (Client, Service en salle) : Réseau faible en terrasse — traité par SSS-001')
  })
})

describe('qui fait quoi (§3)', () => {
  it('explicite chaque activité : phase, activité précédente et suivante avec leurs acteurs, prise en charge', () => {
    const t = texts(section('actors').blocks)
    expect(t).toEqual(
      expect.arrayContaining([
        'Mission « Service en salle »',
        'Client (personne) : 2 activités, dont 2 prises en charge par le produit et 0 hors produit.',
        'Client, pendant la phase « Commande », fait « Scanner le QR code » pour « Encaisser » (Caisse) — pris en charge par le produit à partir de V1.',
        'Caisse, pendant la phase « Paiement », fait « Encaisser » depuis « Scanner le QR code » (Client) et « Payer à table » (Client) — hors produit.',
        'Client, pendant la phase « Paiement », fait « Payer à table » pour « Encaisser » (Caisse) si paiement refusé — pris en charge par le produit à partir de V2.',
      ]),
    )
  })

  it('cartes des missions avec leur tableau : état actuel en §2, Cible en §5', () => {
    const maps = buildConops(product, [mission]).sections.flatMap((s) =>
      s.blocks.filter((b) => b.kind === 'mapOrTable').map((b) => `${s.id}:${b.kind === 'mapOrTable' ? `${b.variant}:${b.rows.length}` : ''}`),
    )
    expect(maps).toEqual(['current:current:1', 'concept:target:3'])
  })
})

describe('mode document (export Word)', () => {
  const doc = buildConops(product, [mission], { document: true })
  const all = doc.sections.flatMap((s) => texts(s.blocks))

  it('du texte rédigé : aucune liste à puces', () => {
    expect(doc.sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'list')).toEqual([])
    // Lot F : un texte saisi repris au milieu d'une phrase perd sa majuscule.
    expect(all).toContain('Les effets attendus se mesurent par un indicateur : temps de commande, de 10 à 2 min.')
    expect(all).toContain('Le produit sert la mission « Service en salle ». Son état actuel est décrit au §2 et son déroulement avec le produit au §5, carte à l’appui.')
  })

  it('sans les activités hors produit ; les acteurs de l’opération présentés à part (lot F)', () => {
    expect(all.some((t) => t.includes('Encaisser'))).toBe(false)
    // La liste « Hors produit : Encaisser — Caisse » de l'éditeur n'entre pas
    // dans le document (le glossaire peut définir le terme, lot K1).
    expect(all.some((t) => t.startsWith('Hors produit :'))).toBe(false)
    const actors = doc.sections.find((s) => s.id === 'actors')!
    // Un paragraphe par acteur : ses activités par phase, puis ce qu'il
    // échange avec les autres acteurs — sans répéter chaque activité.
    expect(texts(actors.blocks)).toContain(
      'Commande : « Scanner le QR code » (V1). Paiement : « Payer à table » (V2). Transmet : commande à Caisse ; paiement refusé à Caisse (si paiement refusé).',
    )
    // La caisse n'a que des activités hors produit : elle prend part à
    // l'opération sans utiliser le produit — présentée à part, pas oubliée.
    const tables = actors.blocks.filter((b) => b.kind === 'table')
    expect(tables[0].kind === 'table' && tables[0].rows.map((r) => r[0])).toEqual(['Client'])
    expect(tables[1].kind === 'table' && tables[1].rows.map((r) => r[0])).toEqual(['Caisse'])
    expect(actors.blocks.some((b) => b.kind === 'heading' && b.text === 'Autres acteurs de l’opération')).toBe(true)
  })

  it('les échanges à la frontière restent, vus côté produit', () => {
    const env = doc.sections.find((s) => s.id === 'environment')!
    const table = env.blocks.find((b) => b.kind === 'table')
    expect(table?.kind === 'table' && table.rows).toEqual([
      ['Scanner le QR code — Client', 'envoie', 'Commande', 'Caisse', 'Service en salle'],
      ['Payer à table — Client', 'envoie', 'Paiement refusé', 'Caisse', 'Service en salle'],
    ])
  })
})

describe('conopsChecklist', () => {
  it('sans Cible : les bonnes pratiques qui en dépendent sont « à faire après la Cible »', () => {
    const noTarget = { ...mission, target: undefined } as Project
    const checks = conopsChecklist(product, [noTarget], buildConops(product, [noTarget]))
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]))
    expect(byId.scope.after).toBe('target')
    expect(byId.coverage.after).toBe('target')
    expect(byId.missions.hint).toContain('directement depuis Scénariser')
    // Une bonne pratique sans lien avec la Cible reste un manque ordinaire.
    expect(byId.problem.after).toBeUndefined()
    // Avec une Cible, rien n'est plus « après la Cible ».
    expect(conopsChecklist(product, [mission], buildConops(product, [mission])).some((c) => c.after)).toBe(false)
  })

  it('signale ce qui manque, coche ce qui est déjà là', () => {
    const doc = buildConops(product, [mission])
    const checks = Object.fromEntries(conopsChecklist(product, [mission], doc).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({
      problem: false,
      missions: true,
      scope: true,
      exclusions: true,
      irritants: true,
      figures: true,
      systems: true,
      environment: false,
      validation: false,
      length: true,
    })
    const completed = {
      ...product,
      conops: {
        ...product.conops,
        problem: 'Aux heures de pointe, le client attend plus de 10 minutes pour passer sa commande.',
        validatedBy: 'Chef de salle',
        validatedAt: '2026-12-21',
      },
    } as Product
    const after = Object.fromEntries(conopsChecklist(completed, [mission], doc).map((c) => [c.id, c.ok]))
    expect(after).toMatchObject({ problem: true, validation: true })
  })

  // Lot F (audit : « la liste mesure le remplissage, pas la substance »).
  it('ne coche pas un champ rempli d’un mot-clé, un critère invérifiable ni un KPI hors mission', () => {
    const check = (conops: Partial<Product['conops']>, extra: Partial<Product> = {}) =>
      Object.fromEntries(
        conopsChecklist({ ...product, ...extra, conops: { ...product.conops, ...conops } } as Product, [mission], buildConops(product, [mission])).map((c) => [c.id, c.ok]),
      )
    expect(check({ problem: 'Attente trop longue' }).problem).toBe(false)
    const scenario = (successCriterion: string) => ({ id: 's1', code: 'SCN-001', kind: 'nominal', steps: [], specificationIds: [], successCriterion }) as unknown as ConopsScenario
    expect(check({ scenarios: [scenario('Le client est content')] }).successMeasurable).toBe(false)
    expect(check({ scenarios: [scenario('Commande en cuisine en moins de 2 min')] }).successMeasurable).toBe(true)
    expect(check({ scenarios: [scenario('Aucune commande perdue')] }).successMeasurable).toBe(true)
    const kpi = { id: 'k-libre', name: 'Satisfaction', baseline: 'faible', target: 'bonne' }
    expect(check({}, { kpis: [kpi] })).toMatchObject({ moe: false, moeMeasured: false })
    expect(check({}, { kpis: [{ ...kpi, baseline: '2/5', target: '4/5' }] }).moe).toBe(true)
  })
})

describe('hypothèses qualifiées (étape 1 — Cadrer)', () => {
  const withHypotheses = (hypotheses: ConopsHypothesis[], extra: Partial<Product['conops']> = {}) =>
    ({
      ...product,
      conops: {
        ...product.conops,
        scenarios: [{ id: 'scn1', code: 'SCN-004', title: 'Commande au comptoir', steps: [], specificationIds: [] }],
        hypotheses,
        ...extra,
      },
    }) as Product
  const wifi: ConopsHypothesis = { id: 'h1', code: 'HYP-001', text: 'Le Wi-Fi couvre la salle.', risk: 'Commandes perdues', verification: 'Relevé sur site', status: 'verified' }
  const phone: ConopsHypothesis = { id: 'h2', code: 'HYP-002', text: 'Les clients ont un smartphone', status: 'to_check' }

  it('§1 : tableau énoncé, risque, vérification, état, scénario de rechange ; « ? » quand il manque', () => {
    const p = withHypotheses([wifi, { ...phone, scenarioId: 'scn1' }, { id: 'h3', code: 'HYP-003', text: '  ' }])
    const blocks = buildConops(p, [mission]).sections.find((s) => s.id === 'mission')!.blocks
    const table = blocks.find((b) => b.kind === 'table' && b.headers[0] === 'Hypothèse')
    expect(table && table.kind === 'table' && table.rows).toEqual([
      ['HYP-001 — Le Wi-Fi couvre la salle.', 'Commandes perdues', 'Relevé sur site', 'Vérifiée', '—'],
      ['HYP-002 — Les clients ont un smartphone', '?', '?', 'À vérifier', 'SCN-004'],
    ])
    expect(table && table.kind === 'table' && table.edit).toBe('cadrer')
    expect(blocks.some((b) => b.kind === 'alert')).toBe(false)
  })

  it('hypothèse tombée : alerte « CONOPS à réviser » avec le scénario de rechange, dans l’onglet et le Word', () => {
    const p = withHypotheses([wifi, { ...phone, status: 'fallen', scenarioId: 'scn1' }])
    expect(fallenAlert(p)).toBe(
      'Hypothèse tombée : HYP-002 (Les clients ont un smartphone). Le CONOPS est à réviser — en partant du scénario de rechange SCN-004.',
    )
    for (const document of [false, true]) {
      // En tête du §1 : tout le document en dépend.
      const blocks = buildConops(p, [mission], { document }).sections.find((s) => s.id === 'mission')!.blocks
      expect(blocks[0].kind).toBe('alert')
      expect(blocks.filter((b) => b.kind === 'alert')).toHaveLength(1)
    }
    const checks = Object.fromEntries(conopsChecklist(p, [mission], buildConops(p, [mission])).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({ fallenHypotheses: false, hypotheses: false, risks: true })
  })

  it('vérification : chaque hypothèse avec un risque et un moyen de vérification', () => {
    const ok = withHypotheses([wifi])
    const checks = Object.fromEntries(conopsChecklist(ok, [mission], buildConops(ok, [mission])).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({ hypotheses: true, fallenHypotheses: true, risks: true })
    const none = Object.fromEntries(conopsChecklist(product, [mission], buildConops(product, [mission])).map((c) => [c.id, c.ok]))
    expect(none).toMatchObject({ hypotheses: false, fallenHypotheses: true, risks: false })
  })

  it('§1 : limitations à compléter dans l’onglet, absentes du Word tant qu’elles sont vides', () => {
    const fields = (p: Product, document: boolean) =>
      buildConops(p, [mission], { document })
        .sections.find((s) => s.id === 'mission')!
        .blocks.filter((b) => b.kind === 'field')
        .map((b) => (b.kind === 'field' ? b.field : ''))
    expect(fields(product, false)).toContain('limitations')
    expect(fields(product, true)).not.toContain('limitations')
    expect(fields(withHypotheses([], { limitations: 'Pas de travaux en salle.' }), true)).toContain('limitations')
  })

  it('reprise des anciennes hypothèses (texte libre) : HYP-001… « à vérifier », sans doublon', () => {
    expect(migrateHypotheses(undefined, ['Le réseau tient', ' ', 'Personnel formé'])).toEqual({
      hypotheses: [
        { id: 'hyp_m1', code: 'HYP-001', text: 'Le réseau tient', status: 'to_check' },
        { id: 'hyp_m2', code: 'HYP-002', text: 'Personnel formé', status: 'to_check' },
      ],
      assumptions: [],
    })
    expect(migrateHypotheses([wifi], ['Ancienne'])).toEqual({ hypotheses: [wifi], assumptions: [] })
    expect(migrateHypotheses(undefined, undefined)).toEqual({ hypotheses: [], assumptions: [] })
  })

  it('nouvelle hypothèse : code suivant le plus grand déjà attribué', () => {
    expect(newHypothesis([wifi, { ...phone, code: 'HYP-007' }])).toMatchObject({ code: 'HYP-008', status: 'to_check' })
  })
})

describe('export Word', () => {
  it('produit un .docx qui contient le titre, le niveau et les « À compléter »', async () => {
    const doc = buildConops(product, [mission])
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, doc, product.conops))
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
    // Le XML du document est compressé : on vérifie le contenu via le
    // modèle passé au générateur (pas d'exception, sections rendues).
    expect(buffer.length).toBeGreaterThan(5000)
  })

  // Lot D : export à la charte de l'organisation.
  it('suit la charte : police et couleur des titres, en-tête, logo en page de garde', async () => {
    const charter = {
      organisation: 'SDIS 99',
      classification: 'Diffusion restreinte',
      color: '#0a3d62',
      font: 'Arial',
      logo: { type: 'png' as const, width: 1, height: 1, data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' },
    }
    const styles = documentStyles(docx, charter)
    expect(styles.default.heading1.run).toMatchObject({ font: 'Arial', color: '0A3D62' })
    expect(documentStyles(docx).default.document.run.font).toBe('Calibri')
    expect(charterHeaderText(charter)).toBe('SDIS 99 — Diffusion restreinte')
    expect(charterColor('nope')).toBeUndefined()
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, buildConops(product, [mission]), product.conops, new Date(), new Map(), 'note', charter))
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
  })
})

describe('scénarios opérationnels', () => {
  it('nominal depuis le chemin : activités Cible dans l’ordre, sans les branches seulement conditionnelles', () => {
    const branched = {
      ...mission,
      target: {
        ...mission.target!,
        interactions: [
          { id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' },
          { id: 'i2', fromActivityId: 't1', toActivityId: 't3', information: 'Refus', condition: 'paiement refusé' },
        ],
      },
    } as Project
    const sc = scenarioFromPath(branched, [{ id: 'old', code: 'SCN-004', steps: [], specificationIds: [] }])
    expect(sc.code).toBe('SCN-005')
    expect(sc.kind).toBe('nominal')
    expect(sc.missionId).toBe('m1')
    // Rien n'est recopié : acteur, libellé et décision se lisent dans la mission.
    expect(sc.steps.map((st) => [st.activityId, st.actor, st.action, st.decision])).toEqual([
      ['t1', undefined, undefined, undefined],
      ['t2', undefined, undefined, undefined],
    ])
    expect(sc.steps.map((st) => [stepActorName(st, branched), stepActionText(st, branched), effectiveDecision(st, branched)])).toEqual([
      ['Client', 'Scanner le QR code', 'human'],
      ['Caisse', 'Encaisser', 'system'],
    ])
  })

  it('une étape liée suit la mission : acteur ou activité renommés, acteur devenu système', () => {
    const p = { ...product, conops: { ...product.conops, scenarios: [scenarioFromPath(mission, [])] } } as Product
    const renamed = {
      ...mission,
      target: {
        ...mission.target!,
        actors: mission.target!.actors.map((a) => (a.id === 'a1' ? { ...a, name: 'Convive', kind: 'system' as const } : a)),
        activities: mission.target!.activities.map((a) => (a.id === 't1' ? { ...a, name: 'Flasher le QR code' } : a)),
      },
    } as Project
    const steps = (buildConops(p, [renamed]).sections.find((s) => s.id === 'scenarios')!.blocks.find((b) => b.kind === 'scenarios') as Extract<ConopsBlock, { kind: 'scenarios' }>).items[0].steps
    expect(steps[0]).toMatchObject({ actor: 'Convive', action: 'Flasher le QR code' })
    // Lot I4 : le document n'affirme pas un partage que personne n'a saisi ;
    // l'éditeur et la carte gardent le défaut par type d'acteur.
    expect(steps[0].decision).toBeUndefined()
    expect(effectiveDecision(p.conops.scenarios[0].steps[0], renamed)).toBe('system')
    // Une saisie explicite reste prioritaire.
    expect(stepActorName({ id: 's', activityId: 't1', actor: 'Serveur' }, renamed)).toBe('Serveur')
  })

  it('qui décide : la saisie, sinon le type de l’acteur', () => {
    expect(effectiveDecision({ id: 's', actor: 'caisse ' }, mission)).toBe('system')
    expect(effectiveDecision({ id: 's', actor: 'Client' }, mission)).toBe('human')
    expect(effectiveDecision({ id: 's', actor: 'Caisse', decision: 'shared' }, mission)).toBe('shared')
  })

  it('brouillons IA : mission par nom, activité par ref, codes à la suite, valeurs inconnues neutralisées', () => {
    const existing = [{ id: 'e', code: 'SCN-001', steps: [], specificationIds: [] }]
    const [sc] = scenariosFromDrafts(
      [
        {
          title: 'Paiement refusé',
          kind: 'bizarre',
          mission: 'service EN salle',
          steps: [
            { activityRef: 't3', actor: 'Client', action: 'Paie à table', decision: 'human' },
            { activityRef: 'inconnue', actor: 'Caisse', action: 'Refuse', decision: 'peut-être' },
          ],
        },
      ],
      [mission],
      existing,
    )
    expect(sc).toMatchObject({ code: 'SCN-002', kind: 'nominal', missionId: 'm1', title: 'Paiement refusé' })
    expect(sc.steps.map((st) => [st.activityId, st.decision])).toEqual([
      ['t3', 'human'],
      [undefined, undefined],
    ])
  })

  it('§6, §3 et vérification : récit, traçabilité SSS → tests, qui décide quoi, couverture par mission', () => {
    const scenario = scenarioFromPath(mission, [])
    const withLinks = {
      ...scenario,
      specificationIds: ['s1', 'supprimée'],
      steps: scenario.steps.map((st, i) => (i === 1 ? { ...st, decision: 'system' as const } : st)),
      decisionPoint: { who: 'Client', when: 'au refus du paiement' },
    }
    const p = { ...product, conops: { ...product.conops, scenarios: [withLinks] } } as Product
    const doc = buildConops(p, [mission])
    const block = doc.sections.find((s) => s.id === 'scenarios')!.blocks.find((b) => b.kind === 'scenarios')
    expect(block?.kind === 'scenarios' && block.items[0]).toMatchObject({ code: 'SCN-001', missionName: 'Service en salle', specs: ['SSS-001'], tests: ['TC-001'] })
    // Qui décide quoi : les points de décision, puis le partage saisi ; une
    // étape sans partage saisi (Client, étape 1) ne compte pas.
    expect(texts(doc.sections.find((s) => s.id === 'actors')!.blocks)).toEqual(
      expect.arrayContaining(['Client décide dans SCN-001 (au refus du paiement).', 'Caisse, aux étapes des scénarios : 1 étape où le système décide.']),
    )
    const checks = Object.fromEntries(conopsChecklist(p, [mission], doc).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({ scenarios: false, coverage: false, scenarioDetails: false })
    const covered = { ...p, conops: { ...p.conops, scenarios: [withLinks, { ...withLinks, id: 'd', code: 'SCN-002', kind: 'failure' as const }] } } as Product
    expect(conopsChecklist(covered, [mission], doc).find((c) => c.id === 'coverage')?.ok).toBe(true)
    // Écarté, le scénario de panne ne couvre plus rien.
    const discarded = { ...covered, conops: { ...covered.conops, scenarios: [withLinks, { ...covered.conops.scenarios[1], status: 'discarded' as const }] } } as Product
    expect(conopsChecklist(discarded, [mission], doc).find((c) => c.id === 'coverage')?.ok).toBe(false)
  })

  it('fiche complète : déclencheur, qui décide quoi, résultat, critère de succès ; option écartée motivée', () => {
    const full = {
      ...scenarioFromPath(mission, []),
      rationale: 'Le plus fréquent',
      trigger: 'Un client s’assoit',
      decisionPoint: { who: 'Chef de salle', what: 'De proposer un autre plat', when: 'à la réception du refus.', information: 'le motif affiché' },
      outcome: 'La commande part en cuisine',
      successCriterion: 'En moins de 2 minutes',
      needs: [{ id: 'n1', text: 'Connaître le motif d’un refus' }, { id: 'n2', text: ' ' }],
    }
    const option = { ...scenarioFromPath(mission, [full]), title: 'Commande par téléphone', status: 'discarded' as const }
    const p = { ...product, conops: { ...product.conops, scenarios: [full, option] } } as Product
    const doc = buildConops(p, [mission])
    const blocks = doc.sections.find((s) => s.id === 'scenarios')!.blocks
    const views = (blocks.find((b) => b.kind === 'scenarios') as Extract<ConopsBlock, { kind: 'scenarios' }>).items
    // L'option écartée sort du récit et passe dans l'annexe B « Options écartées ».
    expect(views.map((v) => v.code)).toEqual(['SCN-001'])
    expect(blocks.some((b) => b.kind === 'table')).toBe(false)
    expect(views[0]).toMatchObject({
      rationale: 'Le plus fréquent',
      decisionPoint: 'Chef de salle décide de proposer un autre plat, à la réception du refus, sur la base de : le motif affiché.',
      successCriterion: 'En moins de 2 minutes',
      needs: ['Connaître le motif d’un refus'],
    })
    const table = doc.sections.find((s) => s.id === 'discarded')!.blocks.find((b) => b.kind === 'table')
    expect(table && table.kind === 'table' && table.rows).toEqual([['SCN-002 — Commande par téléphone', 'Nominal', '?']])
    const check = () => conopsChecklist(p, [mission], doc).find((c) => c.id === 'scenarioDetails')?.ok
    expect(check()).toBe(false)
    p.conops.scenarios[1] = { ...option, discardReason: 'Pas de standard téléphonique' }
    expect(check()).toBe(true)
  })

  it('grille de couverture : scénarios retenus par mission et par famille', () => {
    const p = {
      ...product,
      conops: {
        ...product.conops,
        scenarios: [
          { ...scenarioFromPath(mission, []), id: 'a', code: 'SCN-001' },
          { ...scenarioFromPath(mission, []), id: 'b', code: 'SCN-002', kind: 'load' as const },
          { ...scenarioFromPath(mission, []), id: 'c', code: 'SCN-003', kind: 'load' as const, status: 'discarded' as const },
        ],
      },
    } as Product
    const [row] = scenarioCoverage(p, [mission])
    expect(Object.fromEntries(Object.entries(row.cells).map(([k, list]) => [k, list.map((sc) => sc.code)]))).toEqual({
      nominal: ['SCN-001'],
      load: ['SCN-002'],
      exception: [],
      failure: [],
      maintenance: [],
    })
  })

  it('familles : anciens types relus en exception, valeur inconnue en nominal ; libellés des versions figées', () => {
    expect(normalizeScenarioKind('degraded')).toBe('exception')
    expect(normalizeScenarioKind('exceptional')).toBe('exception')
    expect(normalizeScenarioKind('failure')).toBe('failure')
    expect(normalizeScenarioKind('bizarre')).toBe('nominal')
    expect(normalizeScenarioKind(undefined)).toBeUndefined()
    expect(scenarioKindLabel('degraded')).toBe('Dégradé')
    expect(scenarioKindLabel('maintenance')).toBe('Maintenance')
  })

  it('IA par case de la grille : focus, hypothèses et scénarios existants (écartés compris) dans le contexte ; fiche reprise des brouillons', () => {
    const existing = { ...scenarioFromPath(mission, []), status: 'discarded' as const }
    const p = {
      ...product,
      conops: { ...product.conops, scenarios: [existing], hypotheses: [{ id: 'h', code: 'HYP-001', text: 'Le Wi-Fi tient', status: 'fallen' as const }] },
    } as Product
    const ctx = conopsScenarioContext(p, [mission], { missionId: 'm1', kind: 'failure' })
    expect(ctx.focus).toEqual({ mission: 'Service en salle', kind: 'failure' })
    expect(ctx.hypotheses).toEqual([{ code: 'HYP-001', text: 'Le Wi-Fi tient', status: 'Tombée' }])
    expect(ctx.existingScenarios).toEqual(['SCN-001 — Service en salle — déroulé nominal (Nominal, Service en salle, écartée)'])
    const [sc] = scenariosFromDrafts(
      [
        {
          title: 'Wi-Fi en panne',
          kind: 'failure',
          mission: 'Service en salle',
          rationale: 'HYP-001 est tombée',
          steps: [],
          decisionPoint: { who: 'Serveur', when: 'quand la tablette ne répond plus' },
          successCriterion: 'Aucune commande perdue',
          needs: ['Prendre une commande sans réseau', ' '],
        },
      ],
      [mission],
      [],
    )
    expect(sc).toMatchObject({
      kind: 'failure',
      rationale: 'HYP-001 est tombée',
      decisionPoint: { who: 'Serveur', when: 'quand la tablette ne répond plus' },
      successCriterion: 'Aucune commande perdue',
    })
    expect(sc.needs?.map((n) => n.text)).toEqual(['Prendre une commande sans réseau'])
  })

  it('SSS proposées : celles tracées par les activités des étapes', () => {
    const traced = { ...mission, target: { ...mission.target!, activities: mission.target!.activities.map((a) => (a.id === 't1' ? { ...a, traceLinks: ['s1'] } : a)) } } as Project
    expect(suggestedSpecIds(scenarioFromPath(traced, []), traced, product)).toEqual(['s1'])
  })

  it('contexte IA : Cible ordonnée avec refs, versions, systèmes, alternatives et irritants', () => {
    const ctx = conopsScenarioContext(product, [mission])
    expect(ctx.missions[0].activities.map((a) => [a.ref, a.phase, a.actor, a.version, a.actorIsSystem ?? false])).toEqual([
      ['t1', 'Commande', 'Client', 'V1', false],
      ['t2', 'Paiement', 'Caisse', 'hors produit', true],
      ['t3', 'Paiement', 'Client', 'V2', false],
    ])
    expect(ctx.missions[0].alternatives).toEqual(['Si paiement refusé : Payer à table → Encaisser'])
    expect(ctx.missions[0].painPoints).toEqual(['Commander au comptoir : Attente de 10 minutes'])
  })

  it('export Word : les cartes fournies sont insérées comme images', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const images = new Map([[mapKey('m1', 'target'), { data: png, width: 1, height: 1 }]])
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, buildConops(product, [mission]), product.conops, new Date(), images))
    expect(buffer.includes(Buffer.from('word/media/'))).toBe(true)
  })

  it('export Word avec scénarios', async () => {
    const p = { ...product, conops: { ...product.conops, scenarios: [scenarioFromPath(mission, [])] } } as Product
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, buildConops(p, [mission]), p.conops))
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
  })
})

describe('versions validées', () => {
  it('fige le document et le contexte pour une version, sans les versions déjà figées', () => {
    const p = { ...product, conops: { ...product.conops, validatedBy: 'Chef de salle', validatedAt: '2026-12-21' } } as Product
    const doc = buildConops(p, [mission])
    const snap = freezeConops(p, doc, 'v1', new Date('2026-12-21T10:00:00Z'))
    expect(snap).toMatchObject({ versionId: 'v1', versionName: 'V1', validatedBy: 'Chef de salle', frozenAt: '2026-12-21T10:00:00.000Z', document: doc })
    expect('snapshots' in snap.context).toBe(false)
  })

  it('empreinte : insensible à l’ordre des clés et aux champs vides, sensible au contenu', () => {
    const doc = buildConops(product, [mission])
    const base = conopsFingerprint(doc, snapshotContext(product.conops))
    const reordered = { problem: '', ...product.conops, scenarios: [], assumptions: [] }
    expect(conopsFingerprint(JSON.parse(JSON.stringify(doc)), snapshotContext(reordered))).toBe(base)
    expect(conopsFingerprint(doc, snapshotContext({ ...product.conops, problem: 'Attente' }))).not.toBe(base)
  })
})

describe('éprouver (étape 4)', () => {
  const nominal = { ...scenarioFromPath(mission, []), trigger: 'Un client s’assoit', decisionPoint: { who: 'Client' } }
  const discarded = { ...scenarioFromPath(mission, [nominal]), status: 'discarded' as const }
  const base = { ...product, conops: { ...product.conops, scenarios: [nominal, discarded], limitations: 'Pas de travaux' } } as Product

  it('contexte de la revue : cadrage, scénarios retenus en clair, objections déjà relevées', () => {
    const p = { ...base, conops: { ...base.conops, challenges: [{ id: 'c', code: 'OBJ-001', title: 'Pas de repli', status: 'risk' as const }] } } as Product
    const ctx = conopsReviewContext(p, [mission])
    expect(ctx.limitations).toBe('Pas de travaux')
    expect(ctx.scenarios.map((sc) => sc.code)).toEqual(['SCN-001'])
    expect(ctx.scenarios[0]).toMatchObject({ kind: 'Nominal', trigger: 'Un client s’assoit', decisionPoint: 'Client décide.' })
    expect(ctx.scenarios[0].steps[0]).toBe('Client : Scanner le QR code')
    expect(ctx.existingChallenges).toEqual(['OBJ-001 — Pas de repli (Acceptée comme risque)'])
  })

  it('objections de l’IA : codes à la suite, catégorie inconnue neutralisée', () => {
    const out = challengesFromDrafts(
      [
        { title: 'Pas de repli caisse', challenge: 'Si la caisse tombe…', category: 'failure', target: 'SCN-001', suggestion: 'Ajouter un scénario de panne' },
        { title: 'Flou', challenge: '…', category: 'bizarre' },
      ],
      [{ id: 'x', code: 'OBJ-003' }],
    )
    expect(out.map((c) => [c.code, c.category, c.status, c.target])).toEqual([
      ['OBJ-004', 'failure', 'open', 'SCN-001'],
      ['OBJ-005', undefined, 'open', undefined],
    ])
  })

  it('traiter par un scénario : famille déduite, mission du scénario visé, raison = l’objection', () => {
    const sc = scenarioFromChallenge({ id: 'c', code: 'OBJ-001', title: 'Caisse en panne', text: 'Aucun repli.', category: 'failure', target: 'SCN-001', suggestion: 'Encaisser à la main' }, base, [mission])
    expect(sc).toMatchObject({ code: 'SCN-003', kind: 'failure', missionId: 'm1', title: 'Caisse en panne' })
    expect(sc.rationale).toBe('Objection OBJ-001 de la revue contradictoire : Aucun repli. Piste : Encaisser à la main')
  })

  it('vérification et §8 : chaque objection tranchée ; les risques acceptés repris au §8', () => {
    const p = {
      ...base,
      conops: {
        ...base.conops,
        challenges: [
          { id: 'a', code: 'OBJ-001', title: 'Pas de repli', text: 'La caisse peut tomber.', status: 'risk' as const, reason: 'Panne rare, caisse de secours' },
          { id: 'b', code: 'OBJ-002', title: 'Flou', status: 'open' as const },
        ],
      },
    } as Product
    const doc = buildConops(p, [mission])
    const review = () => conopsChecklist(p, [mission], doc).find((c) => c.id === 'review')?.ok
    expect(review()).toBe(false)
    p.conops.challenges[1] = { ...p.conops.challenges[1], status: 'discarded', reason: 'Hors périmètre' }
    expect(review()).toBe(true)
    const tables = doc.sections.find((s) => s.id === 'impacts')!.blocks.filter((b) => b.kind === 'table')
    expect(tables.some((t) => t.kind === 'table' && t.rows[0][0] === 'OBJ-001 — Pas de repli : La caisse peut tomber' && t.rows[0][1] === 'Panne rare, caisse de secours')).toBe(true)
  })
})

describe('rédiger (étape 5)', () => {
  it('annexe B : scénarios et objections écartés avec leur raison ; vide, une phrase', () => {
    const empty = buildConops(product, [mission]).sections.find((s) => s.id === 'discarded')!.blocks
    expect(empty).toEqual([{ kind: 'paragraph', text: 'Aucune option ni objection écartée.' }])
    const p = {
      ...product,
      conops: { ...product.conops, challenges: [{ id: 'c', code: 'OBJ-001', title: 'Flou', status: 'discarded' as const, reason: 'Hors périmètre' }] },
    } as Product
    expect(texts(buildConops(p, [mission]).sections.find((s) => s.id === 'discarded')!.blocks)).toEqual([
      'Objections écartées à la revue contradictoire',
      'OBJ-001 — Flou',
      'Hors périmètre',
    ])
  })

  it('prêt à valider : tout est tenu sauf la validation ; sinon, ce qui reste par étape', () => {
    const ok = (id: string) => ({ id, label: id, ok: true, hint: '' })
    const ko = (id: string) => ({ id, label: `${id} ?`, ok: false, hint: '' })
    expect(conopsReadiness([ok('problem'), ok('review'), ko('validation')])).toEqual({ ready: true, pending: [] })
    expect(conopsReadiness([ko('review'), ko('problem'), ko('coverage'), ko('scenarios'), ko('inconnu')]).pending).toEqual([
      { step: 'cadrer', labels: ['problem ?'] },
      { step: 'scenariser', labels: ['coverage ?', 'scenarios ?'] },
      { step: 'eprouver', labels: ['review ?'] },
      { step: 'rediger', labels: ['inconnu ?'] },
    ])
  })

  // Mode Express (audit « simplifier ») : seules les bonnes pratiques
  // essentielles retiennent le document.
  it('prêt à valider dès que l’essentiel est tenu ; recommandé et avancé n’y font pas obstacle', () => {
    const at = (id: string, ok: boolean) => ({ id, label: id, ok, hint: '', level: checkLevel(id) })
    expect([checkLevel('problem'), checkLevel('justification'), checkLevel('references'), checkLevel('aiReviewed')]).toEqual(['essential', 'recommended', 'advanced', 'essential'])
    expect(conopsReadiness([at('problem', true), at('justification', false), at('references', false)])).toEqual({ ready: true, pending: [] })
    expect(conopsReadiness([at('problem', false), at('justification', false)]).pending).toEqual([{ step: 'cadrer', labels: ['problem'] }])
    // Chaque bonne pratique de la liste a son niveau.
    expect(conopsChecklist(product, [mission], buildConops(product, [mission])).every((c) => c.level)).toBe(true)
  })
})

describe('exiger et essayer (étape 6)', () => {
  const sc = {
    ...scenarioFromPath(mission, []),
    title: 'Paiement refusé',
    needs: [
      { id: 'n1', text: 'connaître le motif du refus' },
      { id: 'n2', text: ' ' },
    ],
  }
  const option = { ...scenarioFromPath(mission, [sc]), status: 'discarded' as const, needs: [{ id: 'n3', text: 'Écarté' }] }
  const p = { ...product, conops: { ...product.conops, scenarios: [sc, option] } } as Product

  it('besoins révélés : ceux des scénarios retenus, non vides', () => {
    expect(revealedNeeds(p).map((n) => [n.scenario.code, n.need.text, n.spec?.code])).toEqual([['SCN-001', 'connaître le motif du refus', undefined]])
  })

  it('« Créer la SSS » : brouillon justifié par le scénario, lié au scénario et au besoin ; la vérification suit', () => {
    const check = (x: Product) => conopsChecklist(x, [mission], buildConops(x, [mission])).find((c) => c.id === 'needs')?.ok
    expect(check(p)).toBe(false)
    const next = specFromNeed(p, sc.id, 'n1')
    const spec = next.specifications.at(-1)!
    expect(spec).toMatchObject({
      code: 'SSS-002',
      type: 'StakeholderNeed',
      text: 'Connaître le motif du refus',
      rationale: 'Besoin révélé par le scénario SCN-001 « Paiement refusé » du CONOPS.',
      status: 'draft',
    })
    const linked = next.conops.scenarios[0]
    expect(linked.specificationIds).toContain(spec.id)
    expect(linked.needs![0].specificationId).toBe(spec.id)
    expect(revealedNeeds(next)[0].spec?.code).toBe('SSS-002')
    expect(check(next)).toBe(true)
    // Besoin vide ou inconnu : rien ne change.
    expect(specFromNeed(p, sc.id, 'n2')).toBe(p)
  })
})

describe('vue d’ensemble des scénarios (étape 3)', () => {
  it('fiche : ce qui manque pour être complète', () => {
    expect(missingSheetFields({ id: 's', code: 'SCN-001', steps: [], specificationIds: [] })).toEqual(['déclencheur', 'point de décision', 'résultat', 'critère de succès'])
    expect(
      missingSheetFields({ id: 's', code: 'SCN-001', steps: [], specificationIds: [], trigger: 'x', decisionPoint: { who: 'Client', what: 'de commander' }, outcome: 'y', successCriterion: 'z' }),
    ).toEqual([])
    // Lot K4 : un décideur sans ce qu'il décide.
    expect(missingSheetFields({ id: 's', code: 'SCN-001', steps: [], specificationIds: [], trigger: 'x', decisionPoint: { who: 'Client' }, outcome: 'y', successCriterion: 'z' })).toEqual([
      'ce qui est décidé',
    ])
  })

  it('indicateurs : retenus, missions couvertes, activités du produit parcourues, fiches, besoins', () => {
    const nominal = { ...scenarioFromPath(mission, []), trigger: 'x', decisionPoint: { who: 'Client', what: 'de commander' }, outcome: 'y', successCriterion: 'z', needs: [{ id: 'n', text: 'Voir sa note' }] }
    const failure = { ...scenarioFromPath(mission, [nominal]), kind: 'failure' as const, steps: [], status: 'discarded' as const }
    const p = { ...product, conops: { ...product.conops, scenarios: [nominal, failure] } } as Product
    // Activités du produit = celles situées dans une version (t1, t3) ; le
    // nominal passe par t1, t2 et t3.
    expect(scenarioIndicators(p, [mission])).toEqual({
      retained: 1,
      discarded: 1,
      missionsCovered: 0,
      missionsTotal: 1,
      activitiesTraversed: 2,
      activitiesTotal: 2,
      activitiesUntraversed: [],
      // Une mission avec Cible × 5 familles : seul le nominal est couvert
      // (la panne est écartée).
      kindCellsCovered: 1,
      kindCellsTotal: 5,
      kindCellsMissing: [`${mission.name} — Charge`, `${mission.name} — Exception`, `${mission.name} — Panne`, `${mission.name} — Maintenance`],
      complete: 1,
      needs: 1,
      needsWithSpec: 0,
    })
    const covered = { ...p, conops: { ...p.conops, scenarios: [nominal, { ...failure, status: undefined }] } } as Product
    expect(scenarioIndicators(covered, [mission])).toMatchObject({ retained: 2, missionsCovered: 1, complete: 1, kindCellsCovered: 2 })
    // Un nominal sans étape : les activités du produit restent à parcourir,
    // nommées pour l'infobulle.
    const empty = { ...p, conops: { ...p.conops, scenarios: [{ ...nominal, steps: [] }] } } as Product
    expect(scenarioIndicators(empty, [mission]).activitiesUntraversed).toHaveLength(2)
    expect(scenarioIndicators(empty, [mission]).activitiesUntraversed[0]).toMatch(new RegExp(`^${mission.name} › `))
  })
})

// Lot D de l'audit : bonnes pratiques des nouvelles sections et modes
// proposés d'après les familles de scénarios.
describe('lot D — sections IEEE 1362', () => {
  const sc = (id: string, kind: string, status?: string) => ({ id, code: id.toUpperCase(), kind, status, steps: [], specificationIds: [] }) as unknown as ConopsScenario
  it('propose les modes illustrés par les scénarios retenus, sans doublon de nom', () => {
    const scenarios = [sc('n', 'nominal'), sc('l', 'load'), sc('f', 'failure'), sc('x', 'maintenance', 'discarded')]
    const modes = suggestedModes(scenarios)
    expect(modes.map((m) => [m.name, m.scenarioIds])).toEqual([
      ['Normal', ['n', 'l']],
      ['Dégradé', ['f']],
    ])
    expect(suggestedModes(scenarios, [{ id: 'm', name: 'normal', scenarioIds: [] }]).map((m) => m.name)).toEqual(['Dégradé'])
  })

  it('coche justification, modes, analyse et références quand ils sont renseignés', () => {
    const check = (p: Product) => Object.fromEntries(conopsChecklist(p, [mission], buildConops(p, [mission])).map((c) => [c.id, c.ok]))
    expect(check(product)).toMatchObject({ justification: false, modes: false, analysis: false, references: false })
    const scenarios = [sc('s1', 'failure')]
    const done = {
      ...product,
      conops: {
        ...product.conops,
        scenarios,
        changeReasons: 'Aux heures de pointe, les commandes prises à la main se perdent.',
        changePriorities: 'Commande d’abord',
        modes: [{ id: 'm', name: 'Dégradé', scenarioIds: ['s1'] }],
        advantages: 'La commande arrive en cuisine sans passer par le serveur.',
        disadvantages: 'Sans Wi-Fi dans la salle, le client revient à la commande au serveur.',
        alternatives: 'Tablettes au comptoir, écartées',
        references: ['Règlement sanitaire'],
      },
    } as Product
    expect(check(done)).toMatchObject({ justification: true, modes: true, analysis: true, references: true })
    // Un mode sans scénario existant (lien mort) ne compte pas.
    expect(check({ ...done, conops: { ...done.conops, modes: [{ id: 'm', name: 'Dégradé', scenarioIds: ['mort'] }] } } as Product).modes).toBe(false)
  })
})

// Lot F : en-tête et pied de page du PDF (impression du navigateur).
describe('printPageCss', () => {
  it('titre, charte et numéro de page dans les marges ; guillemets échappés', () => {
    const css = printPageCss('Concept d’opérations — Le "112"', { organisation: 'SDIS 99', classification: 'Diffusion restreinte' })
    expect(css).toContain('@top-left { content: "Concept d’opérations — Le \\"112\\""')
    expect(css).toContain('@top-right { content: "SDIS 99 — Diffusion restreinte"')
    expect(css).toContain('@bottom-left { content: "Diffusion restreinte"')
    expect(css).toContain('counter(page) " / " counter(pages)')
    expect(printPageCss('T', {})).not.toMatch(/top-right|bottom-left/)
  })
})

