import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProject,
  apiSaveProduct,
  apiSaveProject,
  gotoHome,
  missionSubTab,
  nameInput,
  openMission,
  openProduct,
  uniqueName,
} from './helpers.js'

// Lot A de l'audit : les défauts d'enchaînement trouvés en usage réel
// (Cible créée mais invisible dans Scénariser, lien d'Exiger défait par la
// sauvegarde de la mission ouverte) venaient de copies des missions
// chargées séparément. Ces parcours de nouvel utilisateur les rejouent
// d'un bout à l'autre, sans jamais recharger la page.

test('nouvel utilisateur : produit vide → première mission → Cible → scénario → revue → document, sans recharger', async ({ page }) => {
  const productName = uniqueName('e2e-nouvel-utilisateur')
  const missionName = uniqueName('e2e-premiere-mission')
  const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()

  try {
    await gotoHome(page)
    await page.getByLabel('Nom du nouveau produit').fill(productName)
    await page.getByRole('button', { name: 'Créer', exact: true }).click()
    await expect(page.locator('.product-name-input')).toHaveValue(productName)

    // Produit vide : Scénariser dit ce qui manque et où le faire.
    await step('Scénariser')
    await expect(page.locator('.scenarios-empty-hint')).toContainText('pas encore de mission')

    // Première mission, créée et décrite dans Cartographier.
    await page.locator('.scenarios-empty-hint').getByRole('button', { name: 'Aller à l’étape 2, Cartographier' }).click()
    const form = page.locator('.carto-new-mission-form')
    await form.getByLabel('Nom de la nouvelle mission').fill(missionName)
    await form.getByRole('button', { name: 'Créer la mission' }).click()
    await expect(page.locator('.carto-mission-tabs [role="tab"][aria-selected="true"]')).toHaveText(missionName)
    await missionSubTab(page, 'Édition')
    await page.getByRole('button', { name: '+ Ajouter un persona' }).click()
    await nameInput(page, 'Personas').fill('Client')
    await page.getByRole('button', { name: '+ Ajouter une phase' }).click()
    await nameInput(page, 'Phases').fill('Commande')
    await page.getByRole('button', { name: '+ Ajouter une activité' }).click()
    await nameInput(page, 'Activités').fill('Commander à table')

    // Pas encore de Cible : Scénariser le dit, avec la carte saisie.
    await step('Scénariser')
    await expect(page.locator('.target-prereq')).toContainText('aucune mission n’en a encore')

    // Cible créée dans Cartographier…
    await step('Cartographier')
    await page.locator('.journey-workspace').getByRole('button', { name: '+ Créer la cible' }).click()
    await expect(page.locator('.journey-workspace').getByRole('radio', { name: 'Cible' })).toBeChecked()

    // … aussitôt visible dans Scénariser : le nominal se déroule sur elle.
    await step('Scénariser')
    const scenarios = page.locator('.conops-scenarios')
    await expect(page.locator('.scenarios-empty-hint, .target-prereq')).toHaveCount(0)
    await scenarios.getByRole('button', { name: `+ Nominal depuis « ${missionName} »` }).click()
    await expect(scenarios.locator('article[data-scenario="SCN-001"] .conops-step')).toHaveCount(1)
    await expect(scenarios.locator('article[data-scenario="SCN-001"] .conops-step')).toContainText('Commander à table')

    // Éprouver : la revue contradictoire porte sur ce scénario (réponse IA
    // simulée), l'objection se tranche.
    await page.route('**/api/review-conops', (route) =>
      route.fulfill({ json: [{ title: 'Aucun repli si le réseau tombe', challenge: 'SCN-001 suppose le réseau.', category: 'failure', target: 'SCN-001' }] }),
    )
    await step('Éprouver')
    const review = page.locator('.conops-review')
    await review.getByRole('button', { name: 'Lancer la revue contradictoire (IA)' }).click()
    await expect(review.locator('[data-challenge="OBJ-001"]')).toBeVisible()

    // Rédiger : le document reprend la mission, sa Cible et le scénario.
    await step('Rédiger')
    const conops = page.locator('.conops')
    await conops.locator('.redige-toc [data-toc="scenarios"]').click()
    await expect(conops.locator('[data-section="scenarios"]')).toContainText('SCN-001')
    await expect(conops.locator('[data-section="scenarios"]')).toContainText('Commander à table')
  } finally {
    const projects = (await (await page.request.get('http://localhost:8080/api/projects')).json()) as Array<{ id: string; name: string }>
    const products = (await (await page.request.get('http://localhost:8080/api/products')).json()) as Array<{ id: string; name: string }>
    const projectId = projects.find((s) => s.name === missionName)?.id
    const productId = products.find((p) => p.name === productName)?.id
    if (projectId) await apiDeleteProject(projectId)
    if (productId) await apiDeleteProduct(productId)
  }
})

test('Exiger : un lien posé sur la mission ouverte survit à sa sauvegarde automatique', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-lien-ouvert'))
  await apiSaveProduct({
    ...product,
    specifications: [{ id: 'spec1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Le système doit permettre de commander à table.', status: 'draft', priority: 'must' }],
  })
  const missionName = uniqueName('e2e-mission-lien-ouvert')
  const mission = await apiCreateProject(missionName)
  const base = {
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    interactions: [],
    activities: [
      {
        id: 'act1', name: 'Commander', actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0,
        description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [],
      },
    ],
  }
  await apiSaveProject({ ...mission, ...base, productId: product.id, target: { label: 'Cible', ...base } })
  const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()

  try {
    // La mission s'ouvre dans l'espace de travail du parcours (sur sa Cible).
    await openMission(page, missionName)
    await expect(page.locator('.journey-workspace').getByRole('radio', { name: 'Cible' })).toBeChecked()

    // Exiger : l'activité de la mission ouverte est reliée à SSS-001.
    await step('Exiger')
    const card = page.locator('.spec-card[data-trace-id="spec1"]')
    const select = card.getByLabel('Relier une activité')
    const value = await select.locator('option', { hasText: 'Commander' }).getAttribute('value')
    await select.selectOption(value ?? '')
    await expect(card.getByRole('button', { name: 'Délier Commander' })).toBeVisible()

    // Retour à la carte : une modification de la mission, enregistrée
    // automatiquement, n'efface pas le lien posé depuis Exiger.
    await step('Cartographier')
    await missionSubTab(page, 'Édition')
    await nameInput(page, 'Activités').fill('Commander à table')
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities[0].name, { timeout: 5000 })
      .toBe('Commander à table')
    expect((await apiGetProject(mission.id)).target.activities[0].traceLinks).toEqual(['spec1'])
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})

// Lot B : la Cible reste l'ancrage des scénarios, mais son absence ne
// bloque plus rien — chaque étape dit ce qui manque et la crée sur place.
test('sans Cible : Rédiger, Éprouver et Scénariser expliquent et proposent de la créer sur place', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-sans-cible'))
  const missionName = uniqueName('e2e-mission-sans-cible')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    interactions: [],
    activities: [
      {
        id: 'act1', name: 'Commander', actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0,
        description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [],
      },
    ],
  })
  const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()

  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })

    // Rédiger : les bonnes pratiques qui portent sur la Cible attendent.
    await step('Rédiger')
    await page.locator('.conops-checklist summary').click()
    await expect(page.locator('.conops-checklist li.after').first()).toContainText('à faire après la Cible')

    // Éprouver : on dit pourquoi la revue est grisée, et où la débloquer.
    await step('Éprouver')
    await expect(page.locator('.target-prereq')).toContainText('aucune n’en a encore')
    await expect(page.getByRole('button', { name: 'Lancer la revue contradictoire (IA)' })).toBeDisabled()
    await page.locator('.eprouver-why-disabled').getByRole('button', { name: 'Aller à l’étape 3, Scénariser' }).click()

    // Scénariser : un scénario s'écrit déjà ; sa fiche dit qu'il n'est
    // pas relié à une carte et crée la Cible sur place.
    await expect(page.locator('.journey-nav button.active')).toContainText('Scénariser')
    await page.getByRole('button', { name: '+ Nouveau scénario' }).click()
    const sheet = page.locator('article.scenario-page')
    await expect(sheet.locator('.target-prereq')).toContainText('pas encore relié à une carte')
    await sheet.getByRole('button', { name: `Créer la Cible de « ${missionName} »` }).click()
    await expect(sheet.locator('.target-prereq')).toHaveCount(0)
    await expect.poll(async () => (await apiGetProject(mission.id)).target?.activities?.[0]?.name, { timeout: 5000 }).toBe('Commander')

    // La vue d'ensemble propose maintenant le nominal depuis la Cible.
    await sheet.getByRole('button', { name: '← Tous les scénarios' }).click()
    await expect(page.locator('.target-prereq')).toHaveCount(0)
    await expect(page.getByRole('button', { name: `+ Nominal depuis « ${missionName} »` })).toBeVisible()
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
