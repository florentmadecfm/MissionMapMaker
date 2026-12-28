import { expect, test } from '@playwright/test'
import { API_BASE, apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiSaveProject, gotoHome, openProduct, uniqueName } from './helpers.js'
import { apiClearLlm, apiConfigureLlm, startFakeLlm, type FakeLlmHandler } from './fakeLlm.js'

// Lot H1 de l'audit « mission CONOPS » : une panne de l'IA pendant la
// préparation ne laisse pas de mission orpheline, l'étape se réessaie
// seule, et une mission déjà là est complétée au lieu d'être recréée —
// à travers le vrai serveur, branché sur le faux fournisseur.
test('panne pendant les cartes : message lisible, aucune mission orpheline ni en double, « Réessayer » rattrape la mission', async ({ page }) => {
  const existingName = uniqueName('Servir un client')
  const newName = uniqueName('Encaisser')
  let failMaps = true
  const handler: FakeLlmHandler = (tool, input, raw) => {
    switch (tool) {
      case 'read_brief':
        return {
          problem: 'Les commandes se perdent entre la salle et la cuisine.',
          hypotheses: [],
          missions: [
            { name: existingName.toUpperCase(), description: 'Le serveur note la commande.', painPoints: [{ activity: 'noter la commande', text: 'Commande mal relue' }] },
            { name: newName, description: 'PANNE-ADDITION Le client demande l’addition puis paie au comptoir.' },
          ],
        }
      case 'extract_process':
        if (failMaps && raw.includes('PANNE-ADDITION')) throw new Error('panne simulée')
        return {
          actors: [{ name: 'Client' }],
          phases: [{ name: 'Paiement', order: 1 }],
          activities: [{ name: 'Payer au comptoir', actorName: 'Client', phaseName: 'Paiement' }],
          interactions: [],
        }
      case 'propose_target':
        return { activities: [{ name: `Payer à table (${input.mission.name})`, actor: 'Client', phase: input.mission.activities[0].phase }], interactions: [] }
      case 'propose_conops_scenarios':
        return { scenarios: [] }
      case 'challenge_conops':
        return { challenges: [] }
      case 'draft_conops_fields':
        return { fields: [] }
      case 'proofread_conops':
        return { remarks: [] }
      case 'suggest_product_kpis':
        return { kpis: [] }
    }
    throw new Error(`outil inattendu : ${tool}`)
  }
  const llm = await startFakeLlm(handler)
  await apiConfigureLlm(llm.url)
  const product = await apiCreateProduct(uniqueName('e2e-produit-panne'))
  const existing = await apiCreateProject(existingName)
  await apiSaveProject({
    ...existing,
    productId: product.id,
    actors: [{ id: 'a1', name: 'Serveur', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'x1', name: 'Noter la commande', actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  })
  const missionsNamed = async (name: string) =>
    ((await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; name: string; productId?: string }>).filter((m) => m.name === name)
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    const bar = page.locator('.ai-bar')
    await bar.getByRole('button', { name: '✨ Partir d’un brief' }).click()
    await bar.getByLabel('Brief', { exact: true }).fill('Compte rendu : les commandes se perdent, l’addition est lente.')
    await bar.getByRole('button', { name: '✨ Préparer le CONOPS' }).click()
    const maps = bar.locator('.ai-bar-progress [data-stage="maps"]')
    await expect(maps).toHaveClass(/ai-stage-error/, { timeout: 15000 })
    await expect(maps).toContainText(`1 mission existante complétée ; pas de carte pour « ${newName} » : Le fournisseur d’IA n’a pas répondu correctement : réessayez.`)
    await expect(bar.locator('[data-stage="proofread"]')).toHaveClass(/ai-stage-done/)

    // Rien d'orphelin, rien en double ; l'irritant est placé sur la carte existante.
    expect(await missionsNamed(newName)).toEqual([])
    expect((await missionsNamed(existingName)).length).toBe(1)
    const kept = (await (await page.request.get(`${API_BASE}/projects/${existing.id}`)).json()) as { activities: { name: string; painPoints: { text: string }[] }[] }
    expect(kept.activities.map((a) => [a.name, a.painPoints.map((p) => p.text)])).toEqual([['Noter la commande', ['Commande mal relue']]])

    // Le fournisseur revient : « Réessayer » dessine la carte manquante,
    // rattache la mission, puis reprend la suite (sa Cible).
    failMaps = false
    await maps.getByRole('button', { name: 'Réessayer' }).click()
    await expect(maps).toHaveClass(/ai-stage-done/, { timeout: 15000 })
    await expect(maps).toContainText('1 carte dessinée')
    await expect(bar.locator('[data-stage="target"]')).toContainText('Cible')
    await expect.poll(async () => (await missionsNamed(newName)).map((m) => m.productId)).toEqual([product.id])
    expect((await missionsNamed(existingName)).length).toBe(1)
  } finally {
    await apiClearLlm()
    await llm.close()
    for (const m of await missionsNamed(newName)) await apiDeleteProject(m.id)
    await apiDeleteProject(existing.id)
    await apiDeleteProduct(product.id)
  }
})
