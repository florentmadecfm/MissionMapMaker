import { expect, test } from '@playwright/test'
import { API_BASE, apiCreateProduct, apiDeleteProduct, apiDeleteProject, gotoHome, uniqueName } from './helpers.js'

// Mode Express (audit « simplifier, automatiser, favoriser l'IA ») :
// Décrire → Vérifier → Exporter, par défaut ; le parcours en 6 étapes est
// le mode Expert, à un clic (IA simulée).
test('mode express : décrire (brief), vérifier (file, essentiel), exporter ; bascule vers le mode expert', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-express'))
  const missionName = uniqueName('Servir un client')
  await page.route('**/api/read-brief', (route) =>
    route.fulfill({
      json: {
        problem: 'Aux heures de pointe, le client attend plus de 10 minutes pour commander.',
        hypotheses: [{ text: 'Les clients acceptent de commander depuis leur téléphone.' }],
        missions: [{ name: missionName, description: 'Le client appelle le serveur, qui note la commande.' }],
      },
    }),
  )
  await page.route('**/api/generate', (route) =>
    route.fulfill({
      json: {
        actors: [{ name: 'Client' }, { name: 'Serveur' }],
        phases: [{ name: 'Commande', order: 1 }],
        activities: [
          { name: 'Appeler le serveur', actorName: 'Client', phaseName: 'Commande' },
          { name: 'Noter la commande', actorName: 'Serveur', phaseName: 'Commande' },
        ],
        interactions: [],
      },
    }),
  )
  await page.route('**/api/propose-target', (route) =>
    route.fulfill({ json: { activities: [{ name: 'Commander depuis le QR code', actor: 'Client', phase: 'Commande', from: '', version: 'V1' }], interactions: [] } }),
  )
  for (const path of ['generate-conops-scenarios', 'review-conops', 'draft-conops-fields', 'proofread-conops']) await page.route(`**/api/${path}`, (route) => route.fulfill({ json: [] }))
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  let createdId: string | undefined
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${product.id}"]`).click()
    const express = page.locator('.express')
    await expect(express.locator('[data-express="decrire"]')).toBeVisible()
    await expect(page.locator('.journey-nav')).toHaveCount(0)

    // 1. Décrire : le brief, puis la préparation par l'IA.
    await express.getByLabel('Brief', { exact: true }).fill('Compte rendu : les commandes se perdent entre la salle et la cuisine.')
    await express.getByRole('button', { name: '✨ Préparer le CONOPS' }).click()
    await expect(express.locator('[data-stage="proofread"]')).toHaveClass(/ai-stage-done/)
    const missions = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; name: string }>
    createdId = missions.find((m) => m.name === missionName)?.id
    await express.getByRole('button', { name: 'Vérifier ce que l’IA a préparé →' }).click()

    // 2. Vérifier : ce qui manque pour valider, ce que l'IA a proposé.
    const verify = express.locator('[data-express="verifier"]')
    await expect(verify.locator('.express-missing li').first()).toContainText('Régler — étape')
    for (const group of [/^. §1 /, /Hypothèses/, /Cibles des missions/]) await verify.locator('.ai-queue-group-toggle', { hasText: group }).click()
    await expect(verify.locator('[data-queue^="hypothesis:"]')).toContainText('HYP-001')
    await expect(verify.locator('[data-queue="field:problem"]')).toBeVisible()
    await verify.locator('[data-queue="field:problem"]').getByRole('button', { name: 'Valider' }).click()
    await expect(verify.locator('[data-queue="field:problem"]')).toHaveCount(0)

    // « Voir » ouvre l'étape en mode Expert pour la session, avec retour.
    await verify.locator(`[data-queue="target:${createdId}"]`).getByRole('button', { name: 'Voir' }).click()
    await expect(page.locator('.journey-nav button.active')).toContainText('Cartographier')
    await page.getByRole('button', { name: '← Retour au mode express' }).click()
    await expect(express).toBeVisible()

    // 3. Exporter : le document, son export Word.
    await express.getByRole('tab', { name: '3. Exporter' }).click()
    await expect(express.getByRole('button', { name: 'Exporter le CONOPS (Word)' })).toBeVisible()

    // Mode expert : choix gardé ; retour au mode express à un clic.
    await express.getByRole('button', { name: 'Mode expert (6 étapes)' }).click()
    await expect(page.locator('.journey-nav')).toBeVisible()
    expect(await page.evaluate(() => (globalThis as unknown as { localStorage: { getItem: (k: string) => string | null } }).localStorage.getItem('mmm-journey-mode'))).toBe('expert')
    await page.getByRole('button', { name: 'Mode express (3 écrans)' }).click()
    await expect(page.locator('.express')).toBeVisible()
  } finally {
    if (createdId) await apiDeleteProject(createdId)
    await apiDeleteProduct(product.id)
  }
})
