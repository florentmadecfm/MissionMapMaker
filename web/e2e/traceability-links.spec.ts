import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiSaveProduct,
  apiSaveProject,
  openMission,
  uniqueName,
} from './helpers.js'

// Demande : "assure-toi que les liens sont bien faits pour afficher ces
// éléments (SSS, User Stories, tests) dans les onglets de la mission map et
// dans la vue produit". Parcours complet : carte du diagramme (compteurs),
// fiche d'activité (SSS/US/tests + critères), puces cliquables vers le
// produit, liens croisés entre sous-onglets, retour à la mission depuis
// l'activité tracée — et le message de variante en vue Actuel.
test('SSS, User Stories et tests sont affichés et reliés entre mission map et produit', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-liens'))
  await apiSaveProduct({
    ...product,
    specifications: [
      { id: 'spec1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Le système doit permettre de commander depuis la table.', status: 'draft', priority: 'must' },
    ],
    userStories: [
      {
        id: 'us1',
        code: 'US-001',
        specificationId: 'spec1',
        title: 'Commander depuis la table',
        asA: 'client attablé',
        iWant: 'commander depuis mon téléphone',
        soThat: 'ne pas attendre',
        scenarios: [
          { title: 'Nominal', edgeCase: false, given: ['une table identifiée'], when: ['le client valide'], then: ['la commande part'] },
          { title: 'Rupture', edgeCase: true, given: ['un plat épuisé'], when: ['le client le choisit'], then: ['il est refusé'] },
        ],
        acceptanceCriteria: ['La table est identifiée sans saisie'],
        status: 'draft',
      },
    ],
    testScenarios: [
      {
        id: 't1',
        code: 'TC-001',
        title: 'Rejouer US-001',
        specificationId: 'spec1',
        userStoryId: 'us1',
        steps: [{ action: 'Valider', expectedResult: 'Ticket en cuisine' }],
        acceptanceCriteria: ['Ticket imprimé en moins de 5 s'],
        status: 'draft',
      },
    ],
  })
  const missionName = uniqueName('e2e-mission-liens')
  const mission = await apiCreateProject(missionName)
  const base = {
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    interactions: [],
  }
  const activity = (traceLinks: string[]) => ({
    id: 'act1', name: 'Commander', actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0,
    description: '', userStories: [], traceLinks, painPoints: [], kpiLinks: [],
  })
  await apiSaveProject({
    ...mission,
    ...base,
    productId: product.id,
    activities: [activity([])],
    target: { label: 'Cible', ...base, activities: [activity(['spec1'])] },
  })

  try {
    await openMission(page, missionName)
    await page.getByRole('button', { name: 'Diagramme de processus' }).click()
    await page.waitForSelector('.react-flow', { timeout: 10000 })
    const card = page.locator('.react-flow__node-activity[data-id="act1"]').first()
    const modal = page.locator('.activity-detail-modal')

    // Vue Actuel : la fiche dit où se trouve la traçabilité.
    await card.click({ position: { x: 10, y: 10 } })
    await expect(modal).toContainText('basculez sur « Cible »')
    await modal.getByRole('button', { name: 'Fermer' }).click()

    // Vue Cible : compteurs sur la carte, détail dans la fiche.
    await page.locator('.variant-toggle-target').click()
    await expect(card.locator('.activity-card-meta')).toContainText('1 spec')
    await expect(card.locator('.activity-card-meta')).toContainText('1 US')
    await expect(card.locator('.activity-card-meta')).toContainText('1 test')
    await card.click({ position: { x: 10, y: 10 } })
    await expect(modal.getByRole('heading', { name: 'User Stories liées' })).toBeVisible()
    await expect(modal).toContainText('En tant que client attablé, je veux commander depuis mon téléphone afin de ne pas attendre.')
    await expect(modal).toContainText('1 scénario nominal · 1 cas limite')
    await expect(modal).toContainText('Ticket imprimé en moins de 5 s')

    // Puce US-001 → produit, sous-onglet User Stories, carte en surbrillance.
    await modal.getByRole('button', { name: 'US-001' }).click()
    await expect(page.locator('.tabs.subtabs button', { hasText: 'User Stories (1)' })).toHaveClass(/active/)
    const storyCard = page.locator('[data-trace-id="us1"]')
    await expect(storyCard).toHaveClass(/focus-flash/)
    await expect(storyCard).toContainText('Tracée depuis : Commander — Client')

    // Liens croisés : US → test → SSS.
    await storyCard.getByRole('button', { name: 'TC-001' }).click()
    await expect(page.locator('.tabs.subtabs button', { hasText: 'Tests V&V' })).toHaveClass(/active/)
    await page.locator('[data-trace-id="t1"]').getByRole('button', { name: 'SSS-001' }).click()
    await expect(page.locator('.tabs.subtabs button', { hasText: 'Spécifications' })).toHaveClass(/active/)
    const specCard = page.locator('[data-trace-id="spec1"]')
    await expect(specCard.locator('.trace-links')).toContainText('US-001')
    await expect(specCard.locator('.trace-links')).toContainText('TC-001')

    // Matrice : nombre d'US et de tests par SSS.
    await page.locator('.tabs.subtabs button', { hasText: 'Matrice' }).click()
    await expect(page.locator('.trace-matrix thead')).toContainText('1 US')
    await expect(page.locator('.trace-matrix thead')).toContainText('1 test')

    // Retour à la mission depuis l'activité tracée : ouverte sur la Cible.
    await page.locator('.tabs.subtabs button', { hasText: 'Spécifications' }).click()
    await specCard.getByRole('button', { name: /Commander — Client/ }).click()
    await expect(page.locator('.variant-toggle-target')).toHaveClass(/active/)
    await expect(page.locator('.react-flow__node-activity[data-id="act1"] .activity-card-meta')).toContainText('1 US')

    // Vue par persona : puces SSS, US et test.
    await page.getByRole('button', { name: 'Vue par persona' }).click()
    await expect(page.locator('.actor-stories')).toContainText('US-001')
    await expect(page.locator('.actor-tests')).toContainText('TC-001')
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
