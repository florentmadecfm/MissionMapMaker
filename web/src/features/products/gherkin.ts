import type { GherkinScenario, GherkinUserStory } from '../../api/types'

// Mise en forme / relecture des User Stories au format Gherkin français
// (mots-clés "Fonctionnalité", "Scénario", "Étant donné", "Quand", "Alors",
// "Et"). Pas de ligne d'en-tête "# language: fr" (demande utilisateur :
// jamais affichée) — un outil BDD qui l'exige la reçoit de sa propre
// configuration (ex. Cucumber : langue par défaut "fr"). Les données restent
// structurées (récit en 3 champs, étapes sans mot-clé, voir
// GherkinUserStory) : le texte Gherkin n'est qu'une VUE, produite pour la
// copie vers un fichier .feature, l'export Excel et le contexte envoyé au
// LLM pour générer les tests — et relue à l'import Excel.

export const EDGE_CASE_TAG = '@cas-limite'

const VOWEL_START = /^[aeiouyàâäéèêëîïôöùûüœæh]/i

// "En tant que" + "administrateur" → "En tant qu'administrateur" ; "Afin
// de" + "éviter" → "Afin d'éviter" : élision devant une voyelle (ou un h
// muet, cas le plus fréquent).
function elide(keyword: 'que' | 'de', text: string): string {
  return VOWEL_START.test(text) ? `${keyword.slice(0, -1)}'${text}` : `${keyword} ${text}`
}

// Le LLM est invité à écrire chaque étape SANS mot-clé, mais en ajoute
// parfois un quand même ("Étant donné une table…") : le retirer évite un
// "Étant donné Étant donné…" à l'affichage.
const STEP_KEYWORD =
  /^(?:(?:é|e)tant\s+donn(?:é|e)e?s?(?:\s+que\s+|\s+qu'|\s+)|soit\s+|quand\s+|lorsque\s+|lorsqu'|alors\s+|et\s+|mais\s+)/i

export function stripStepKeyword(step: string): string {
  return step.trim().replace(STEP_KEYWORD, '').trim()
}

// Même idée pour le récit ("En tant que …", "Je veux …", "Afin de …").
export function stripNarrativeKeyword(field: 'asA' | 'iWant' | 'soThat', value: string): string {
  const v = value.trim()
  switch (field) {
    case 'asA':
      return v.replace(/^en\s+tant\s+qu(?:e\s+|')/i, '').trim()
    case 'iWant':
      return v.replace(/^je\s+veux\s+/i, '').trim()
    case 'soThat':
      return v.replace(/^afin\s+d(?:e\s+|')/i, '').trim()
  }
}

// Minuscule initiale d'une étape ("Une table…" → "une table…") pour se lire
// naturellement après son mot-clé — sauf sigle ("SMS envoyé"), détecté
// par une 2e lettre elle aussi en majuscule.
function lowerFirst(text: string): string {
  if (text.length < 2) return text
  const [first, second] = text
  if (first === first.toUpperCase() && second === second.toLowerCase() && first !== first.toLowerCase()) {
    return first.toLowerCase() + text.slice(1)
  }
  return text
}

function stepLines(keyword: string, steps: string[], indent: string): string[] {
  return steps
    .map((s) => s.trim())
    .filter(Boolean)
    .map((step, i) => `${indent}${i === 0 ? keyword : 'Et'} ${lowerFirst(step)}`)
}

export function formatScenarioGherkin(scenario: GherkinScenario, indent = ''): string[] {
  const lines: string[] = []
  if (scenario.edgeCase) lines.push(`${indent}${EDGE_CASE_TAG}`)
  lines.push(`${indent}Scénario: ${scenario.title.trim() || '(sans titre)'}`)
  const stepIndent = `${indent}  `
  lines.push(...stepLines('Étant donné', scenario.given, stepIndent))
  lines.push(...stepLines('Quand', scenario.when, stepIndent))
  lines.push(...stepLines('Alors', scenario.then, stepIndent))
  return lines
}

type StoryForGherkin = Pick<GherkinUserStory, 'code' | 'title' | 'asA' | 'iWant' | 'soThat' | 'scenarios'>

// Texte complet d'une User Story, prêt à coller dans un fichier .feature.
// specificationCode (optionnel) ajoute un commentaire de traçabilité.
export function formatUserStoryGherkin(story: StoryForGherkin, specificationCode?: string): string {
  const title = [story.code, story.title.trim()].filter(Boolean).join(' — ')
  const lines = [`Fonctionnalité: ${title || '(sans titre)'}`]
  if (specificationCode) lines.push(`  # Couvre : ${specificationCode}`)
  if (story.asA.trim()) lines.push(`  En tant ${elide('que', story.asA.trim())}`)
  if (story.iWant.trim()) lines.push(`  Je veux ${lowerFirst(story.iWant.trim())}`)
  if (story.soThat.trim()) lines.push(`  Afin ${elide('de', lowerFirst(story.soThat.trim()))}`)
  for (const scenario of story.scenarios) {
    lines.push('', ...formatScenarioGherkin(scenario, '  '))
  }
  return lines.join('\n')
}

export interface ParsedUserStoryGherkin {
  title: string
  asA: string
  iWant: string
  soThat: string
  scenarios: GherkinScenario[]
}

// Fin de mot par lookahead (espace ou fin de ligne) plutôt que \b : \b ne
// connaît que les lettres ASCII, et ne voit donc aucune frontière de mot
// après le "é" final de "Étant donné" — la ligne entière était ignorée.
const GIVEN = /^(?:(?:é|e)tant\s+donn(?:é|e)e?s?(?:\s+qu(?:e|'))?|soit)(?=\s|$)/i
const WHEN = /^(?:quand(?=\s|$)|lorsque(?=\s|$)|lorsqu')/i
const THEN = /^alors(?=\s|$)/i
const AND = /^(?:et|mais)(?=\s|$)/i

// Relecture du texte produit par formatUserStoryGherkin (import Excel) —
// tolérante aux variantes courantes saisies à la main (Etant donné sans
// accent, Soit, Lorsque, Mais, tag sur la même ligne que d'autres tags…).
export function parseUserStoryGherkin(text: string): ParsedUserStoryGherkin {
  const parsed: ParsedUserStoryGherkin = { title: '', asA: '', iWant: '', soThat: '', scenarios: [] }
  let current: GherkinScenario | null = null
  let section: 'given' | 'when' | 'then' = 'given'
  let pendingEdgeCase = false

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue

    if (line.startsWith('@')) {
      if (line.split(/\s+/).includes(EDGE_CASE_TAG)) pendingEdgeCase = true
      continue
    }

    const feature = /^fonctionnalit(?:é|e)\s*:\s*(.*)$/i.exec(line)
    if (feature) {
      parsed.title = feature[1].trim()
      continue
    }

    const scenario = /^(?:sc(?:é|e)nario|exemple)\s*:\s*(.*)$/i.exec(line)
    if (scenario) {
      current = { title: scenario[1].trim(), edgeCase: pendingEdgeCase, given: [], when: [], then: [] }
      parsed.scenarios.push(current)
      pendingEdgeCase = false
      section = 'given'
      continue
    }

    if (!current) {
      if (/^en\s+tant\s+qu/i.test(line)) parsed.asA = stripNarrativeKeyword('asA', line)
      else if (/^je\s+veux\b/i.test(line)) parsed.iWant = stripNarrativeKeyword('iWant', line)
      else if (/^afin\s+d/i.test(line)) parsed.soThat = stripNarrativeKeyword('soThat', line)
      continue
    }

    if (GIVEN.test(line)) section = 'given'
    else if (WHEN.test(line)) section = 'when'
    else if (THEN.test(line)) section = 'then'
    else if (!AND.test(line)) continue
    const step = stripStepKeyword(line)
    if (step) current[section].push(step)
  }

  return parsed
}
