import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiSaveProduct, apiSaveProject, gotoHome, uniqueName } from './helpers.js'

// Lot K1 du 2e audit qualité du CONOPS : ce qui sortait faux dans le
// document se répare dans « Vérifier » — une étape dont l'activité a quitté
// la carte (« ? : … » dans le Word), un décideur qui n'intervient à aucune
// étape de son scénario.
test('Vérifier : retirer les étapes sans activité, donner son étape au décideur', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-reparations'))
  const mission = await apiCreateProject(uniqueName('Servir un client'))
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: 'Rôle décrit.', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string) => ({ id, name, actorId, phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] })
  const variant = {
    actors: [actor('a1', 'Client'), actor('a2', 'Serveur'), actor('a3', 'Chef de salle')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    interactions: [],
  }
  await apiSaveProject({
    ...mission,
    productId: created.id,
    ...variant,
    activities: [activity('x1', 'Appeler le serveur', 'a1'), activity('x2', 'Noter la commande', 'a2'), activity('x3', 'Arbitrer les tables', 'a3')],
    target: { label: 'Cible', ...variant, activities: [activity('t1', 'Commander depuis le QR code', 'a1'), activity('t2', 'Servir la commande', 'a2'), activity('t3', 'Arbitrer les tables', 'a3')] },
  })
  const product = await apiGetProduct(created.id)
  await apiSaveProduct({
    ...product,
    conops: {
      ...product.conops,
      scenarios: [
        {
          id: 's1',
          code: 'SCN-001',
          title: 'Commander seul',
          kind: 'nominal',
          missionId: mission.id,
          // « t-supprimee » : activité retirée de la carte depuis.
          steps: [
            { id: 'st1', activityId: 't1' },
            { id: 'st2', activityId: 't-supprimee' },
            { id: 'st3', activityId: 't2' },
          ],
          // Le chef de salle agit dans la mission, mais à aucune étape ici.
          decisionPoint: { who: 'Chef de salle', when: 'quand la salle est pleine' },
          needs: [],
          specificationIds: [],
        },
      ],
    },
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    const verify = page.locator('[data-express="verifier"]')
    const missing = verify.locator('.express-missing')
    await expect(missing.locator('[data-check="orphanSteps"]')).toBeVisible()

    // Étape sans activité : retirée d'un clic.
    const orphans = verify.getByRole('region', { name: 'Étapes sans activité' })
    await expect(orphans).toContainText('SCN-001 « Commander seul » — 1 étape')
    await orphans.getByRole('button', { name: 'Retirer ces étapes' }).click()
    await expect(orphans).toHaveCount(0)
    await expect(missing.locator('[data-check="orphanSteps"]')).toHaveCount(0)

    // Décideur absent des étapes : on lui ajoute son étape.
    const deciders = verify.getByRole('region', { name: 'Décideurs des scénarios' })
    await expect(deciders.locator('[data-decider-absent="SCN-001"]')).toContainText('« Chef de salle » décide mais n’intervient à aucune étape du scénario')
    await deciders.getByLabel('Décision sans étape — SCN-001').selectOption({ label: 'Arbitrer les tables' })
    await deciders.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(deciders).toHaveCount(0)
    await expect
      .poll(async () => (await apiGetProduct(created.id)).conops.scenarios[0].steps.map((st: { activityId?: string }) => st.activityId), { timeout: 5000 })
      .toEqual(['t1', 't2', 't3'])
  } finally {
    await apiDeleteProject(mission.id).catch(() => {})
    await apiDeleteProduct(created.id).catch(() => {})
  }
})

// Lot K2 : une cible égale au départ se signale ; la ligne reste à l'écran
// pendant qu'on tape la nouvelle cible (elle disparaissait au premier
// chiffre).
test('Vérifier : une cible de mesure égale au départ se corrige en tapant', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-kpi'))
  const product = await apiGetProduct(created.id)
  await apiSaveProduct({ ...product, kpis: [{ id: 'k1', name: 'Attente avant de commander', unit: 'min', baseline: '12', target: '12' }] })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    await page.getByRole('tab', { name: /Vérifier/ }).click()
    const verify = page.locator('[data-express="verifier"]')
    const moe = verify.getByRole('region', { name: 'Mesures d’efficacité' })
    await expect(moe.locator('[data-kpi="Attente avant de commander"]')).toHaveAttribute('data-kpi-problem', 'same')
    await expect(moe).toContainText('égale au départ : aucun effet mesuré')
    const target = moe.getByLabel('Cible — Attente avant de commander')
    await target.clear()
    await target.pressSequentially('3', { delay: 50 })
    await expect(target).toBeVisible()
    await target.pressSequentially('0', { delay: 50 })
    await expect(target).toHaveValue('30')
    await target.fill('3')
    await expect(moe.locator('[data-kpi="Attente avant de commander"]')).toHaveAttribute('data-kpi-problem', 'ok')
    await expect(moe.getByRole('heading', { name: 'Mesures d’efficacité à chiffrer ✓' })).toBeVisible()
    await expect.poll(async () => (await apiGetProduct(created.id)).kpis[0].target, { timeout: 5000 }).toBe('3')
  } finally {
    await apiDeleteProduct(created.id).catch(() => {})
  }
})

// Lot K4 : une fiche sans « ce qui est décidé » se complète par l'IA depuis
// Vérifier, sans passer par le mode Expert.
test('Vérifier : une fiche incomplète se complète par l’IA', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-fiches'))
  const mission = await apiCreateProject(uniqueName('Servir un client'))
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: 'Rôle décrit.', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string) => ({ id, name, actorId, phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] })
  const variant = { actors: [actor('a1', 'Client'), actor('a2', 'Serveur')], phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }], interactions: [] }
  await apiSaveProject({
    ...mission,
    productId: created.id,
    ...variant,
    activities: [activity('x1', 'Appeler le serveur', 'a1')],
    target: { label: 'Cible', ...variant, activities: [activity('t1', 'Commander depuis le QR code', 'a1'), activity('t2', 'Servir la commande', 'a2')] },
  })
  const product = await apiGetProduct(created.id)
  await apiSaveProduct({
    ...product,
    conops: {
      ...product.conops,
      scenarios: [
        {
          id: 's1',
          code: 'SCN-001',
          title: 'Commander seul',
          kind: 'nominal',
          missionId: mission.id,
          trigger: 'Le client s’assoit.',
          steps: [{ id: 'st1', activityId: 't1' }, { id: 'st2', activityId: 't2' }],
          decisionPoint: { who: 'Serveur', when: 'à la réception de la commande' },
          outcome: 'La commande est servie.',
          successCriterion: 'Servie en moins de 15 minutes.',
          needs: [],
          specificationIds: [],
        },
      ],
    },
  })
  const asked: string[][] = []
  await page.route('**/api/draft-conops-fields', (route) => {
    const body = route.request().postDataJSON() as { fields: { key: string }[] }
    asked.push(body.fields.map((f) => f.key))
    return route.fulfill({ json: body.fields.map((f) => ({ key: f.key, text: 'de servir d’abord les tables pressées' })) })
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    const verify = page.locator('[data-express="verifier"]')
    const sheets = verify.getByRole('region', { name: 'Fiches incomplètes' })
    await expect(sheets).toContainText('SCN-001 « Commander seul » — manque : ce qui est décidé')
    await sheets.getByRole('button', { name: '✨ Compléter les fiches par l’IA' }).click()
    await expect(sheets).toHaveCount(0)
    expect(asked).toEqual([['scn:s1:decisionWhat']])
    await expect.poll(async () => (await apiGetProduct(created.id)).conops.scenarios[0].decisionPoint.what, { timeout: 5000 }).toBe('de servir d’abord les tables pressées')
  } finally {
    await apiDeleteProject(mission.id).catch(() => {})
    await apiDeleteProduct(created.id).catch(() => {})
  }
})
