import { expect, test } from '@playwright/test'
import { apiDeleteProduct, apiDeleteProject, gotoHome, missionSubTab, uniqueName } from './helpers.js'

// Parcours "mission vierge", golden path d'un nouvel utilisateur : créer un
// PRODUIT depuis la barre latérale (le champ du haut), puis sa première
// mission à l'étape Cartographier ; ajouter un persona/une phase/une
// activité depuis l'Édition, et vérifier que la carte les affiche.
test('créer un produit puis sa mission dans Cartographier, et ajouter persona/phase/activité fait apparaître la carte', async ({ page }) => {
  const productName = uniqueName('e2e-produit-crud')
  const missionName = uniqueName('e2e-mission-crud')
  let projectId: string | undefined
  let productId: string | undefined

  try {
    await gotoHome(page)
    await page.getByLabel('Nom du nouveau produit').fill(productName)
    await page.getByRole('button', { name: 'Créer', exact: true }).click()
    // Le parcours du produit s'ouvre ; le produit est listé dans la barre
    // latérale (« Produit xxx »).
    await expect(page.locator('.product-name-input')).toHaveValue(productName)
    await expect(page.locator('.project-list .project-group-title', { hasText: productName })).toContainText('Produit')

    // Cartographier : sans mission, le formulaire de création est ouvert.
    await page.locator('.journey-nav button', { hasText: 'Cartographier' }).click()
    await expect(page.locator('.carto-missions-panel')).toContainText('Ce produit n’a pas encore de mission')
    const form = page.locator('.carto-new-mission-form')
    await form.getByLabel('Nom de la nouvelle mission').fill(missionName)
    await form.getByRole('button', { name: 'Créer la mission' }).click()
    await expect(page.locator('.carto-mission-tabs [role="tab"][aria-selected="true"]')).toHaveText(missionName)
    // Mission vide : le panneau de génération (texte ou PDF) est proposé.
    await expect(page.locator('.journey-workspace .nl-input')).toBeVisible()
    await expect(page.locator('.project-list button', { hasText: missionName })).toContainText('Mission')

    await missionSubTab(page, 'Édition')

    await page.getByRole('button', { name: '+ Ajouter un persona' }).click()
    // Une ligne persona a 3 <input> (couleur, nom, case à cocher back-
    // stage) : seul le nom n'a pas de `type` explicite (donc "text" par
    // défaut).
    await page
      .locator('section', { has: page.getByRole('heading', { name: 'Personas' }) })
      .locator('ul li input:not([type])')
      .last()
      .fill('Client')

    await page.getByRole('button', { name: '+ Ajouter une phase' }).click()
    await page
      .locator('section', { has: page.getByRole('heading', { name: 'Phases' }) })
      .locator('ul li input:not([type])')
      .last()
      .fill('Accueil')

    await page.getByRole('button', { name: '+ Ajouter une activité' }).click()
    await page
      .locator('section', { has: page.getByRole('heading', { name: 'Activités' }) })
      .locator('ul li input')
      .last()
      .fill('Entrer dans le restaurant')

    // Sauvegarde automatique (ProjectShell.tsx) : laisse le débounce
    // passer avant de changer d'onglet.
    await page.waitForTimeout(1200)

    await missionSubTab(page, 'Carte')
    await page.waitForSelector('.react-flow', { timeout: 10000 })
    await expect(page.locator('.journey-workspace').getByText('Entrer dans le restaurant')).toBeVisible()
  } finally {
    // Résout les ids via les noms pour le nettoyage.
    const projects = (await (await page.request.get('http://localhost:8080/api/projects')).json()) as Array<{ id: string; name: string }>
    projectId = projects.find((s) => s.name === missionName)?.id
    const products = (await (await page.request.get('http://localhost:8080/api/products')).json()) as Array<{ id: string; name: string }>
    productId = products.find((p) => p.name === productName)?.id
    if (projectId) await apiDeleteProject(projectId)
    if (productId) await apiDeleteProduct(productId)
  }
})
