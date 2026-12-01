import { useState } from 'react'
import type { ActivityRef, GherkinScenario, GherkinUserStory, Specification, TestScenario } from '../../api/types'
import { LinesTextarea } from '../../components/LinesTextarea'
import { ListFilterInput } from '../../components/ListFilterInput'
import { Spinner } from '../../components/Spinner'
import { nextCode } from './codes'
import { formatUserStoryGherkin } from './gherkin'
import { describePipelineResult, generateStoriesAndTests, type ProductCollections } from './specPipeline'
import { TraceChip } from './TraceChip'
import type { SpecVVItemKind } from './traceability'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

// Voir la même constante dans ProjectEditor.tsx.
const FILTER_THRESHOLD = 8

const EMPTY_SCENARIO = (edgeCase: boolean): GherkinScenario => ({
  title: edgeCase ? 'Cas limite' : 'Scénario nominal',
  edgeCase,
  given: [''],
  when: [''],
  then: [''],
})

interface Props {
  specifications: Specification[]
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  // Activités Cible qui tracent chaque spécification — rôle "En tant
  // que…" proposé au LLM (voir specPipeline.ts).
  activitiesBySpec: Map<string, ActivityRef[]>
  // Libellés des activités Cible qui tracent chaque spécification
  // ("Activité — Persona (Mission)"), affichés sur la carte : d'où vient
  // la User Story dans la mission map.
  tracedByLabels: Map<string, string[]>
  // Modification manuelle (une ou plusieurs collections du produit).
  onChange: (patch: Partial<ProductCollections>) => void
  // Résultat d'une génération : à fusionner dans la version la plus
  // récente du produit (applyProductChanges, ProductSpecVVPanel.tsx) —
  // l'utilisateur a pu continuer d'éditer pendant l'appel.
  onGenerated: (baseline: ProductCollections, computed: ProductCollections) => void
  // Ouvre la SSS couverte / un test dans son sous-onglet (liens croisés,
  // ProductSpecVVPanel.navigate).
  onNavigate: (tab: SpecVVItemKind, id: string) => void
}

// Sous-onglet "User Stories" de ProductSpecVVPanel.tsx : traduction de
// chaque SSS en une ou plusieurs User Stories (récit "En tant que / Je
// veux / Afin de" + scénarios Gherkin, un nominal et des cas limites,
// critères d'acceptation). Générées automatiquement avec la Cible d'une
// mission liée (ProjectShell.tsx) ou ici à la demande, toujours éditables
// à la main. Le texte Gherkin (aperçu, copie) est dérivé des champs
// structurés (gherkin.ts), jamais stocké.
export function UserStoriesPanel({
  specifications,
  userStories,
  testScenarios,
  activitiesBySpec,
  tracedByLabels,
  onChange,
  onGenerated,
  onNavigate,
}: Props) {
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [generateInfo, setGenerateInfo] = useState<string | null>(null)
  const [generateNotConfigured, setGenerateNotConfigured] = useState(false)
  const [generateRateLimited, setGenerateRateLimited] = useState(false)
  const [filter, setFilter] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)

  const sssSpecs = specifications.filter((s) => s.type === 'StakeholderNeed')
  const specsWithoutStory = sssSpecs.filter((s) => !userStories.some((us) => us.specificationId === s.id))
  const specOf = (us: GherkinUserStory) => specifications.find((s) => s.id === us.specificationId)

  const q = filter.trim().toLowerCase()
  const filteredStories = q
    ? userStories.filter((us) =>
        [us.code, us.title, us.asA, us.iWant, us.soThat, specOf(us)?.code ?? ''].some((f) => f.toLowerCase().includes(q)),
      )
    : userStories
  const suggestions = [...new Set(userStories.flatMap((us) => [us.code, us.title, specOf(us)?.code ?? '']).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  )

  async function handleGenerate() {
    if (specsWithoutStory.length === 0) return
    const baseline: ProductCollections = { specifications, userStories, testScenarios }
    setGenerating(true)
    setGenerateInfo(null)
    setGenerateNotConfigured(false)
    setGenerateRateLimited(false)
    try {
      const result = await generateStoriesAndTests({
        ...baseline,
        specIds: specsWithoutStory.map((s) => s.id),
        activitiesBySpec,
        onProgress: setProgress,
      })
      if (result.addedStoryCount > 0 || result.addedTestCount > 0) {
        onGenerated(baseline, { specifications, userStories: result.userStories, testScenarios: result.testScenarios })
      }
      if (result.stoppedBy === 'not-configured' && result.addedStoryCount === 0) {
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

  function addStory() {
    const spec = sssSpecs[0] ?? specifications[0]
    if (!spec) return
    const story: GherkinUserStory = {
      id: newId('us'),
      code: nextCode('US', userStories.map((us) => us.code)),
      specificationId: spec.id,
      title: 'Nouvelle User Story',
      asA: '',
      iWant: '',
      soThat: '',
      scenarios: [EMPTY_SCENARIO(false)],
      acceptanceCriteria: [],
      status: 'draft',
    }
    onChange({ userStories: [...userStories, story] })
  }

  function updateStory(id: string, patch: Partial<GherkinUserStory>) {
    onChange({ userStories: userStories.map((us) => (us.id === id ? { ...us, ...patch } : us)) })
  }

  // Changer la SSS d'une User Story détache les tests qui la ciblaient :
  // ils restent rattachés à l'ancienne SSS (qu'ils vérifient toujours),
  // jamais à une User Story d'une autre SSS — même règle que
  // TestScenariosPanel.tsx quand c'est la SSS du test qui change.
  function changeStorySpecification(id: string, specificationId: string) {
    onChange({
      userStories: userStories.map((us) => (us.id === id ? { ...us, specificationId } : us)),
      testScenarios: testScenarios.map((t) => (t.userStoryId === id ? { ...t, userStoryId: undefined } : t)),
    })
  }

  // Supprimer une User Story ne supprime pas ses tests : ils restent des
  // tests de sa SSS (le lien vers la User Story est seulement retiré).
  function removeStory(id: string) {
    onChange({
      userStories: userStories.filter((us) => us.id !== id),
      testScenarios: testScenarios.map((t) => (t.userStoryId === id ? { ...t, userStoryId: undefined } : t)),
    })
  }

  function updateScenario(storyId: string, index: number, patch: Partial<GherkinScenario>) {
    const story = userStories.find((us) => us.id === storyId)
    if (!story) return
    updateStory(storyId, { scenarios: story.scenarios.map((sc, i) => (i === index ? { ...sc, ...patch } : sc)) })
  }

  function addScenario(storyId: string, edgeCase: boolean) {
    const story = userStories.find((us) => us.id === storyId)
    if (!story) return
    updateStory(storyId, { scenarios: [...story.scenarios, EMPTY_SCENARIO(edgeCase)] })
  }

  function removeScenario(storyId: string, index: number) {
    const story = userStories.find((us) => us.id === storyId)
    if (!story) return
    updateStory(storyId, { scenarios: story.scenarios.filter((_, i) => i !== index) })
  }

  async function copyGherkin(story: GherkinUserStory) {
    setCopyError(null)
    try {
      await navigator.clipboard.writeText(formatUserStoryGherkin(story, specOf(story)?.code))
      setCopiedId(story.id)
      window.setTimeout(() => setCopiedId((current) => (current === story.id ? null : current)), 1500)
    } catch {
      setCopyError("Copie impossible dans ce navigateur — sélectionnez le texte de l'aperçu Gherkin pour le copier.")
    }
  }

  return (
    <section>
      <div className="nl-actions">
        <button
          type="button"
          className={`btn-primary${generating ? ' btn-loading' : ''}`}
          onClick={handleGenerate}
          disabled={generating || specsWithoutStory.length === 0}
        >
          {generating ? (
            <>
              <Spinner /> Génération…
            </>
          ) : (
            `Générer les User Stories et leurs tests pour les SSS sans User Story (IA)${specsWithoutStory.length > 0 ? ` (${specsWithoutStory.length})` : ''}`
          )}
        </button>
      </div>
      {progress && <p className="generate-info">{progress}</p>}
      {generateNotConfigured && (
        <div className="nl-warning">
          Génération indisponible : aucune clé API n'est configurée. Ouvrez <strong>Paramètres</strong> en bas de la
          barre latérale pour en saisir une, ou rédigez les User Stories manuellement ci-dessous.
        </div>
      )}
      {generateRateLimited && (
        <div className="nl-warning">
          Le fournisseur LLM limite temporairement le nombre d'appels (429) — réessayez dans quelques instants, ou
          changez de fournisseur depuis <strong>Paramètres</strong> si cela persiste.
        </div>
      )}
      {!generating && !generateNotConfigured && !generateInfo && specsWithoutStory.length === 0 && sssSpecs.length > 0 && (
        <p className="generate-info">Toutes les SSS ont déjà au moins une User Story.</p>
      )}
      {sssSpecs.length === 0 && (
        <p className="nl-hint">Aucune SSS pour l'instant : générez ou ajoutez d'abord des spécifications.</p>
      )}
      {generateInfo && <p className="generate-info">{generateInfo}</p>}
      {copyError && <p className="error">{copyError}</p>}

      {userStories.length > FILTER_THRESHOLD && (
        <ListFilterInput value={filter} onChange={setFilter} placeholder="Rechercher une User Story…" suggestions={suggestions} />
      )}
      <ul className="spec-list">
        {filteredStories.length === 0 && q && <li className="empty">Aucune User Story ne correspond à « {filter} ».</li>}
        {filteredStories.map((story) => {
          const spec = specOf(story)
          const tests = testScenarios.filter((t) => t.userStoryId === story.id)
          const edgeCases = story.scenarios.filter((sc) => sc.edgeCase).length
          const nominals = story.scenarios.length - edgeCases
          return (
            <li key={story.id} className="spec-card user-story-card" data-trace-id={story.id}>
              <div className="spec-card-meta">
                <input
                  className="spec-code"
                  aria-label="Code de la User Story"
                  value={story.code}
                  onChange={(e) => updateStory(story.id, { code: e.target.value })}
                />
                <input
                  className="test-title"
                  aria-label="Titre de la User Story"
                  value={story.title}
                  onChange={(e) => updateStory(story.id, { title: e.target.value })}
                  placeholder="Titre de la User Story"
                />
                <select
                  aria-label="SSS couverte"
                  value={story.specificationId}
                  onChange={(e) => changeStorySpecification(story.id, e.target.value)}
                >
                  {specifications.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code}
                    </option>
                  ))}
                </select>
                <select
                  className="status-select"
                  data-status={story.status}
                  value={story.status}
                  onChange={(e) => updateStory(story.id, { status: e.target.value as GherkinUserStory['status'] })}
                >
                  <option value="draft">brouillon</option>
                  <option value="approved">approuvée</option>
                  <option value="deprecated">obsolète</option>
                </select>
                <button type="button" onClick={() => copyGherkin(story)}>
                  {copiedId === story.id ? 'Copié ✓' : 'Copier le Gherkin'}
                </button>
                <button type="button" className="danger" onClick={() => removeStory(story.id)}>
                  supprimer
                </button>
              </div>
              {spec && (
                <p className="test-linked-spec">
                  Couvre{' '}
                  <TraceChip
                    kind="spec"
                    code={spec.code}
                    title={spec.text}
                    actionLabel="Voir la spécification"
                    onOpen={() => onNavigate('specifications', spec.id)}
                  />{' '}
                  — {spec.text}
                </p>
              )}
              {spec && (tracedByLabels.get(spec.id) ?? []).length > 0 && (
                <p className="test-linked-spec">Tracée depuis : {(tracedByLabels.get(spec.id) ?? []).join(' · ')}</p>
              )}

              <div className="gherkin-narrative">
                <label>
                  <span className="gherkin-keyword">En tant que</span>
                  <input
                    value={story.asA}
                    placeholder="rôle / persona"
                    onChange={(e) => updateStory(story.id, { asA: e.target.value })}
                  />
                </label>
                <label>
                  <span className="gherkin-keyword">Je veux</span>
                  <input
                    value={story.iWant}
                    placeholder="capacité attendue"
                    onChange={(e) => updateStory(story.id, { iWant: e.target.value })}
                  />
                </label>
                <label>
                  <span className="gherkin-keyword">Afin de</span>
                  <input
                    value={story.soThat}
                    placeholder="bénéfice"
                    onChange={(e) => updateStory(story.id, { soThat: e.target.value })}
                  />
                </label>
              </div>

              <p className="gherkin-scenarios-summary">
                {nominals > 1 ? `${nominals} scénarios nominaux` : `${nominals} scénario nominal`} · {edgeCases} cas limite
                {edgeCases > 1 ? 's' : ''} — une étape par ligne, les suivantes s'écrivent « Et … »
              </p>
              <div className="gherkin-scenarios">
                {story.scenarios.map((scenario, i) => (
                  <div key={i} className={`gherkin-scenario${scenario.edgeCase ? ' edge-case' : ''}`}>
                    <div className="gherkin-scenario-head">
                      <span className="gherkin-keyword">Scénario</span>
                      <input
                        className="gherkin-scenario-title"
                        aria-label="Titre du scénario"
                        value={scenario.title}
                        onChange={(e) => updateScenario(story.id, i, { title: e.target.value })}
                      />
                      <label className="gherkin-edge-toggle">
                        <input
                          type="checkbox"
                          checked={Boolean(scenario.edgeCase)}
                          onChange={(e) => updateScenario(story.id, i, { edgeCase: e.target.checked })}
                        />
                        cas limite
                      </label>
                      <button
                        type="button"
                        className="danger"
                        aria-label="Supprimer ce scénario"
                        onClick={() => removeScenario(story.id, i)}
                      >
                        ×
                      </button>
                    </div>
                    <div className="gherkin-steps">
                      <label>
                        <span className="gherkin-keyword">Étant donné</span>
                        <LinesTextarea
                          value={scenario.given}
                          placeholder="contexte initial"
                          onChange={(given) => updateScenario(story.id, i, { given })}
                        />
                      </label>
                      <label>
                        <span className="gherkin-keyword">Quand</span>
                        <LinesTextarea
                          value={scenario.when}
                          placeholder="action / événement"
                          onChange={(when) => updateScenario(story.id, i, { when })}
                        />
                      </label>
                      <label>
                        <span className="gherkin-keyword">Alors</span>
                        <LinesTextarea
                          value={scenario.then}
                          placeholder="résultat observable"
                          onChange={(then) => updateScenario(story.id, i, { then })}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              <div className="gherkin-scenario-actions">
                <button type="button" onClick={() => addScenario(story.id, false)}>
                  + Scénario nominal
                </button>
                <button type="button" onClick={() => addScenario(story.id, true)}>
                  + Cas limite
                </button>
              </div>

              <label className="acceptance-criteria">
                <span>Critères d'acceptation</span>
                <LinesTextarea
                  className="spec-text"
                  value={story.acceptanceCriteria}
                  placeholder="Un critère vérifiable par ligne"
                  onChange={(acceptanceCriteria) => updateStory(story.id, { acceptanceCriteria })}
                />
              </label>

              <p className="test-linked-spec">
                {tests.length > 0 ? (
                  <>
                    Vérifiée par{' '}
                    {tests.map((t) => (
                      <TraceChip
                        key={t.id}
                        kind="test"
                        code={t.code}
                        title={t.title}
                        actionLabel="Voir le test"
                        onOpen={() => onNavigate('tests', t.id)}
                      />
                    ))}
                  </>
                ) : (
                  'Aucun test ne cible encore cette User Story (onglet « Tests V&V »).'
                )}
              </p>

              <details className="gherkin-preview">
                <summary>Aperçu Gherkin (.feature)</summary>
                <pre>{formatUserStoryGherkin(story, spec?.code)}</pre>
              </details>
            </li>
          )
        })}
        {userStories.length === 0 && <li className="empty">Aucune User Story pour l'instant.</li>}
      </ul>
      <button type="button" onClick={addStory} disabled={specifications.length === 0}>
        + Ajouter une User Story
      </button>
    </section>
  )
}
