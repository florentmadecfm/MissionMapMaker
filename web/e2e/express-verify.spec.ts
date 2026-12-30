import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProduct, apiSaveProject, gotoHome, uniqueName } from './helpers.js'

// Lot H3 de l'audit « mission CONOPS » : ce que l'IA ne tranche pas se règle
// dans l'écran « Vérifier » du mode Express, sans passer par le mode
// Expert — objection tranchée avec sa raison, mesure d'efficacité chiffrée,
// rôle d'acteur décrit, proposition corrigée sur place ; lot I1 : décideur
// d'un scénario choisi parmi les acteurs de sa mission.
test('Vérifier : trancher, chiffrer, décrire, corriger, combler un trou, traiter un commentaire, faire approuver — sans le mode Expert', async ({ page }) => {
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
      hypotheses: [{ id: 'h1', code: 'HYP-001', text: 'Les clients ont un téléphone dans [à préciser] cas sur 10.', status: 'to_check' }],
      comments: [{ id: 'cm1', sectionId: 'mission', author: 'Relecteur IA', text: 'Clarté — « rapidement » n’est pas mesurable.' }],
      // Lot I1 : un décideur qui n'est pas un acteur de la mission.
      scenarios: [{ id: 's1', code: 'SCN-001', title: 'Coup de feu', kind: 'load', missionId: mission.id, steps: [], needs: [], specificationIds: [], decisionPoint: { who: 'Chef de cuisine' } }],
      aiPending: ['field:problem', 'kpi:k1'],
    },
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    const verify = page.locator('[data-express="verifier"]')
    const missing = verify.locator('.express-missing')
    for (const id of ['review', 'moe', 'actors', 'decisionMakers', 'aiReviewed', 'aiHoles', 'comments', 'reviewApproved']) await expect(missing.locator(`[data-check="${id}"]`)).toBeVisible()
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
    // Lot K2 : la ligne reste pendant la saisie ; le panneau dit que c'est réglé.
    await expect(moe.getByRole('heading', { name: 'Mesures d’efficacité à chiffrer ✓' })).toBeVisible()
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

    // Lot I1 : le décideur se choisit parmi les acteurs de la mission.
    const deciders = verify.getByRole('region', { name: 'Décideurs des scénarios' })
    await expect(deciders).toContainText('« Chef de cuisine » n’a aucune activité dans')
    // Seuls les acteurs qui agissent dans la mission se proposent (le
    // client n'y a aucune activité).
    await expect(deciders.getByLabel('Qui décide — SCN-001').locator('option')).toHaveText(['Choisir un acteur qui agit dans la mission…', 'Serveur'])
    await missing.locator('[data-check="decisionMakers"]').getByRole('button', { name: 'Régler ci-dessous' }).click()
    await expect(deciders.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    await deciders.getByLabel('Qui décide — SCN-001').selectOption('Serveur')
    await deciders.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(deciders).toHaveCount(0)
    await expect(missing.locator('[data-check="decisionMakers"]')).toHaveCount(0)

    // La proposition de l'IA (avec un trou) se corrige dans la file.
    await verify.locator('.ai-queue-group-toggle', { hasText: '§1' }).click()
    const item = verify.locator('[data-queue="field:problem"]')
    await item.getByRole('button', { name: 'Corriger' }).click()
    await item.getByRole('textbox').fill('Aux heures de pointe, le client attend 12 minutes avant de commander.')
    await item.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(item).toHaveCount(0)
    await expect(missing.locator('[data-check="aiReviewed"]')).toHaveCount(0)
    // Le trou de l'hypothèse (déjà validée) reste à combler.
    await expect(missing.locator('[data-check="aiHoles"]')).toBeVisible()

    // Mesure finale des lots H : un trou dans un texte déjà validé se comble
    // ici, un commentaire se traite ici, la relecture et la validation aussi.
    const holes = verify.getByRole('region', { name: 'Trous à combler' })
    const hole = holes.getByLabel('Trou — HYP-001 — hypothèse')
    await expect(holes.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    await hole.fill('Les clients ont un téléphone dans 9 cas sur 10.')
    await holes.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(holes).toHaveCount(0)
    await expect(missing.locator('[data-check="aiHoles"]')).toHaveCount(0)

    const comments = verify.getByRole('region', { name: 'Commentaires en suspens' })
    await expect(comments).toContainText('Relecteur IA — §1')
    await comments.getByRole('button', { name: 'Marquer comme traité' }).click()
    await expect(comments).toHaveCount(0)
    await expect(missing.locator('[data-check="comments"]')).toHaveCount(0)

    const approval = verify.getByRole('region', { name: 'Relecture et validation' })
    await approval.getByLabel('Relecteur — Exploitant').fill('M. Martin, gérant')
    await approval.getByRole('button', { name: 'Soumettre en relecture' }).click()
    await approval.locator('tr[data-role="exploitant"]').getByRole('button', { name: 'Approuve' }).click()
    await expect(missing.locator('[data-check="reviewApproved"]')).toHaveCount(0)

    await expect
      .poll(async () => {
        const saved = await apiGetProduct(created.id)
        return [saved.conops.challenges[0].status, saved.kpis[0].target, saved.conops.problem, saved.conops.aiPending ?? [], saved.conops.hypotheses[0].text, saved.conops.comments[0].resolved, saved.conops.scenarios[0].decisionPoint.who]
      }, { timeout: 5000 })
      .toEqual(['risk', '3', 'Aux heures de pointe, le client attend 12 minutes avant de commander.', [], 'Les clients ont un téléphone dans 9 cas sur 10.', true, 'Serveur'])
    await expect(page.locator('.journey-nav')).toHaveCount(0)
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(created.id)
  }
})
