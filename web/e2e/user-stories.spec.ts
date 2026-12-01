import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiDeleteProduct, apiGetProduct, apiSaveProduct, gotoHome, uniqueName } from './helpers.js'

// Onglet "User Stories" (Produit → Spécification et VV) : saisie manuelle
// d'une User Story Gherkin (récit, scénario nominal + cas limite, critères
// d'acceptation), aperçu .feature, puis un test V&V qui la cible avec ses
// propres critères d'acceptation — et la suppression de la User Story qui
// détache le test sans le supprimer.
test('User Story Gherkin saisie à la main, ciblée par un test avec critères d’acceptation', async ({ page }) => {
  const productName = uniqueName('e2e-produit-us')
  const created = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...created,
    specifications: [
      { id: 'spec1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Le système doit permettre de commander depuis la table.', status: 'draft', priority: 'must' },
    ],
  })

  try {
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await page.locator('.products-select').selectOption({ label: productName })
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    await page.locator('.tabs.subtabs button', { hasText: 'User Stories' }).click()

    await page.getByRole('button', { name: '+ Ajouter une User Story' }).click()
    const card = page.locator('.user-story-card')
    await card.getByLabel('Titre de la User Story').fill('Commander depuis la table')
    await card.locator('.gherkin-narrative input').nth(0).fill('administrateur de salle')
    await card.locator('.gherkin-narrative input').nth(1).fill('voir les commandes')
    await card.locator('.gherkin-narrative input').nth(2).fill('éviter les oublis')
    const nominal = card.locator('.gherkin-scenario').first()
    await nominal.locator('.gherkin-steps textarea').nth(0).fill('une table libre\nun QR code scanné')
    await nominal.locator('.gherkin-steps textarea').nth(1).fill('le client valide')
    await nominal.locator('.gherkin-steps textarea').nth(2).fill('la commande part en cuisine')

    await card.getByRole('button', { name: '+ Cas limite' }).click()
    const edge = card.locator('.gherkin-scenario.edge-case')
    await expect(edge).toHaveCount(1)
    await edge.getByLabel('Titre du scénario').fill('Plat épuisé')
    await edge.locator('.gherkin-steps textarea').nth(2).fill('le plat est refusé')
    await card.locator('.acceptance-criteria textarea').fill('La commande apparaît en cuisine')

    await card.locator('.gherkin-preview summary').click()
    const preview = card.locator('.gherkin-preview pre')
    await expect(preview).toContainText('Fonctionnalité: US-001 — Commander depuis la table')
    await expect(preview).toContainText("En tant qu'administrateur de salle")
    await expect(preview).toContainText("Afin d'éviter les oublis")
    await expect(preview).toContainText('Et un QR code scanné')
    await expect(preview).toContainText('@cas-limite')

    await page.waitForTimeout(1300) // autosave débouncée (ProductsScreen.tsx)
    let saved = await apiGetProduct(created.id)
    expect(saved.userStories).toHaveLength(1)
    const story = saved.userStories[0]
    expect(story).toMatchObject({ code: 'US-001', specificationId: 'spec1', asA: 'administrateur de salle', acceptanceCriteria: ['La commande apparaît en cuisine'] })
    expect(story.scenarios[0].given).toEqual(['une table libre', 'un QR code scanné'])
    expect(story.scenarios[1]).toMatchObject({ title: 'Plat épuisé', edgeCase: true, then: ['le plat est refusé'] })

    // Test V&V qui cible cette User Story, avec ses critères.
    await page.locator('.tabs.subtabs button', { hasText: 'Tests V&V' }).click()
    await page.getByRole('button', { name: '+ Ajouter un scénario de test' }).click()
    const testCard = page.locator('.spec-card').first()
    await testCard.getByLabel('User Story vérifiée').selectOption({ label: 'US-001' })
    await expect(testCard).toContainText('Vérifie US-001 — Commander depuis la table')
    await testCard.locator('.acceptance-criteria textarea').fill('Ticket imprimé\nDélai < 5 s')
    await page.waitForTimeout(1300)
    saved = await apiGetProduct(created.id)
    expect(saved.testScenarios[0]).toMatchObject({ code: 'TC-001', userStoryId: story.id, acceptanceCriteria: ['Ticket imprimé', 'Délai < 5 s'] })

    await page.locator('.tabs.subtabs button', { hasText: 'User Stories' }).click()
    await expect(card).toContainText('Vérifiée par TC-001')

    // Supprimer la User Story garde le test, rattaché à la SSS seule.
    await card.getByRole('button', { name: 'supprimer', exact: true }).click()
    await page.waitForTimeout(1300)
    saved = await apiGetProduct(created.id)
    expect(saved.userStories).toEqual([])
    expect(saved.testScenarios).toHaveLength(1)
    expect(saved.testScenarios[0].userStoryId ?? '').toBe('')
  } finally {
    await apiDeleteProduct(created.id)
  }
})
