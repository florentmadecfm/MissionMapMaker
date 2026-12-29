import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiDeleteProduct, apiGetProduct, gotoHome, uniqueName, openProduct } from './helpers.js'

// Sauvegarde automatique de l'écran Produits (différenciateurs/piliers/
// KPI) : un différenciateur ajouté doit survivre sans avoir cliqué
// "Enregistrer" — c'était le bug signalé par l'utilisateur avant l'ajout
// de l'autosave (ProductsScreen.tsx, runSave/AUTOSAVE_DEBOUNCE_MS).
test('un différenciateur ajouté survit à un rechargement sans cliquer "Enregistrer"', async ({ page }) => {
  const productName = uniqueName('e2e-produit-autosave')
  const product = await apiCreateProduct(productName)

  try {
    await gotoHome(page)
    await openProduct(page, { name: productName })
    await page.getByRole('tab', { name: 'Stratégie produit' }).click()

    await page.locator('input[placeholder="Nouveau différenciateur"]').fill('Lien direct KPI ↔ diagramme')
    await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click()

    // Laisse le débounce (900ms) passer, PUIS recharge — sans jamais
    // cliquer sur le bouton "Enregistrer" en bas de l'écran. La vue
    // ('project'/'products'/...) est un simple état React, jamais
    // persisté dans l'URL (pas de deep-linking) : un rechargement retombe
    // sur la vue par défaut, il faut donc re-naviguer vers Produits.
    await page.waitForTimeout(1300)
    await page.reload()
    await page.waitForSelector('.project-list', { timeout: 10000 })
    await openProduct(page, { name: productName })
    await page.getByRole('tab', { name: 'Stratégie produit' }).click()

    await expect(page.getByText('Lien direct KPI ↔ diagramme')).toBeVisible()
  } finally {
    await apiDeleteProduct(product.id)
  }
})

// Échec intermittent de conops.spec (titre de scénario revenu à l'ancien) :
// la réponse d'un enregistrement remplaçait le brouillon même si
// l'utilisateur avait tapé pendant l'envoi — sa frappe disparaissait de
// l'écran, puis du serveur. La réponse est ici retenue le temps de taper.
test('une saisie faite pendant un enregistrement n’est pas écrasée par sa réponse', async ({ page }) => {
  const productName = uniqueName('e2e-produit-pendant-envoi')
  const product = await apiCreateProduct(productName)
  let held: () => void = () => undefined
  const release = new Promise<void>((resolve) => (held = resolve))
  let intercepted: () => void = () => undefined
  const firstSave = new Promise<void>((resolve) => (intercepted = resolve))
  let saves = 0
  await page.route(`**/api/products/${product.id}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    saves++
    if (saves > 1) return route.continue()
    const response = await route.fetch()
    intercepted()
    await release
    await route.fulfill({ response })
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'expert'))
  try {
    await gotoHome(page)
    await openProduct(page, { name: productName })
    const problem = page.locator('.cadrage').getByLabel('Problème à résoudre')
    await problem.fill('Le client attend.')
    await firstSave
    await problem.fill('Le client attend 12 minutes pour commander.')
    held()
    await expect(problem).toHaveValue('Le client attend 12 minutes pour commander.')
    await expect.poll(async () => (await apiGetProduct(product.id)).conops.problem, { timeout: 5000 }).toBe('Le client attend 12 minutes pour commander.')
    await expect(problem).toHaveValue('Le client attend 12 minutes pour commander.')
  } finally {
    await apiDeleteProduct(product.id)
  }
})
