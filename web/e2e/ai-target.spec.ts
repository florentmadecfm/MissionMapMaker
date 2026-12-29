import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProject, gotoHome, openProduct, uniqueName } from './helpers.js'

// Lot G2 de l'audit « simplifier, automatiser, favoriser l'IA » : la Cible
// d'une mission proposée par l'IA (réponse simulée) depuis Cartographier —
// enregistrée sur la mission, marquée « à relire » sur le produit jusqu'à
// « Valider la Cible ».
test('Cible proposée par l’IA : enregistrée, à relire, puis validée', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-cible-ia'))
  const missionName = uniqueName('e2e-mission-cible-ia')
  const mission = await apiCreateProject(missionName)
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string, order: number, painPoints: { id: string; text: string }[] = []) => ({
    id, name, actorId, phaseId: 'ph1', order, column: order, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints, kpiLinks: [],
  })
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors: [actor('client', 'Client'), actor('serveur', 'Serveur')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      activity('a1', 'Appeler le serveur', 'client', 0),
      activity('a2', 'Noter la commande sur un carnet', 'serveur', 1, [{ id: 'pp1', text: 'Commande mal relue en cuisine' }]),
    ],
    interactions: [{ id: 'i1', fromActivityId: 'a1', toActivityId: 'a2', information: 'Commande orale' }],
  })
  let sent: { mission: { activities: { ref: string; painPoints?: string[] }[] } } | null = null
  await page.route('**/api/propose-target', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({
      json: {
        activities: [
          { name: 'Commander depuis le QR code', actor: 'Client', phase: 'Commande', from: 'a1', version: 'V1' },
          { name: 'Recevoir la commande en cuisine', actor: 'Cuisine', phase: 'Commande', version: 'V1' },
        ],
        interactions: [{ from: 'Commander depuis le QR code', to: 'Recevoir la commande en cuisine', information: 'Commande' }],
        newActors: [{ name: 'Cuisine', kind: 'person' }],
        summary: 'Le serveur ne note plus les commandes : elles arrivent en cuisine.',
      },
    })
  })
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    await page.locator('.journey-nav button', { hasText: 'Cartographier' }).click()
    await page.getByRole('button', { name: `✨ Proposer la Cible de « ${missionName} » (IA)` }).click()

    const banner = page.locator(`[data-ai-target="${mission.id}"]`)
    await expect(banner).toContainText(`La Cible de « ${missionName} » a été proposée par l’IA`)
    await expect(banner).toContainText('Le serveur ne note plus les commandes')
    expect(sent!.mission.activities.find((a) => a.ref === 'a2')?.painPoints).toEqual(['Commande mal relue en cuisine'])
    await expect
      .poll(async () => {
        const t = (await apiGetProject(mission.id)).target
        return t ? [t.activities.map((a: { id: string; name: string }) => `${a.id === 'a1' ? 'a1' : 'neuf'}:${a.name}`), t.actors.length, t.interactions.length] : null
      }, { timeout: 5000 })
      .toEqual([['a1:Commander depuis le QR code', 'neuf:Recevoir la commande en cuisine'], 3, 1])
    // La version « V1 » proposée est créée sur le produit, la Cible marquée à relire.
    await expect
      .poll(async () => {
        const p = await apiGetProduct(product.id)
        return [p.versions.map((v: { name: string }) => v.name), p.conops.aiPending]
      }, { timeout: 5000 })
      .toEqual([['V1'], [`target:${mission.id}`]])

    await banner.getByRole('button', { name: 'Valider la Cible' }).click()
    await expect(banner).toHaveCount(0)
    await expect.poll(async () => (await apiGetProduct(product.id)).conops.aiPending ?? [], { timeout: 5000 }).toEqual([])
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
