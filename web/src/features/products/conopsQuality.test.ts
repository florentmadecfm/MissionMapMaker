import { describe, expect, it } from 'vitest'
import * as docx from 'docx'
import type { Product, Project } from '../../api/types'
import { normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { acronymsToDefine, buildConops, effectiveModes } from './conopsDocument'
import { condensedBlocks, conopsPlainText } from './conopsText'
import { buildConopsDocx } from './exportConops'
import { withoutLabel } from './conopsShared'
import { applyDrafts, draftableFields, fieldsToRepair } from './conopsDraft'
import { conopsChecklist } from './conopsChecklist'
import { actingActors, citesConops, conopsVocabulary, deciderGroups, genericFields, misplacedDecisions, namesActor } from './conopsSubstance'
import { reviewQueue } from './aiQueue'
import { coverageGaps } from './conopsScenarios'
import { treatByScenario } from './conopsChallenges'
import { applyScenarioDetails, rolesFromDrafts } from './conopsEssentials'
import { unzipText } from './testDocx'
import { unwritten } from './testExample'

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
    // Un seul partage saisi dans tout le document : la première étape.
    const stated = {
      ...example,
      conops: {
        ...example.conops,
        scenarios: example.conops.scenarios.map((sc, n) => ({ ...sc, steps: sc.steps.map((st, i) => ({ ...st, decision: n === 0 && i === 0 ? ('shared' as const) : undefined })) })),
      },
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
    expect(conops.risks).toMatchObject([{ code: 'RSQ-001', text: 'Refus des opérateurs' }])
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

describe('I1 — la substance plutôt que le remplissage', () => {
  const vocabulary = conopsVocabulary(example, [mission])

  it('un texte ancré cite un acteur (au pluriel près, sans accents), une mission, une activité ou un chiffre — pas le nom du produit', () => {
    expect(citesConops('Les opérateurs de prise d’appel perdent du temps.', vocabulary)).toBe(true)
    expect(citesConops('Le délai passe sous 90 secondes.', vocabulary)).toBe(true)
    expect(citesConops('Améliorer l’efficacité opérationnelle et la satisfaction des utilisateurs.', vocabulary)).toBe(false)
    expect(citesConops(`Le produit ${example.name} améliore la qualité de service.`, vocabulary, [example.name])).toBe(false)
  })

  it('contrôle recommandé : les champs génériques sont cités, « Réparer (IA) » les fait réécrire en citant le document', () => {
    const hollow = { ...example, conops: { ...example.conops, advantages: 'Proposé d’après le document.', training: 'Formation des opérateurs de prise d’appel.' } }
    const doc = buildConops(hollow, [mission], { document: true })
    expect(genericFields(hollow, [mission], doc)).toEqual([{ key: 'advantages', label: 'Avantages' }])
    const check = conopsChecklist(hollow, [mission], doc).find((c) => c.id === 'substance')!
    expect([check.ok, check.level, check.hint]).toEqual([false, 'recommended', 'Génériques : Avantages — à réécrire avec les acteurs, les activités ou les chiffres du CONOPS.'])
    const repair = fieldsToRepair('substance', doc, hollow.conops, ['advantages'])
    expect(repair.map((f) => f.key)).toEqual(['advantages'])
    expect(repair[0].hint).toMatch(/ne cite rien du document : réécris-le/)
    expect(conopsChecklist(example, [mission], buildConops(example, [mission], { document: true })).find((c) => c.id === 'substance')!.ok).toBe(true)
  })

  it('le décideur d’un scénario agit dans sa mission : contrôle essentiel, article et pluriel tolérés', () => {
    expect(namesActor('le chef de salle', 'Chef de salle')).toBe(true)
    expect(namesActor('Les opérateurs de prise d’appel', 'Opérateur de prise d’appel')).toBe(true)
    expect(namesActor('Serveur', 'Chef de salle')).toBe(false)
    const [first, ...rest] = example.conops.scenarios
    const wrong = { ...example, conops: { ...example.conops, scenarios: [{ ...first, decisionPoint: { ...first.decisionPoint, who: 'Serveur' } }, ...rest] } }
    const found = misplacedDecisions(wrong, [mission])
    expect(found.map((d) => [d.scenario.code, d.who])).toEqual([[first.code, 'Serveur']])
    expect(found[0].actors).toContain('Chef de salle')
    const check = conopsChecklist(wrong, [mission], buildConops(wrong, [mission], { document: true })).find((c) => c.id === 'decisionMakers')!
    expect([check.ok, check.level]).toEqual([false, 'essential'])
    expect(check.hint).toBe(`${first.code} : « Serveur » — sans activité dans la mission ; choisir un acteur qui y agit, ou lui donner son activité sur la Cible.`)
  })

  it('un acteur resté dans la Cible sans aucune activité ne décide pas (cas de la re-mesure Express)', () => {
    const idle = { ...mission, target: { ...mission.target!, activities: mission.target!.activities.filter((a) => a.actorId !== 'a-chef') } } as Project
    expect(idle.target!.actors.map((a) => a.name)).toContain('Chef de salle')
    expect(actingActors(idle.target!)).not.toContain('Chef de salle')
    const found = misplacedDecisions(example, [idle])
    expect(found.map((d) => d.who)).toEqual(expect.arrayContaining(['Chef de salle']))
    expect(found[0].actors).toEqual(expect.arrayContaining(['Opérateur de prise d’appel', 'Service de localisation']))
  })

  it('un même décideur mal placé dans plusieurs scénarios se corrige en un choix (revue UX)', () => {
    const [a, b, ...rest] = example.conops.scenarios
    const wrong = {
      ...example,
      conops: {
        ...example.conops,
        scenarios: [{ ...a, decisionPoint: { ...a.decisionPoint, who: 'Serveur' } }, { ...b, decisionPoint: { ...b.decisionPoint, who: 'serveur' } }, ...rest],
      },
    }
    const groups = deciderGroups(misplacedDecisions(wrong, [mission]))
    expect(groups.map((g) => [g.who, g.scenarios.map((sc) => sc.code)])).toEqual([['Serveur', [a.code, b.code]]])
  })

  it('la file de relecture signale un texte générique et un décideur absent', () => {
    const [first, ...rest] = example.conops.scenarios
    const pending = {
      ...example,
      conops: {
        ...example.conops,
        advantages: 'Une meilleure qualité de service.',
        scenarios: [{ ...first, decisionPoint: { ...first.decisionPoint, who: 'Serveur' } }, ...rest],
        aiPending: ['field:advantages', `scenario:${first.id}`, 'field:problem'],
      },
    }
    const queue = reviewQueue(pending, [mission])
    const warning = (key: string) => queue.find((i) => i.key === key)?.warning
    expect(warning('field:advantages')).toMatch(/^Texte générique/)
    expect(warning(`scenario:${first.id}`)).toMatch(/^« Serveur » n’a aucune activité dans « Traiter un appel » \(y agissent : /)
    expect(warning('field:problem')).toBeUndefined()
  })
})

describe('I2 — modes dégradés obligatoires', () => {
  const [nominal, load, failure] = example.conops.scenarios

  it('la couverture est essentielle, et dit ce qui manque à chaque mission', () => {
    const onlyNominal = { ...example, conops: { ...example.conops, scenarios: [nominal, load] } }
    expect(coverageGaps(onlyNominal, [mission]).map((g) => [g.mission.name, g.kind])).toEqual([['Traiter un appel', 'failure']])
    const check = conopsChecklist(onlyNominal, [mission], buildConops(onlyNominal, [mission], { document: true })).find((c) => c.id === 'coverage')!
    expect([check.ok, check.level, check.hint]).toEqual([false, 'essential', 'Manque : « Traiter un appel » — panne ou exception.'])
    // Écartée, la panne ne couvre plus rien ; le nominal manque aussi s'il est écarté.
    const discarded = { ...example, conops: { ...example.conops, scenarios: [{ ...nominal, status: 'discarded' as const }, load, { ...failure, status: 'discarded' as const }] } }
    expect(coverageGaps(discarded, [mission]).map((g) => g.kind)).toEqual(['nominal', 'failure'])
    expect(coverageGaps(example, [mission])).toEqual([])
  })

  it('une objection traitée par un scénario : le scénario est ajouté, l’objection retenue avec lui pour raison (sans jargon de l’outil)', () => {
    const open = { ...example, conops: { ...example.conops, challenges: [{ id: 'c9', code: 'OBJ-009', title: 'Réseau en panne', text: 'Sans réseau ?', category: 'failure' as const, status: 'open' as const }] } }
    const { product: next, scenario } = treatByScenario(open, 'c9', [mission])
    expect(scenario).toMatchObject({ kind: 'failure', title: 'Réseau en panne', missionId: mission.id })
    expect(next.conops.scenarios.at(-1)?.id).toBe(scenario!.id)
    expect(next.conops.challenges?.[0]).toMatchObject({ status: 'retained', reason: `Traitée par le scénario ${scenario!.code}.` })
    expect(treatByScenario(open, 'inconnue', [mission])).toEqual({ product: open })
  })
})

describe('I3 — un vrai concept proposé', () => {
  it('le §5 s’ouvre sur la vue d’ensemble ; contrôle recommandé, réparable par l’IA, et ancré', () => {
    const draft = unwritten(example)
    const doc = buildConops(draft, [mission], { document: true })
    const concept = doc.sections.find((s) => s.id === 'concept')!
    expect(concept.blocks[0]).toMatchObject({ kind: 'field', field: 'conceptOverview', label: 'Vue d’ensemble' })
    const check = (p: typeof example) => conopsChecklist(p, [mission], buildConops(p, [mission], { document: true })).find((c) => c.id === 'concept')!
    expect([check(draft).ok, check(draft).level]).toEqual([false, 'recommended'])
    expect(check(example).ok).toBe(true)
    expect(fieldsToRepair('concept', doc, draft.conops).map((f) => f.key)).toEqual(['conceptOverview'])
    const described = { ...example, conops: { ...example.conops, conceptOverview: 'Un seul plateau : l’opérateur de prise d’appel qualifie, le chef de salle engage les moyens.' } }
    expect(check(described).ok).toBe(true)
    const hollow = { ...example, conops: { ...example.conops, conceptOverview: 'Un concept moderne, simple et efficace pour tous les usagers.' } }
    expect(genericFields(hollow, [mission], buildConops(hollow, [mission], { document: true })).map((f) => f.key)).toEqual(['conceptOverview'])
  })

  it('modes : ceux saisis, sinon déduits des familles des scénarios retenus — le contrôle les voit', () => {
    expect(effectiveModes(example)).toMatchObject({ derived: true, modes: [{ name: 'Normal' }, { name: 'Dégradé' }, { name: 'Maintenance' }] })
    const saved = { ...example, conops: { ...example.conops, modes: [{ id: 'md', name: 'Secours', scenarioIds: [example.conops.scenarios[2].id] }] } }
    expect(effectiveModes(saved)).toMatchObject({ derived: false, modes: [{ name: 'Secours' }] })
    expect(conopsChecklist(example, [mission], buildConops(example, [mission], { document: true })).find((c) => c.id === 'modes')!.ok).toBe(true)
    expect(effectiveModes({ ...example, conops: { ...example.conops, scenarios: [] } }).modes).toEqual([])
  })

  it('le Word perd les colonnes vides et les tableaux réduits à une colonne ; l’onglet les garde', () => {
    const table = (doc: ReturnType<typeof buildConops>, id: string) => doc.sections.find((s) => s.id === id)!.blocks.find((b) => b.kind === 'mapOrTable' || b.kind === 'table')
    const word = buildConops(example, [mission], { document: true })
    const screen = buildConops(example, [mission])
    expect(table(word, 'concept')).toMatchObject({ headers: ['Phase', 'Activité', 'Acteur', 'Version'] })
    expect(table(screen, 'concept')).toMatchObject({ headers: ['Phase', 'Activité', 'Description', 'Acteur', 'Version', 'Exigences'] })
    // Traçabilité : les tests manquent partout, leur colonne part ; sans
    // aucune exigence, la phrase suffit et le tableau part aussi.
    expect(table(word, 'traceability')).toMatchObject({ headers: ['Scénario', 'Exigences'] })
    const noSpecs = buildConops({ ...example, specifications: [] }, [mission], { document: true })
    expect(noSpecs.sections.find((s) => s.id === 'traceability')!.blocks.map((b) => b.kind)).toEqual(['missing'])
    const noDefinitions = buildConops({ ...example, kpis: example.kpis.map((k) => ({ ...k, definition: undefined })) }, [mission], { document: true })
    expect(table(noDefinitions, 'moe')).toMatchObject({ headers: ['Indicateur', 'Départ', 'Cible', 'Échéance', 'Mesuré sur'] })
    // Lot K5 : sans aucune échéance, la colonne part aussi.
    const undated = buildConops({ ...example, kpis: example.kpis.map((k) => ({ ...k, definition: undefined, versionId: undefined, horizon: undefined })) }, [mission], { document: true })
    expect(table(undated, 'moe')).toMatchObject({ headers: ['Indicateur', 'Départ', 'Cible', 'Mesuré sur'] })
  })
})

describe('I5 — glossaire des sigles', () => {
  const sections = (p: typeof example) => buildConops(p, [mission], { document: true }).sections
  // L'exemple sans son glossaire (il les définit depuis le lot I6).
  const draft = unwritten(example)

  it('repère les sigles employés et non définis — ni les codes, ni les chiffres romains, ni les versions, ni ceux de la méthode', () => {
    expect(acronymsToDefine(sections(draft), draft.conops)).toEqual(['RGPD', 'AML', 'SAMU'])
    expect(acronymsToDefine(sections(example), example.conops)).toEqual([])
    const odd = { ...draft, conops: { ...draft.conops, problem: 'En phase II, SCN-001 et la V1 suivent les consignes de l’OTAN ; le KPI et la MOA sont suivis.' } }
    expect(acronymsToDefine(sections(odd), odd.conops)).toEqual(['OTAN', 'RGPD', 'AML', 'SAMU'])
  })

  it('le glossaire du produit les définit, la forme développée avant ou après les deux-points', () => {
    const defined = { ...draft, conops: { ...draft.conops, glossary: ['AML : Advanced Mobile Location, position transmise par le téléphone', 'Service d’aide médicale urgente (SAMU) : régulation médicale, joint par le 15'] } }
    expect(acronymsToDefine(sections(defined), defined.conops)).toEqual(['RGPD'])
  })

  it('contrôle recommandé ; la consigne du glossaire nomme les sigles (pour l’IA et à l’écran) ; « Réparer (IA) » seulement si le glossaire est vide', () => {
    const doc = buildConops(draft, [mission], { document: true })
    const check = conopsChecklist(draft, [mission], doc).find((c) => c.id === 'acronyms')!
    expect([check.ok, check.level, check.hint]).toEqual([false, 'recommended', 'À définir (annexe D, une ligne « Sigle : définition » chacun) : RGPD, AML, SAMU.'])
    const glossary = draftableFields(doc).find((f) => f.key === 'glossary')!
    expect(glossary.hint).toMatch(/Sigles du document à définir : RGPD, AML, SAMU\.$/)
    expect(fieldsToRepair('acronyms', doc, draft.conops).map((f) => f.key)).toEqual(['glossary'])
    // Un glossaire déjà commencé ne se fait pas réécrire : on y ajoute à la main.
    const started = { ...draft.conops, glossary: ['CTA : centre de traitement de l’alerte'] }
    expect(fieldsToRepair('acronyms', doc, started)).toEqual([])
  })
})
