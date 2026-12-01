import type { DraftTestScenario, GherkinUserStory, Specification, TestScenario } from '../../api/types'
import { nextCode } from './codes'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

const sameCode = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export interface MergeTestScenarioResult {
  testScenarios: TestScenario[]
  addedCount: number
  unmatchedSpecifications: string[]
  // Codes de User Story cités par le LLM mais introuvables : le test est
  // quand même gardé, rattaché à la spécification seule (rien n'est perdu,
  // le lien vers la User Story peut être refait à la main).
  unmatchedUserStories: string[]
}

// Fusionne les scénarios de test V&V proposés par le LLM pour chaque
// spécification (identifiée par son code, ex. "SSS-001") et, le cas
// échéant, pour une de ses User Stories (userStoryCode, ex. "US-003") : un
// TestScenario est créé par proposition (sauf doublon : même
// spécification, même User Story, même titre), relié via specificationId
// (+ userStoryId). Quand le test cite une User Story connue, c'est SA
// spécification qui fait foi (cohérence spécification ↔ User Story
// garantie, même si le LLM s'est trompé de specificationCode). Les
// propositions dont le code de spécification ne correspond à rien (et sans
// User Story connue) sont ignorées et remontées dans
// unmatchedSpecifications. Opère sur les collections du PRODUIT
// (specifications/userStories/testScenarios, voir api/types.ts) : seul
// testScenarios est modifié.
export function mergeTestScenarioDrafts(
  specifications: Specification[],
  testScenarios: TestScenario[],
  drafts: DraftTestScenario[],
  userStories: GherkinUserStory[] = [],
): MergeTestScenarioResult {
  const nextTestScenarios: TestScenario[] = [...testScenarios]
  const unmatchedSpecifications: string[] = []
  const unmatchedUserStories: string[] = []
  let addedCount = 0

  for (const draft of drafts) {
    const storyCode = draft.userStoryCode?.trim() ?? ''
    const story = storyCode ? userStories.find((us) => sameCode(us.code, storyCode)) : undefined
    if (storyCode && !story) unmatchedUserStories.push(storyCode)

    const specification = story
      ? specifications.find((s) => s.id === story.specificationId)
      : specifications.find((s) => sameCode(s.code, draft.specificationCode))
    if (!specification) {
      unmatchedSpecifications.push(draft.specificationCode)
      continue
    }

    const userStoryId = story?.id
    const duplicate = nextTestScenarios.some(
      (t) =>
        t.specificationId === specification.id && (t.userStoryId ?? '') === (userStoryId ?? '') && sameTitle(t.title, draft.title),
    )
    if (duplicate) continue

    const scenario: TestScenario = {
      id: newId('test'),
      code: nextCode('TC', nextTestScenarios.map((t) => t.code)),
      title: draft.title.trim(),
      specificationId: specification.id,
      ...(userStoryId ? { userStoryId } : {}),
      preconditions: draft.preconditions,
      steps: (draft.steps ?? []).map((s) => ({ action: s.action, expectedResult: s.expectedResult })),
      acceptanceCriteria: (draft.acceptanceCriteria ?? []).map((c) => c.trim()).filter(Boolean),
      status: 'draft',
    }
    nextTestScenarios.push(scenario)
    addedCount++
  }

  return { testScenarios: nextTestScenarios, addedCount, unmatchedSpecifications, unmatchedUserStories }
}
