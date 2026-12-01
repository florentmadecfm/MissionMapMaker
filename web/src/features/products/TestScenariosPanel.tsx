import { useState } from 'react'
import type { GherkinUserStory, Specification, TestScenario, TestStep } from '../../api/types'
import { LinesTextarea } from '../../components/LinesTextarea'
import { ListFilterInput } from '../../components/ListFilterInput'
import { Spinner } from '../../components/Spinner'
import { nextCode } from './codes'
import { describePipelineResult, generateTestsFor, type ProductCollections } from './specPipeline'
import { TraceChip } from './TraceChip'
import type { SpecVVItemKind } from './traceability'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

// Voir la même constante dans ProjectEditor.tsx.
const FILTER_THRESHOLD = 8

function filterByQuery<T>(items: T[], query: string, fields: (item: T) => string[]): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter((item) => fields(item).some((f) => f.toLowerCase().includes(q)))
}

// Voir la même fonction dans ProjectEditor.tsx.
function suggestionsFor<T>(items: T[], fields: (item: T) => string[]): string[] {
  const values = new Set<string>()
  for (const item of items) {
    for (const f of fields(item)) {
      const trimmed = f.trim()
      if (trimmed) values.add(trimmed)
    }
  }
  return [...values].sort((a, b) => a.localeCompare(b))
}

interface Props {
  specifications: Specification[]
  // User Stories Gherkin du produit : un test peut cibler l'une d'elles
  // (TestScenario.userStoryId) plutôt que la SSS entière.
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  onTestScenariosChange: (next: TestScenario[]) => void
  // Résultat d'une génération, à fusionner dans la version la plus récente
  // du produit (voir UserStoriesPanel.tsx, même contrat).
  onGenerated: (baseline: ProductCollections, computed: ProductCollections) => void
  // Ouvre la SSS / la User Story vérifiée dans son sous-onglet (liens
  // croisés, ProductSpecVVPanel.navigate).
  onNavigate: (tab: SpecVVItemKind, id: string) => void
}

// Sous-onglet "Tests V&V" de ProductSpecVVPanel.tsx : scénarios de test de
// vérification/validation, au format V&V générique inspiré de Polarion
// (titre, préconditions, étapes numérotées action / résultat attendu),
// chacun lié à la spécification (typiquement une SSS) qu'il vérifie. Un
// scénario peut être proposé par le LLM (à la génération des SSS, voir
// ProductSpecVVPanel.handleGenerateSss, ou ici à la demande pour des SSS
// existantes) ou saisi à la main. Déplacé depuis features/specifications
// (où il opérait sur un Project de mission) : les spécifications/tests
// vivent désormais au niveau du produit, jamais d'une mission précise —
// ce composant ne modifie donc plus que `testScenarios`, jamais
// `specifications` (en lecture seule ici, pour le libellé/la sélection de
// la spécification liée).
export function TestScenariosPanel({
  specifications,
  userStories,
  testScenarios,
  onTestScenariosChange,
  onGenerated,
  onNavigate,
}: Props) {
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [generateNotConfigured, setGenerateNotConfigured] = useState(false)
  const [generateRateLimited, setGenerateRateLimited] = useState(false)
  const [generateInfo, setGenerateInfo] = useState<string | null>(null)
  const [testFilter, setTestFilter] = useState('')

  const sssSpecs = specifications.filter((s) => s.type === 'StakeholderNeed')
  // "Pour chaque SSS et chaque User Story, les tests associés" : une SSS
  // sans test de son propre niveau (hors tests de ses User Stories) et une
  // User Story sans aucun test sont deux manques distincts, comblés par le
  // même bouton.
  const specsWithoutTest = sssSpecs.filter((s) => !testScenarios.some((t) => t.specificationId === s.id && !t.userStoryId))
  const storiesWithoutTest = userStories.filter(
    (us) => sssSpecs.some((s) => s.id === us.specificationId) && !testScenarios.some((t) => t.userStoryId === us.id),
  )
  const gapCount = specsWithoutTest.length + storiesWithoutTest.length
  const storyCode = (id?: string) => (id ? userStories.find((us) => us.id === id)?.code ?? '' : '')
  const filteredScenarios = filterByQuery(testScenarios, testFilter, (t) => {
    const linkedSpec = specifications.find((s) => s.id === t.specificationId)
    return [t.code, t.title, linkedSpec?.code ?? '', linkedSpec?.text ?? '', storyCode(t.userStoryId)]
  })
  // Suggestions plus courtes que le filtre (code/titre/code de spec liée,
  // jamais le texte complet de l'exigence liée) — voir la même remarque
  // dans ProductSpecVVPanel.tsx.
  const testSuggestions = suggestionsFor(testScenarios, (t) => {
    const linkedSpec = specifications.find((s) => s.id === t.specificationId)
    return [t.code, t.title, linkedSpec?.code ?? '', storyCode(t.userStoryId)]
  })

  async function handleGenerateTests() {
    if (gapCount === 0) return
    const baseline: ProductCollections = { specifications, userStories, testScenarios }
    setGenerating(true)
    setGenerateNotConfigured(false)
    setGenerateRateLimited(false)
    setGenerateInfo(null)
    try {
      const result = await generateTestsFor({
        ...baseline,
        specIds: specsWithoutTest.map((s) => s.id),
        storyIds: new Set(storiesWithoutTest.map((us) => us.id)),
        onProgress: setProgress,
      })
      if (result.addedTestCount > 0) {
        onGenerated(baseline, { specifications, userStories, testScenarios: result.testScenarios })
      }
      if (result.stoppedBy === 'not-configured' && result.addedTestCount === 0) {
        setGenerateNotConfigured(true)
        return
      }
      if (result.stoppedBy === 'rate-limited') setGenerateRateLimited(true)
      setGenerateInfo(describePipelineResult(result))
    } finally {
      setGenerating(false)
      setProgress(null)
    }
  }

  function addScenario() {
    if (sssSpecs.length === 0) return
    const scenario: TestScenario = {
      id: newId('test'),
      code: nextCode('TC', testScenarios.map((t) => t.code)),
      title: 'Nouveau scénario de test',
      specificationId: sssSpecs[0].id,
      steps: [{ action: '', expectedResult: '' }],
      acceptanceCriteria: [],
      status: 'draft',
    }
    onTestScenariosChange([...testScenarios, scenario])
  }

  function updateScenario(id: string, patch: Partial<TestScenario>) {
    onTestScenariosChange(testScenarios.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }

  function removeScenario(id: string) {
    onTestScenariosChange(testScenarios.filter((t) => t.id !== id))
  }

  function updateStep(scenarioId: string, stepIndex: number, patch: Partial<TestStep>) {
    const scenario = testScenarios.find((t) => t.id === scenarioId)
    if (!scenario) return
    const steps = scenario.steps.map((s, i) => (i === stepIndex ? { ...s, ...patch } : s))
    updateScenario(scenarioId, { steps })
  }

  function addStep(scenarioId: string) {
    const scenario = testScenarios.find((t) => t.id === scenarioId)
    if (!scenario) return
    updateScenario(scenarioId, { steps: [...scenario.steps, { action: '', expectedResult: '' }] })
  }

  function removeStep(scenarioId: string, stepIndex: number) {
    const scenario = testScenarios.find((t) => t.id === scenarioId)
    if (!scenario) return
    updateScenario(scenarioId, { steps: scenario.steps.filter((_, i) => i !== stepIndex) })
  }

  return (
    <section>
      <div className="nl-actions">
        <button
          type="button"
          className={`btn-primary${generating ? ' btn-loading' : ''}`}
          onClick={handleGenerateTests}
          disabled={generating || gapCount === 0}
        >
          {generating ? (
            <>
              <Spinner /> Génération…
            </>
          ) : (
            `Générer les tests des SSS et User Stories sans test (IA)${gapCount > 0 ? ` (${gapCount})` : ''}`
          )}
        </button>
      </div>
      {progress && <p className="generate-info">{progress}</p>}
      {generateNotConfigured && (
        <div className="nl-warning">
          Génération indisponible : aucune clé API n'est configurée. Ouvrez <strong>Paramètres</strong> en bas de
          la barre latérale pour en saisir une, ou ajoutez les scénarios manuellement ci-dessous.
        </div>
      )}
      {generateRateLimited && (
        <div className="nl-warning">
          Le fournisseur LLM limite temporairement le nombre d'appels (429) — réessayez dans quelques instants, ou
          changez de fournisseur depuis <strong>Paramètres</strong> si cela persiste.
        </div>
      )}
      {!generating && !generateNotConfigured && !generateInfo && gapCount === 0 && sssSpecs.length > 0 && (
        <p className="generate-info">Toutes les SSS et User Stories ont déjà un scénario de test lié.</p>
      )}
      {sssSpecs.length === 0 && <p className="nl-hint">Aucune SSS pour l'instant : générez ou ajoutez d'abord des spécifications.</p>}
      {generateInfo && <p className="generate-info">{generateInfo}</p>}

      {testScenarios.length > FILTER_THRESHOLD && (
        <ListFilterInput
          value={testFilter}
          onChange={setTestFilter}
          placeholder="Rechercher un scénario de test…"
          suggestions={testSuggestions}
        />
      )}
      <ul className="spec-list">
        {filteredScenarios.length === 0 && testFilter.trim() && (
          <li className="empty">Aucun scénario ne correspond à « {testFilter} ».</li>
        )}
        {filteredScenarios.map((scenario) => {
          const linkedSpec = specifications.find((s) => s.id === scenario.specificationId)
          const specStories = userStories.filter((us) => us.specificationId === scenario.specificationId)
          const linkedStory = scenario.userStoryId ? userStories.find((us) => us.id === scenario.userStoryId) : undefined
          return (
            <li key={scenario.id} className="spec-card" data-trace-id={scenario.id}>
              <div className="spec-card-meta">
                <input
                  className="spec-code"
                  value={scenario.code}
                  onChange={(e) => updateScenario(scenario.id, { code: e.target.value })}
                />
                <input
                  className="test-title"
                  value={scenario.title}
                  onChange={(e) => updateScenario(scenario.id, { title: e.target.value })}
                  placeholder="Titre du scénario"
                />
                <select
                  aria-label="Spécification vérifiée"
                  value={scenario.specificationId}
                  onChange={(e) => {
                    const specificationId = e.target.value
                    // La User Story ciblée appartient à l'ancienne SSS : le
                    // lien tombe (jamais une User Story d'une autre SSS).
                    const keepStory = userStories.some(
                      (us) => us.id === scenario.userStoryId && us.specificationId === specificationId,
                    )
                    updateScenario(scenario.id, { specificationId, userStoryId: keepStory ? scenario.userStoryId : undefined })
                  }}
                >
                  {specifications.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="User Story vérifiée"
                  value={scenario.userStoryId ?? ''}
                  onChange={(e) => updateScenario(scenario.id, { userStoryId: e.target.value || undefined })}
                  disabled={specStories.length === 0 && !scenario.userStoryId}
                >
                  <option value="">— SSS entière —</option>
                  {specStories.map((us) => (
                    <option key={us.id} value={us.id}>
                      {us.code}
                    </option>
                  ))}
                </select>
                <select
                  className="status-select"
                  data-status={scenario.status}
                  value={scenario.status}
                  onChange={(e) => updateScenario(scenario.id, { status: e.target.value as TestScenario['status'] })}
                >
                  <option value="draft">brouillon</option>
                  <option value="approved">approuvé</option>
                  <option value="deprecated">obsolète</option>
                </select>
                <button type="button" className="danger" onClick={() => removeScenario(scenario.id)}>
                  supprimer
                </button>
              </div>
              {linkedSpec && (
                <p className="test-linked-spec">
                  Vérifie{' '}
                  <TraceChip
                    kind="spec"
                    code={linkedSpec.code}
                    title={linkedSpec.text}
                    actionLabel="Voir la spécification"
                    onOpen={() => onNavigate('specifications', linkedSpec.id)}
                  />{' '}
                  — {linkedSpec.text}
                </p>
              )}
              {linkedStory && (
                <p className="test-linked-spec">
                  Vérifie{' '}
                  <TraceChip
                    kind="story"
                    code={linkedStory.code}
                    title={linkedStory.title}
                    actionLabel="Voir la User Story"
                    onOpen={() => onNavigate('stories', linkedStory.id)}
                  />{' '}
                  — {linkedStory.title}
                </p>
              )}
              <textarea
                className="spec-text"
                rows={1}
                placeholder="Préconditions (facultatif)"
                value={scenario.preconditions ?? ''}
                onChange={(e) => updateScenario(scenario.id, { preconditions: e.target.value })}
              />
              <table className="test-steps">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Action</th>
                    <th>Résultat attendu</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {scenario.steps.map((step, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>
                        <input value={step.action} onChange={(e) => updateStep(scenario.id, i, { action: e.target.value })} />
                      </td>
                      <td>
                        <input
                          value={step.expectedResult}
                          onChange={(e) => updateStep(scenario.id, i, { expectedResult: e.target.value })}
                        />
                      </td>
                      <td>
                        <button type="button" className="danger" onClick={() => removeStep(scenario.id, i)}>
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" onClick={() => addStep(scenario.id)}>
                + Ajouter une étape
              </button>
              <label className="acceptance-criteria">
                <span>Critères d'acceptation</span>
                <LinesTextarea
                  className="spec-text"
                  value={scenario.acceptanceCriteria}
                  placeholder="Un critère vérifiable par ligne (condition de succès du test)"
                  onChange={(acceptanceCriteria) => updateScenario(scenario.id, { acceptanceCriteria })}
                />
              </label>
            </li>
          )
        })}
        {testScenarios.length === 0 && <li className="empty">Aucun scénario de test pour l'instant.</li>}
      </ul>
      <button type="button" onClick={addScenario} disabled={sssSpecs.length === 0}>
        + Ajouter un scénario de test
      </button>
    </section>
  )
}
