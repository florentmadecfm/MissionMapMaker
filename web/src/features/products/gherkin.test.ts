import { describe, expect, it } from 'vitest'
import type { GherkinUserStory } from '../../api/types'
import { nextCode } from './codes'
import { formatUserStoryGherkin, parseUserStoryGherkin, stripNarrativeKeyword, stripStepKeyword } from './gherkin'

function story(overrides: Partial<GherkinUserStory> = {}): GherkinUserStory {
  return {
    id: 'us1',
    code: 'US-001',
    specificationId: 'spec1',
    title: 'Commander depuis la table',
    asA: 'client installé en salle',
    iWant: 'commander depuis ma table',
    soThat: 'ne pas attendre le serveur',
    scenarios: [
      {
        title: 'Commande validée',
        edgeCase: false,
        given: ['Le client a scanné le QR code', 'sa table est identifiée'],
        when: ['il valide sa commande'],
        then: ['le bon arrive en cuisine'],
      },
      {
        title: 'Plat en rupture',
        edgeCase: true,
        given: ['un plat est en rupture'],
        when: ["le client tente de l'ajouter"],
        then: ['le plat est signalé indisponible', 'SMS envoyé au gérant'],
      },
    ],
    acceptanceCriteria: [],
    status: 'draft',
    ...overrides,
  }
}

describe('formatUserStoryGherkin', () => {
  it('écrit un .feature en Gherkin français (mots-clés, Et, tag de cas limite, traçabilité)', () => {
    expect(formatUserStoryGherkin(story(), 'SSS-001')).toBe(
      [
        '# language: fr',
        'Fonctionnalité: US-001 — Commander depuis la table',
        '  # Couvre : SSS-001',
        '  En tant que client installé en salle',
        '  Je veux commander depuis ma table',
        '  Afin de ne pas attendre le serveur',
        '',
        '  Scénario: Commande validée',
        '    Étant donné le client a scanné le QR code',
        '    Et sa table est identifiée',
        '    Quand il valide sa commande',
        '    Alors le bon arrive en cuisine',
        '',
        '  @cas-limite',
        '  Scénario: Plat en rupture',
        '    Étant donné un plat est en rupture',
        "    Quand le client tente de l'ajouter",
        '    Alors le plat est signalé indisponible',
        // Sigle conservé en majuscules (pas "sMS").
        '    Et SMS envoyé au gérant',
      ].join('\n'),
    )
  })

  it("élide « que »/« de » devant une voyelle ou un h muet", () => {
    const text = formatUserStoryGherkin(story({ asA: 'administrateur', soThat: 'éviter une erreur' }))
    expect(text).toContain("En tant qu'administrateur")
    expect(text).toContain("Afin d'éviter une erreur")
  })

  it('ignore les étapes vides et les champs de récit vides', () => {
    const text = formatUserStoryGherkin(
      story({ soThat: '', scenarios: [{ title: 'S', edgeCase: false, given: ['', 'un contexte'], when: [], then: ['ok'] }] }),
    )
    expect(text).not.toContain('Afin')
    expect(text).toContain('Étant donné un contexte')
    expect(text).not.toContain('Quand')
  })
})

describe('parseUserStoryGherkin', () => {
  it('relit exactement ce que formatUserStoryGherkin écrit (aller-retour)', () => {
    const original = story()
    const parsed = parseUserStoryGherkin(formatUserStoryGherkin(original, 'SSS-001'))
    expect(parsed.asA).toBe(original.asA)
    expect(parsed.iWant).toBe(original.iWant)
    expect(parsed.soThat).toBe(original.soThat)
    expect(parsed.scenarios.map((s) => s.title)).toEqual(['Commande validée', 'Plat en rupture'])
    expect(parsed.scenarios.map((s) => s.edgeCase)).toEqual([false, true])
    // Minuscule initiale ajoutée à l'écriture ("Le client" → "le client") :
    // seule différence attendue, purement typographique.
    expect(parsed.scenarios[0].given).toEqual(['le client a scanné le QR code', 'sa table est identifiée'])
    expect(parsed.scenarios[1].then).toEqual(['le plat est signalé indisponible', 'SMS envoyé au gérant'])
  })

  it('tolère les variantes saisies à la main (sans accent, Soit, Lorsque, Mais, élision)', () => {
    const parsed = parseUserStoryGherkin(
      [
        'Fonctionnalite: Réserver',
        "En tant qu'invité",
        'Je veux réserver',
        "Afin d'être servi",
        '@wip @cas-limite',
        'Scenario: complet',
        'Soit un restaurant complet',
        'Lorsque je réserve',
        'Alors la réservation est refusée',
        'Mais une liste d’attente est proposée',
      ].join('\n'),
    )
    expect(parsed.asA).toBe('invité')
    expect(parsed.soThat).toBe('être servi')
    expect(parsed.scenarios[0]).toEqual({
      title: 'complet',
      edgeCase: true,
      given: ['un restaurant complet'],
      when: ['je réserve'],
      then: ['la réservation est refusée', 'une liste d’attente est proposée'],
    })
  })
})

describe('stripStepKeyword / stripNarrativeKeyword', () => {
  it('retire un mot-clé ajouté à tort par le LLM', () => {
    expect(stripStepKeyword('Étant donné une table libre')).toBe('une table libre')
    expect(stripStepKeyword("Etant donné qu'une table est libre")).toBe('une table est libre')
    expect(stripStepKeyword('Quand le client valide')).toBe('le client valide')
    expect(stripStepKeyword('Et le ticket sort')).toBe('le ticket sort')
    // Pas un mot-clé : "Ethernet" commence par "Et" sans espace.
    expect(stripStepKeyword('Ethernet branché')).toBe('Ethernet branché')
    expect(stripNarrativeKeyword('asA', 'En tant que serveur')).toBe('serveur')
    expect(stripNarrativeKeyword('iWant', 'Je veux voir les tables')).toBe('voir les tables')
    expect(stripNarrativeKeyword('soThat', "Afin d'aller vite")).toBe('aller vite')
  })
})

describe('nextCode', () => {
  it('prend le plus grand numéro + 1, jamais le nombre d’entrées + 1', () => {
    // Après suppression de SSS-002 : compter donnerait SSS-003, déjà pris.
    expect(nextCode('SSS', ['SSS-001', 'SSS-003'])).toBe('SSS-004')
    expect(nextCode('US', [])).toBe('US-001')
    expect(nextCode('TC', ['TC-009', 'SPEC-020', 'TC-x'])).toBe('TC-010')
  })
})
