import type { DraftUserStory, GherkinScenario, GherkinUserStory, Specification } from '../../api/types'
import { nextCode } from './codes'
import { stripNarrativeKeyword, stripStepKeyword } from './gherkin'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

const sameCode = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const cleanList = (items: string[] | undefined) => (items ?? []).map((s) => s.trim()).filter(Boolean)
const cleanSteps = (steps: string[] | undefined) => (steps ?? []).map(stripStepKeyword).filter(Boolean)

export interface MergeUserStoryResult {
  userStories: GherkinUserStory[]
  addedCount: number
  // Ids des User Stories créées par CETTE fusion — l'appelant
  // (specPipeline.ts) ne demande des tests que pour elles, jamais pour les
  // User Stories déjà présentes (contenu possiblement édité à la main).
  addedIds: string[]
  unmatchedSpecifications: string[]
}

// Fusionne les User Stories Gherkin proposées par le LLM pour chaque
// spécification (identifiée par son code, ex. "SSS-001") — même patron que
// mergeTestScenarioDrafts.ts : une User Story par proposition, reliée via
// specificationId, sauf doublon (même spécification + même titre) ; les
// codes inconnus sont ignorés et remontés dans unmatchedSpecifications.
// Le contenu est nettoyé plutôt que pris tel quel : le LLM ajoute parfois
// les mots-clés Gherkin ("Étant donné …", "En tant que …") que le schéma lui
// demande pourtant d'omettre — les garder doublerait le mot-clé à
// l'affichage (formatUserStoryGherkin les réécrit lui-même). Un scénario
// sans aucune étape est écarté (inexploitable), une User Story sans
// scénario restant aussi.
export function mergeUserStoryDrafts(
  specifications: Specification[],
  userStories: GherkinUserStory[],
  drafts: DraftUserStory[],
): MergeUserStoryResult {
  const nextUserStories: GherkinUserStory[] = [...userStories]
  const unmatchedSpecifications: string[] = []
  const addedIds: string[] = []

  for (const draft of drafts) {
    const specification = specifications.find((s) => sameCode(s.code, draft.specificationCode))
    if (!specification) {
      unmatchedSpecifications.push(draft.specificationCode)
      continue
    }

    const title = draft.title.trim()
    const duplicate = nextUserStories.some((us) => us.specificationId === specification.id && sameTitle(us.title, title))
    if (duplicate) continue

    const scenarios: GherkinScenario[] = (draft.scenarios ?? [])
      .map((sc) => ({
        title: sc.title.trim(),
        edgeCase: Boolean(sc.edgeCase),
        given: cleanSteps(sc.given),
        when: cleanSteps(sc.when),
        then: cleanSteps(sc.then),
      }))
      .filter((sc) => sc.given.length + sc.when.length + sc.then.length > 0)
    if (scenarios.length === 0) continue

    const story: GherkinUserStory = {
      id: newId('us'),
      code: nextCode('US', nextUserStories.map((us) => us.code)),
      specificationId: specification.id,
      title,
      asA: stripNarrativeKeyword('asA', draft.asA),
      iWant: stripNarrativeKeyword('iWant', draft.iWant),
      soThat: stripNarrativeKeyword('soThat', draft.soThat),
      scenarios,
      acceptanceCriteria: cleanList(draft.acceptanceCriteria),
      status: 'draft',
    }
    nextUserStories.push(story)
    addedIds.push(story.id)
  }

  return { userStories: nextUserStories, addedCount: addedIds.length, addedIds, unmatchedSpecifications }
}
