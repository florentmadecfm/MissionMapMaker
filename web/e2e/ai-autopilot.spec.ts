import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProject, gotoHome, openProduct, uniqueName } from './helpers.js'

// Lot G4 de l'audit « simplifier, automatiser, favoriser l'IA » : « Tout
// préparer par l'IA » enchaîne Cible → scénarios → revue → champs →
// relecture (IA simulée) ; tout arrive dans la file « À valider ».
test('« Tout préparer par l’IA » puis file « À valider » : voir, rejeter, valider groupe par groupe', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-autopilote'))
  const missionName = uniqueName('e2e-mission-autopilote')
  const mission = await apiCreateProject(missionName)
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string, order: number) => ({
    id, name, actorId, phaseId: 'ph1', order, column: order, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [],
  })
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors: [actor('client', 'Client'), actor('serveur', 'Serveur')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [activity('a1', 'Appeler le serveur', 'client', 0), activity('a2', 'Noter la commande', 'serveur', 1)],
    interactions: [{ id: 'i1', fromActivityId: 'a1', toActivityId: 'a2', information: 'Commande orale' }],
  })
  const calls: string[] = []
  await page.route('**/api/propose-target', (route) => {
    calls.push('target')
    return route.fulfill({
      json: {
        activities: [
          { name: 'Commander depuis le QR code', actor: 'Client', phase: 'Commande', from: 'a1', version: 'V1' },
          { name: 'Recevoir la commande', actor: 'Serveur', phase: 'Commande', from: 'a2', version: 'V1' },
        ],
        interactions: [{ from: 'Commander depuis le QR code', to: 'Recevoir la commande', information: 'Commande' }],
      },
    })
  })
  await page.route('**/api/generate-conops-scenarios', (route) => {
    // Lot I2 : la case manquante de la grille (focus) est demandée à part.
    const focus = (route.request().postDataJSON() as { focus?: { kind: string } }).focus
    calls.push(focus ? `coverage:${focus.kind}` : 'scenarios')
    if (focus) return route.fulfill({ json: [{ title: focus.kind === 'failure' ? 'Wifi en panne au service' : 'Commande à table', kind: focus.kind, mission: missionName, steps: [], needs: [] }] })
    return route.fulfill({ json: [{ title: 'Commande à l’heure de pointe', kind: 'load', mission: missionName, trigger: '30 tables en 10 minutes', steps: [], needs: [] }] })
  })
  await page.route('**/api/review-conops', (route) => {
    calls.push('review')
    return route.fulfill({ json: [{ title: 'Aucun repli sans réseau', challenge: 'SCN-001 suppose le réseau.', category: 'failure' }] })
  })
  await page.route('**/api/draft-conops-fields', (route) => {
    const body = route.request().postDataJSON() as { fields: { key: string; list?: boolean }[] }
    // Lot H3 : la même génération rédige les fiches de scénario (scn:…), les rôles (role:…) et les champs.
    calls.push(body.fields[0].key.startsWith('scn:') ? 'details' : body.fields[0].key.startsWith('role:') ? 'roles' : 'fields')
    return route.fulfill({ json: body.fields.map((f) => (f.list ? { key: f.key, items: [`${f.key} proposé`] } : { key: f.key, text: `${f.key} proposé par l’IA.` })) })
  })
  await page.route('**/api/generate-kpi-suggestions', (route) => {
    calls.push('kpis')
    return route.fulfill({ json: [{ name: 'Attente avant de commander', unit: 'min', baseline: '12' }] })
  })
  await page.route('**/api/proofread-conops', (route) => {
    calls.push('proofread')
    return route.fulfill({ json: [{ section: 'mission', category: 'vague', remark: 'Seuil manquant.' }] })
  })
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    const bar = page.locator('.ai-bar')
    await bar.getByRole('button', { name: '✨ Tout préparer par l’IA' }).click()
    const progress = bar.locator('.ai-bar-progress')
    for (const stage of ['target', 'scenarios', 'coverage', 'details', 'review', 'roles', 'kpis', 'fields', 'proofread'])
      await expect(progress.locator(`[data-stage="${stage}"]`)).toHaveClass(/ai-stage-done/)
    // Rôles et mesures d'efficacité partent en même temps (lot H5), comme
    // les cases manquantes de la grille (lot I2) : ordre libre entre eux.
    expect([...calls.slice(0, 2), ...calls.slice(2, 4).sort(), ...calls.slice(4, 6), ...calls.slice(6, 8).sort(), ...calls.slice(8)]).toEqual([
      'target',
      'scenarios',
      'coverage:failure',
      'coverage:nominal',
      'details',
      'review',
      'kpis',
      'roles',
      'fields',
      'proofread',
    ])
    await expect(bar.getByRole('button', { name: '1 objection à trancher' })).toBeVisible()
    await expect(bar.getByRole('button', { name: '1 remarque du relecteur IA' })).toBeVisible()
    await expect.poll(async () => ((await apiGetProject(mission.id)).target?.activities ?? []).map((a: { id: string }) => a.id), { timeout: 5000 }).toEqual(['a1', 'a2'])

    // File « À valider » : la Cible, le scénario, les champs.
    await bar.getByRole('button', { name: /✨ À valider \(\d+\)/ }).click()
    const queue = bar.locator('.ai-queue')
    // Lot H2 : la file se relit groupe par groupe, sans « Tout valider ».
    await expect(queue.getByRole('button', { name: /Tout valider/ })).toHaveCount(0)
    for (const group of ['Cibles des missions', 'Scénarios opérationnels', '§7 Soutien']) await queue.locator('.ai-queue-group-toggle', { hasText: group }).click()
    await expect(queue.locator(`[data-queue="target:${mission.id}"]`)).toContainText(`Cible de « ${missionName} »`)
    await expect(queue.locator('[data-queue^="scenario:"]')).toHaveCount(3)
    await expect(queue.locator('[data-queue^="scenario:"]', { hasText: 'Commande à l’heure de pointe' })).toBeVisible()
    // « Voir » mène à l'étape où la proposition se relit.
    await queue.locator('[data-queue="field:training"]').getByRole('button', { name: 'Voir' }).click()
    await expect(page.locator('.journey-nav button.active')).toContainText('Rédiger')
    // Rejeter un champ le vide.
    await queue.locator('[data-queue="field:retirement"]').getByRole('button', { name: 'Rejeter' }).click()
    await expect(queue.locator('[data-queue="field:retirement"]')).toHaveCount(0)
    // Chaque groupe, ouvert et relu, se valide d'un coup.
    while ((await queue.locator('.ai-queue-group').count()) > 0) {
      const group = queue.locator('.ai-queue-group').first()
      const toggle = group.locator('.ai-queue-group-toggle')
      if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
      const all = group.locator('.ai-queue-group-accept')
      if ((await all.count()) > 0) await all.click()
      else await group.getByRole('button', { name: 'Valider', exact: true }).click()
    }
    await expect(bar.getByRole('button', { name: '✨ À valider (0)' })).toBeVisible()
    await expect
      .poll(async () => {
        const c = (await apiGetProduct(product.id)).conops
        return [c.aiPending ?? [], c.retirement ?? '', c.training]
      }, { timeout: 5000 })
      .toEqual([[], '', 'training proposé par l’IA.'])
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
