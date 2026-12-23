import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiGetProject,
  apiSaveProduct,
  apiSaveProject,
  openMission,
  uniqueName,
} from './helpers.js'

// Convergence vers le parcours (demande utilisateur) : l'onglet
// « Spécifications et VV » de l'ancien écran Mission devient le sélecteur
// « Mission » d'Exiger. Même exigence qu'avant : seulement ce que trace la
// Cible de la mission (pas les exigences d'une autre mission du même
// produit), éditable, enregistré dans le PRODUIT sans effacer ce que le
// périmètre ne montre pas ; une exigence d'une autre mission se reprend
// et se relie à une activité (lien enregistré sur la mission).
test('Exiger, périmètre d’une mission : vue restreinte à sa Cible, éditable, enregistrée dans le produit', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-onglet-specs'))
  await apiSaveProduct({
    ...product,
    specifications: [
      { id: 'spec_m1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Exigence de la mission ouverte', status: 'draft', priority: 'must' },
      { id: 'spec_m2', code: 'SSS-002', type: 'StakeholderNeed', text: 'Exigence d’une autre mission', status: 'draft', priority: 'must' },
    ],
    userStories: [
      {
        id: 'us_m2', code: 'US-001', specificationId: 'spec_m2', title: 'Story de l’autre mission', asA: 'serveur', iWant: 'servir', soThat: 'aller vite',
        scenarios: [{ title: 'Nominal', edgeCase: false, given: ['a'], when: ['b'], then: ['c'] }], acceptanceCriteria: [], status: 'draft',
      },
    ],
    testScenarios: [
      { id: 't_m1', code: 'TC-001', title: 'Test de la mission ouverte', specificationId: 'spec_m1', steps: [], acceptanceCriteria: [], status: 'draft' },
    ],
  })
  const base = (actorId: string, actorName: string) => ({
    actors: [{ id: actorId, name: actorName, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    interactions: [],
  })
  const activity = (id: string, name: string, actorId: string, traceLinks: string[], order = 0) => ({
    id, name, actorId, phaseId: 'ph1', order, column: order, subRow: 0, offsetX: 0, offsetY: 0, description: '',
    userStories: [], traceLinks, painPoints: [], kpiLinks: [],
  })
  const missionName = uniqueName('e2e-mission-onglet-specs')
  const mission = await apiCreateProject(missionName)
  const otherName = uniqueName('e2e-mission-autre')
  const other = await apiCreateProject(otherName)
  await apiSaveProject({
    ...mission,
    ...base('a1', 'Client'),
    productId: product.id,
    activities: [activity('act1', 'Commander', 'a1', [])],
    target: {
      label: 'Cible',
      ...base('a1', 'Client'),
      activities: [activity('act1', 'Commander', 'a1', ['spec_m1']), activity('act2', 'Payer', 'a1', [], 1)],
    },
  })
  await apiSaveProject({
    ...other,
    ...base('a2', 'Serveur'),
    productId: product.id,
    activities: [],
    target: { label: 'Cible', ...base('a2', 'Serveur'), activities: [activity('act9', 'Servir', 'a2', ['spec_m2'])] },
  })

  try {
    await openMission(page, missionName)
    await page.locator('.journey-nav button', { hasText: 'Exiger' }).click()
    await page.getByLabel('Périmètre des exigences').selectOption({ label: missionName })
    const panel = page.locator('.journey-step-body, .products-screen').first()

    // Seulement ce que trace la Cible de cette mission.
    await expect(panel.locator('.tabs.subtabs button', { hasText: /^Spécifications$/ })).toHaveClass(/active/)
    await expect(panel.locator('[data-trace-id="spec_m1"]')).toBeVisible()
    await expect(panel.locator('[data-trace-id="spec_m2"]')).toHaveCount(0)
    await expect(panel.locator('[data-trace-id="spec_m1"] .trace-links')).toContainText('Commander — Client')
    await expect(panel.getByRole('button', { name: /Proposer les SSS.*\(1\)/ })).toBeEnabled()

    // Édition : texte de la SSS, puis une User Story ajoutée dans le périmètre.
    await panel.locator('[data-trace-id="spec_m1"] .spec-text').fill('Exigence révisée depuis la mission')
    await panel.locator('.tabs.subtabs button', { hasText: 'User Stories' }).click()
    await expect(panel.locator('.user-story-card')).toHaveCount(0)
    await panel.getByRole('button', { name: '+ Ajouter une User Story' }).click()
    await panel.locator('.user-story-card').getByLabel('Titre de la User Story').fill('Commander sans attendre')
    await page.waitForTimeout(1300) // sauvegarde automatique du produit

    let saved = await apiGetProduct(product.id)
    expect(saved.specifications.find((s: { id: string }) => s.id === 'spec_m1').text).toBe('Exigence révisée depuis la mission')
    // Rien de ce que le périmètre ne montre n'a été perdu.
    expect(saved.specifications.map((s: { id: string }) => s.id)).toEqual(['spec_m1', 'spec_m2'])
    expect(saved.userStories.map((us: { title: string; specificationId: string }) => [us.title, us.specificationId])).toEqual([
      ['Story de l’autre mission', 'spec_m2'],
      ['Commander sans attendre', 'spec_m1'],
    ])
    expect(saved.testScenarios.map((t: { id: string }) => t.id)).toEqual(['t_m1'])

    // Reprendre l'exigence d'une autre mission puis la relier à « Payer »
    // depuis sa carte : elle entre dans le périmètre, le lien est
    // enregistré sur la mission.
    await panel.locator('.tabs.subtabs button', { hasText: /^Spécifications$/ }).click()
    await panel.getByLabel('Reprendre une spécification du produit').selectOption({ label: 'SSS-002 — Exigence d’une autre mission' })
    const otherCard = panel.locator('[data-trace-id="spec_m2"]')
    await expect(otherCard).toBeVisible()
    await otherCard.getByLabel('Relier une activité').selectOption({ label: `Payer — Client (${missionName})` })
    await expect(otherCard.locator('.trace-links')).toContainText('Payer — Client')
    await expect(panel.locator('.spec-card')).toHaveCount(2)
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.find((a: { id: string }) => a.id === 'act2').traceLinks, {
        timeout: 5000,
      })
      .toEqual(['spec_m2'])

    // Délier depuis la carte.
    await otherCard.getByRole('button', { name: 'Délier Payer' }).click()
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.find((a: { id: string }) => a.id === 'act2').traceLinks, {
        timeout: 5000,
      })
      .toEqual([])

    // Génération sans clé API : la chaîne du shell explique l'échec.
    await panel.getByRole('button', { name: /Proposer les SSS/ }).click()
    await expect(page.locator('.spec-pipeline-status')).toContainText("aucune clé API n'est configurée", { timeout: 10000 })

    // Suppression d'une SSS dans le périmètre : retirée du produit et des
    // liens de la mission.
    await panel.locator('[data-trace-id="spec_m1"]').getByRole('button', { name: 'supprimer', exact: true }).click()
    await page.waitForTimeout(1300)
    saved = await apiGetProduct(product.id)
    expect(saved.specifications.map((s: { id: string }) => s.id)).toEqual(['spec_m2'])
    expect(saved.testScenarios).toEqual([])
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.find((a: { id: string }) => a.id === 'act1').traceLinks, {
        timeout: 5000,
      })
      .toEqual([])
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProject(other.id)
    await apiDeleteProduct(product.id)
  }
})

// L'écran Mission ne sert plus qu'aux missions sans produit ; une mission
// rattachée s'ouvre dans le parcours de son produit, avec ce que portait
// l'écran Mission (Générer, menu ☰, Personas).
test('écran Mission réservé aux missions sans produit ; une mission rattachée s’ouvre dans son parcours', async ({ page }) => {
  const unlinkedName = uniqueName('e2e-mission-sans-produit')
  const unlinked = await apiCreateProject(unlinkedName)
  const product = await apiCreateProduct(uniqueName('e2e-produit-sans-cible'))
  const noTargetName = uniqueName('e2e-mission-sans-cible')
  const noTarget = await apiCreateProject(noTargetName)
  await apiSaveProject({ ...noTarget, productId: product.id })

  try {
    await openMission(page, unlinkedName)
    await expect(page.locator('.tabs-bar')).toBeVisible()
    await expect(page.locator('.mission-unlinked-hint')).toContainText('Mission sans produit')
    await expect(page.locator('.tabs-bar .tabs button', { hasText: 'Spécifications et VV' })).toHaveCount(0)

    await openMission(page, noTargetName)
    await expect(page.locator('.journey-nav button.active')).toContainText('Cartographier')
    await expect(page.locator('.carto-mission-tabs [role="tab"][aria-selected="true"]')).toHaveText(noTargetName)
    const workspace = page.locator('.journey-workspace')
    await expect(workspace.getByRole('button', { name: '+ Créer la cible' })).toBeVisible()
    // Mission vide : le panneau de génération (texte ou PDF) est ouvert ;
    // menu ☰ (export / import Excel, historique) et Personas sont là.
    await expect(workspace.locator('.nl-input')).toBeVisible()
    await expect(workspace.locator('.header-menu-trigger')).toBeVisible()
    await expect(page.locator('.journey-subnav [role="tab"]', { hasText: 'Personas' })).toBeVisible()
  } finally {
    await apiDeleteProject(unlinked.id)
    await apiDeleteProject(noTarget.id)
    await apiDeleteProduct(product.id)
  }
})
