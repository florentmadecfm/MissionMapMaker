import { expect, test } from '@playwright/test'
import { API_BASE, apiCreateProduct, apiDeleteProduct, apiDeleteProject, apiGetProduct, gotoHome, openProduct, uniqueName } from './helpers.js'

// Lot G3 de l'audit « simplifier, automatiser, favoriser l'IA » : « Partir
// d'un brief » (IA simulée) — cadrage et hypothèse tirés du brief, mission
// créée et cartographiée avec ses irritants, puis préparation par l'IA ;
// tout arrive « à valider ».
test('partir d’un brief : cadrage, mission cartographiée avec ses irritants, puis préparation', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-brief'))
  const missionName = uniqueName('Servir un client')
  let sentBrief = ''
  await page.route('**/api/read-brief', (route) => {
    sentBrief = (route.request().postDataJSON() as { brief: string }).brief
    return route.fulfill({
      json: {
        problem: 'Aux heures de pointe, le client attend plus de 10 minutes pour commander.',
        hypotheses: [{ text: 'Les clients acceptent de commander depuis leur téléphone.', risk: 'Retour à la commande au serveur.', verification: 'Essai sur une semaine.' }],
        missions: [
          {
            name: missionName,
            description: 'Le client appelle le serveur, qui note la commande sur un carnet puis la porte en cuisine.',
            painPoints: [{ activity: 'noter la commande', text: 'Commande mal relue en cuisine' }],
          },
        ],
      },
    })
  })
  await page.route('**/api/generate', (route) =>
    route.fulfill({
      json: {
        actors: [{ name: 'Client' }, { name: 'Serveur' }],
        phases: [{ name: 'Commande', order: 1 }],
        activities: [
          { name: 'Appeler le serveur', actorName: 'Client', phaseName: 'Commande' },
          { name: 'Noter la commande sur un carnet', actorName: 'Serveur', phaseName: 'Commande' },
        ],
        interactions: [{ fromActivityName: 'Appeler le serveur', fromActorName: 'Client', toActivityName: 'Noter la commande sur un carnet', toActorName: 'Serveur', information: 'Commande orale' }],
      },
    }),
  )
  await page.route('**/api/propose-target', (route) =>
    route.fulfill({
      json: {
        activities: [{ name: 'Commander depuis le QR code', actor: 'Client', phase: 'Commande', version: 'V1' }],
        interactions: [],
      },
    }),
  )
  await page.route('**/api/generate-conops-scenarios', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/review-conops', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/draft-conops-fields', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/proofread-conops', (route) => route.fulfill({ json: [] }))
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    const bar = page.locator('.ai-bar')
    await bar.getByRole('button', { name: '✨ Partir d’un brief' }).click()
    await bar.getByLabel('Brief', { exact: true }).fill('Compte rendu de l’atelier avec le gérant : les commandes se perdent entre la salle et la cuisine.')
    await bar.getByRole('button', { name: '✨ Préparer le CONOPS' }).click()
    const progress = bar.locator('.ai-bar-progress')
    for (const stage of ['brief', 'maps', 'target']) await expect(progress.locator(`[data-stage="${stage}"]`)).toHaveClass(/ai-stage-done/)
    await expect(progress.locator('[data-stage="proofread"]')).toHaveClass(/ai-stage-done/)
    expect(sentBrief).toContain('les commandes se perdent')

    // La mission est créée, rattachée, cartographiée avec son irritant, et a sa Cible.
    const missions = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; name: string; productId?: string }>
    const created = missions.find((m) => m.name === missionName)!
    expect(created.productId).toBe(product.id)
    const mission = (await (await page.request.get(`${API_BASE}/projects/${created.id}`)).json()) as {
      activities: { name: string; painPoints: { text: string }[] }[]
      target?: { activities: { name: string }[] }
    }
    expect(mission.activities.map((a) => [a.name, a.painPoints.map((p) => p.text)])).toEqual([
      ['Appeler le serveur', []],
      ['Noter la commande sur un carnet', ['Commande mal relue en cuisine']],
    ])
    expect(mission.target?.activities.map((a) => a.name)).toEqual(['Commander depuis le QR code'])
    try {
      // Cadrage et hypothèse « à valider ».
      await expect
        .poll(async () => {
          const c = (await apiGetProduct(product.id)).conops
          return [c.problem, c.hypotheses?.[0]?.code, (c.aiPending ?? []).filter((k: string) => !k.startsWith('target:')).length]
        }, { timeout: 5000 })
        .toEqual(['Aux heures de pointe, le client attend plus de 10 minutes pour commander.', 'HYP-001', 2])
      await bar.getByRole('button', { name: /✨ À valider/ }).click()
      await expect(bar.locator('.ai-queue [data-queue^="hypothesis:"]')).toContainText('HYP-001 — hypothèse')
      await expect(bar.locator(`.ai-queue [data-queue="target:${created.id}"]`)).toBeVisible()
    } finally {
      await apiDeleteProject(created.id)
    }
  } finally {
    await apiDeleteProduct(product.id)
  }
})
