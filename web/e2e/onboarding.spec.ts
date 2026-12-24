import { expect, test } from '@playwright/test'
import { API_BASE, apiDeleteProduct, apiDeleteProject, gotoHome } from './helpers.js'

// Lot C de l'audit (prise en main) : visite guidée sur le parcours en 6
// étapes, glossaire, aide de chaque étape, exemple « 112 » chargeable.

test('visite guidée : 9 étapes sur le parcours, chacune montre un élément réel, puis rend la main', async ({ page }) => {
  // Premier chargement (visite jamais vue) : elle s'ouvre d'elle-même.
  await page.goto('/')
  const card = page.locator('.welcome-tour')
  await expect(card).toBeVisible()
  const titles: string[] = []
  for (let i = 0; i < 9; i++) {
    await expect(card.locator('.welcome-tour-progress')).toHaveText(`${i + 1} / 9`)
    // L'élément visé existe à chaque étape (la surbrillance l'entoure).
    await expect(page.locator('.tour-spotlight')).toBeVisible()
    titles.push((await card.locator('h2').textContent()) ?? '')
    await card.getByRole('button', { name: i === 8 ? 'Terminer' : 'Suivant' }).click()
  }
  expect(titles.slice(2, 8)).toEqual([
    '1. Cadrer : le problème et les hypothèses',
    '2. Cartographier : Actuel puis Cible',
    '3. Scénariser : ce qui peut se passer',
    '4. Éprouver : attaquer le concept',
    '5. Rédiger : le document, prêt à valider',
    '6. Exiger et essayer : du besoin au test',
  ])
  await expect(card).toHaveCount(0)
  // Le produit de démonstration n'est jamais enregistré.
  const products = (await (await page.request.get(`${API_BASE}/products`)).json()) as Array<{ name: string }>
  expect(products.some((p) => p.name === 'Le Bistrot Rapide')).toBe(false)
})

test('glossaire : ouvert depuis la barre latérale, filtrable', async ({ page }) => {
  await gotoHome(page)
  await page.locator('.sidebar-glossary').click()
  const modal = page.getByRole('dialog', { name: 'Glossaire' })
  await modal.getByLabel('Chercher dans le glossaire').fill('gherkin')
  await expect(modal.locator('[data-term="User Story"]')).toBeVisible()
  await expect(modal.locator('[data-term="Cible"]')).toHaveCount(0)
  await modal.getByRole('button', { name: 'Fermer' }).click()
  await expect(modal).toHaveCount(0)
})

test('exemple 112 : chargé comme un produit ordinaire, avec sa mission et un CONOPS déjà avancé', async ({ page }) => {
  const productName = 'Exemple — Centre d’appels d’urgence 112'
  try {
    await gotoHome(page)
    await page.locator('.sidebar-menu-trigger').click()
    await page.getByRole('button', { name: 'Charger l’exemple 112 (appels d’urgence)' }).click()
    await expect(page.locator('.product-name-input')).toHaveValue(productName)
    await expect(page.locator('.project-list .project-group-title', { hasText: productName })).toBeVisible()

    // Aide de l'étape : repliée, un terme ouvre le glossaire sur lui.
    await page.locator('.step-help summary').click()
    await page.locator('.step-help').getByRole('button', { name: 'Exploitant' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Glossaire' }).locator('.glossary-entry.focused')).toHaveAttribute('data-term', 'Exploitant')
    await page.getByRole('dialog', { name: 'Glossaire' }).getByRole('button', { name: 'Fermer' }).click()

    // Scénariser : les scénarios de l'exemple, sur la Cible de sa mission.
    await page.locator('.journey-nav button', { hasText: 'Scénariser' }).click()
    for (const code of ['SCN-001', 'SCN-002', 'SCN-003']) await expect(page.locator(`tr[data-scenario="${code}"]`)).toBeVisible()
    await expect(page.locator('.target-prereq')).toHaveCount(0)
  } finally {
    const products = (await (await page.request.get(`${API_BASE}/products`)).json()) as Array<{ id: string; name: string }>
    const projects = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; productId?: string }>
    for (const p of products.filter((x) => x.name === productName)) {
      for (const m of projects.filter((x) => x.productId === p.id)) await apiDeleteProject(m.id)
      await apiDeleteProduct(p.id)
    }
  }
})
