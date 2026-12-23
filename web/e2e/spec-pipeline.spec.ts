import { expect, test } from '@playwright/test'
import { apiClearLlm, apiConfigureLlm, startFakeLlm } from './fakeLlm.js'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiGetProject,
  apiSaveProject,
  openMission,
  uniqueName,
} from './helpers.js'

// Demande utilisateur : "pour une mission map donnée, une fois qu'elle est
// générée : génère les SSS (INCOSE) de chaque activité ; pour chaque SSS,
// une ou plusieurs User Stories Gherkin (nominal + cas limites) ; pour
// chaque SSS et chaque US, les tests avec critères d'acceptation" —
// décision : automatique, sur la Cible d'une mission liée à un produit
// (seule variante tracée). Faux fournisseur LLM (fakeLlm.ts) : la vraie
// UI, le vrai serveur, des réponses déterministes.

let extractCount = 0
const NEW_ACTIVITIES = ['Payer à table', 'Laisser un avis']

function handler(toolName: string, input: any) {
  switch (toolName) {
    case 'extract_process': {
      const name = NEW_ACTIVITIES[extractCount++ % NEW_ACTIVITIES.length]
      return {
        actors: [{ name: 'Client' }],
        phases: [{ name: 'Commande', order: 0 }],
        activities: [{ name, actorName: 'Client', phaseName: 'Commande' }],
        interactions: [],
      }
    }
    case 'propose_specifications':
      return {
        specifications: input.activities.map((a: { name: string; actorName: string }) => ({
          activityName: a.name,
          actorName: a.actorName,
          text: `Le système doit permettre au ${a.actorName.toLowerCase()} de « ${a.name} » en moins de 30 secondes.`,
          rationale: 'Réduit le temps de service.',
        })),
      }
    case 'propose_user_stories':
      return {
        userStories: input.specifications.map((s: { code: string }) => ({
          specificationCode: s.code,
          title: `Parcours ${s.code}`,
          asA: 'client attablé',
          iWant: 'agir depuis mon téléphone',
          soThat: 'ne pas attendre le serveur',
          scenarios: [
            { title: 'Parcours nominal', edgeCase: false, given: ['une table identifiée', 'un menu chargé'], when: ['le client valide'], then: ['la demande est transmise'] },
            { title: 'Réseau indisponible', edgeCase: true, given: ['aucune connexion'], when: ['le client valide'], then: ['un message explique comment réessayer'] },
          ],
          acceptanceCriteria: ['La demande est transmise en moins de 30 secondes'],
        })),
      }
    case 'propose_test_scenarios':
      return {
        scenarios: [
          ...input.specifications.map((s: { code: string }) => ({
            specificationCode: s.code,
            title: `Vérifier ${s.code}`,
            steps: [{ action: 'Exécuter le parcours', expectedResult: 'Exigence satisfaite' }],
            acceptanceCriteria: ['Durée mesurée inférieure à 30 secondes'],
          })),
          ...(input.userStories ?? []).map((us: { code: string; specificationCode: string }) => ({
            specificationCode: us.specificationCode,
            userStoryCode: us.code,
            title: `Valider ${us.code}`,
            steps: [{ action: 'Jouer les scénarios Gherkin', expectedResult: 'Tous passent' }],
            acceptanceCriteria: ['Le scénario nominal et les cas limites passent'],
          })),
        ],
      }
    default:
      throw new Error(`outil inattendu : ${toolName}`)
  }
}

const activity = (id: string, name: string, order: number) => ({
  id,
  name,
  actorId: 'a_client',
  phaseId: 'ph_cmd',
  order,
  column: order,
  subRow: 0,
  offsetX: 0,
  offsetY: 0,
  description: '',
  userStories: [],
  traceLinks: [],
  painPoints: [],
  kpiLinks: [],
})

test('Cible d’une mission liée : SSS → User Stories Gherkin → tests générés automatiquement', async ({ page }) => {
  extractCount = 0
  const llm = await startFakeLlm(handler)
  await apiConfigureLlm(llm.url)
  const product = await apiCreateProduct(uniqueName('e2e-produit-chaine'))
  const missionName = uniqueName('e2e-mission-chaine')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors: [{ id: 'a_client', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph_cmd', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [activity('act_scan', 'Scanner le QR code', 0), activity('act_valider', 'Valider la commande', 1)],
    interactions: [],
  })

  try {
    await openMission(page, missionName)
    const banner = page.locator('.spec-pipeline-status')

    // 1. Génération sur l'état Actuel : rien n'est tracé vers le produit,
    //    un message dit pourquoi et quoi faire — aucun appel SSS.
    await page.getByRole('button', { name: 'Générer (langage naturel)' }).click()
    await page.locator('.nl-input textarea').fill('Le client paie directement à table.')
    await page.getByRole('button', { name: 'Générer', exact: true }).click()
    await expect(banner).toContainText('seule la variante Cible est tracée vers le produit')
    await expect(banner).toContainText('+ Créer la cible')
    expect(llm.calls).toEqual(['extract_process'])

    // 2. "+ Créer la cible" : la chaîne part toute seule sur les 3
    //    activités (copiées de l'Actuel).
    await page.getByRole('button', { name: '+ Créer la cible' }).click()
    await expect(banner).toHaveAttribute('data-kind', 'done', { timeout: 20000 })
    await expect(banner).toContainText('3 SSS proposées')
    await expect(banner).toContainText('3 User Stories Gherkin')
    await expect(banner).toContainText('6 tests V&V')

    const saved = await apiGetProduct(product.id)
    expect(saved.specifications.map((s: { code: string }) => s.code)).toEqual(['SSS-001', 'SSS-002', 'SSS-003'])
    expect(saved.userStories).toHaveLength(3)
    expect(saved.userStories[0].scenarios.map((s: { edgeCase?: boolean }) => Boolean(s.edgeCase))).toEqual([false, true])
    expect(saved.userStories[0].acceptanceCriteria).toEqual(['La demande est transmise en moins de 30 secondes'])
    const storyTests = saved.testScenarios.filter((t: { userStoryId?: string }) => t.userStoryId)
    expect(storyTests).toHaveLength(3)
    expect(saved.testScenarios.every((t: { acceptanceCriteria: string[] }) => t.acceptanceCriteria.length === 1)).toBe(true)
    // Chaque activité Cible est tracée vers sa SSS (sauvegarde automatique
    // de la mission ouverte).
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.map((a: { traceLinks: string[] }) => a.traceLinks.length), {
        timeout: 5000,
      })
      .toEqual([1, 1, 1])

    // 3. Génération sur la Cible : la chaîne ne traite que la nouvelle
    //    activité, sans toucher à ce qui existe.
    await page.getByRole('button', { name: 'Générer (langage naturel)' }).click()
    await page.locator('.nl-input textarea').fill('Le client peut laisser un avis.')
    await page.getByRole('button', { name: 'Générer', exact: true }).click()
    await expect(banner).toContainText('1 SSS proposée', { timeout: 20000 })
    await expect(banner).toContainText('1 User Story Gherkin')
    await expect(banner).toContainText('2 tests V&V')
    const after = await apiGetProduct(product.id)
    expect(after.userStories.map((us: { code: string }) => us.code)).toEqual(['US-001', 'US-002', 'US-003', 'US-004'])

    // 3 bis. Exiger, périmètre de la mission (sélecteur Mission, qui
    //    remplace l'onglet de l'ancien écran Mission) : tout ce que trace
    //    sa Cible — 4 SSS, 4 User Stories, 8 tests.
    await page.locator('.journey-nav button', { hasText: 'Exiger' }).click()
    await page.getByLabel('Périmètre des exigences').selectOption({ label: missionName })
    await expect(page.locator('.spec-card')).toHaveCount(4)
    await expect(page.locator('.tabs.subtabs button', { hasText: 'User Stories (4 · 4 SSS)' })).toBeVisible()
    await expect(page.locator('.tabs.subtabs button', { hasText: 'Tests V&V (8)' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Proposer les SSS/ })).toBeDisabled()

    // 4. "Voir dans le produit" ouvre directement les User Stories.
    await page.getByRole('button', { name: 'Voir dans le produit' }).click()
    await expect(page.locator('.tabs.subtabs button', { hasText: 'User Stories (4 · 4 SSS)' })).toHaveClass(/active/)
    await expect(page.locator('.user-story-card')).toHaveCount(4)
    const preview = page.locator('.user-story-card').first().locator('.gherkin-preview')
    await preview.locator('summary').click()
    await expect(preview.locator('pre')).toContainText('Étant donné une table identifiée')
    await expect(preview.locator('pre')).toContainText('Et un menu chargé')
    await expect(preview.locator('pre')).toContainText('@cas-limite')
  } finally {
    await apiClearLlm()
    await llm.close()
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
