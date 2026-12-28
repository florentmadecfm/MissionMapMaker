import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProduct, apiSaveProject, gotoHome, uniqueName } from './helpers.js'

// Lot H3 de l'audit « mission CONOPS » : ce que l'IA ne tranche pas se règle
// dans l'écran « Vérifier » du mode Express, sans passer par le mode
// Expert — objection tranchée avec sa raison, mesure d'efficacité chiffrée,
// rôle d'acteur décrit, proposition corrigée sur place.
test('Vérifier : trancher une objection, chiffrer une mesure, décrire un rôle, corriger une proposition — sans le mode Expert', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-verifier'))
  const mission = await apiCreateProject(uniqueName('Servir un client'))
  const actor = (id: string, name: string, description = '') => ({ id, name, color: '#4f46e5', description, subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  await apiSaveProject({
    ...mission,
    productId: created.id,
    actors: [actor('a1', 'Client', 'Commande depuis sa table.'), actor('a2', 'Serveur')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'x1', name: 'Noter la commande', actorId: 'a2', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  })
  const product = await apiGetProduct(created.id)
  await apiSaveProduct({
    ...product,
    kpis: [{ id: 'k1', name: 'Attente avant de commander', unit: 'min', baseline: '12', target: '[à chiffrer]' }],
    conops: {
      ...product.conops,
      problem: 'Le client attend [à préciser] minutes.',
      challenges: [{ id: 'c1', code: 'OBJ-001', title: 'Wifi en panne', text: 'Que devient la commande sans réseau ?', category: 'failure', status: 'open' }],
      aiPending: ['field:problem', 'kpi:k1'],
    },
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    const verify = page.locator('[data-express="verifier"]')
    const missing = verify.locator('.express-missing')
    for (const id of ['review', 'moe', 'actors', 'aiReviewed', 'aiHoles']) await expect(missing.locator(`[data-check="${id}"]`)).toBeVisible()
    await expect(missing.locator('[data-check="review"]').getByRole('button', { name: 'Régler ci-dessous' })).toBeVisible()

    // L'objection se tranche avec sa raison.
    const triage = verify.getByRole('region', { name: 'Objections à trancher' })
    await expect(triage.getByRole('button', { name: 'Acceptée comme risque' })).toBeDisabled()
    await triage.getByLabel('Raison — OBJ-001').fill('Le serveur reprend la commande à la main en cas de panne.')
    await triage.getByRole('button', { name: 'Acceptée comme risque' }).click()
    await expect(triage).toHaveCount(0)
    await expect(missing.locator('[data-check="review"]')).toHaveCount(0)

    // La mesure se chiffre sur place ; la chiffrer la fait sienne.
    const moe = verify.getByRole('region', { name: 'Mesures d’efficacité' })
    await moe.getByLabel('Cible — Attente avant de commander').fill('3')
    await expect(moe).toHaveCount(0)
    await expect(missing.locator('[data-check="moe"]')).toHaveCount(0)

    // Le rôle manquant se décrit ; il s'écrit sur la mission.
    const roles = verify.getByRole('region', { name: 'Rôles des acteurs' })
    await roles.getByLabel('Rôle — Serveur').fill('Prend les commandes et les porte en cuisine.')
    await roles.getByRole('button', { name: 'Enregistrer le rôle' }).click()
    await expect(roles).toHaveCount(0)
    await expect(missing.locator('[data-check="actors"]')).toHaveCount(0)
    await expect.poll(async () => (await apiGetProject(mission.id)).actors.map((a: { description: string }) => a.description)).toEqual([
      'Commande depuis sa table.',
      'Prend les commandes et les porte en cuisine.',
    ])

    // La proposition de l'IA (avec un trou) se corrige dans la file.
    await verify.locator('.ai-queue-group-toggle', { hasText: '§1' }).click()
    const item = verify.locator('[data-queue="field:problem"]')
    await item.getByRole('button', { name: 'Corriger' }).click()
    await item.getByRole('textbox').fill('Aux heures de pointe, le client attend 12 minutes avant de commander.')
    await item.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(item).toHaveCount(0)
    await expect(missing.locator('[data-check="aiReviewed"]')).toHaveCount(0)
    await expect(missing.locator('[data-check="aiHoles"]')).toHaveCount(0)

    await expect
      .poll(async () => {
        const saved = await apiGetProduct(created.id)
        return [saved.conops.challenges[0].status, saved.kpis[0].target, saved.conops.problem, saved.conops.aiPending ?? []]
      }, { timeout: 5000 })
      .toEqual(['risk', '3', 'Aux heures de pointe, le client attend 12 minutes avant de commander.', []])
    await expect(page.locator('.journey-nav')).toHaveCount(0)
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(created.id)
  }
})
