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

// Demande : "il faut intégrer les specs dans un nouvel onglet de mission".
// Onglet "Spécifications et VV" d'une mission : seulement ce que trace sa
// Cible (pas les exigences d'une autre mission du même produit), éditable,
// enregistré dans le PRODUIT sans effacer ce que l'onglet ne montre pas ;
// la matrice relie une activité de la mission à une exigence d'une autre
// mission (lien enregistré sur la mission, par sa sauvegarde automatique).
test('onglet de mission « Spécifications et VV » : vue restreinte à la Cible, éditable, enregistrée dans le produit', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Spécifications et VV' }).click()
    const panel = page.locator('.mission-specs')
    await expect(panel).toContainText('partagées avec ' + otherName)

    // Seulement ce que trace la Cible de cette mission.
    await expect(panel.locator('.tabs.subtabs button', { hasText: 'Spécifications (1)' })).toHaveClass(/active/)
    await expect(panel.locator('[data-trace-id="spec_m1"]')).toBeVisible()
    await expect(panel.locator('[data-trace-id="spec_m2"]')).toHaveCount(0)
    await expect(panel.locator('[data-trace-id="spec_m1"] .trace-links')).toContainText('Commander — Client')
    await expect(panel.getByRole('button', { name: /Proposer les SSS.*\(1\)/ })).toBeEnabled()

    // Édition : texte de la SSS, puis une User Story ajoutée depuis l'onglet.
    await panel.locator('[data-trace-id="spec_m1"] .spec-text').fill('Exigence révisée depuis la mission')
    await panel.locator('.tabs.subtabs button', { hasText: 'User Stories' }).click()
    await expect(panel.locator('.user-story-card')).toHaveCount(0)
    await panel.getByRole('button', { name: '+ Ajouter une User Story' }).click()
    await panel.locator('.user-story-card').getByLabel('Titre de la User Story').fill('Commander sans attendre')
    await page.waitForTimeout(1300) // sauvegarde automatique du produit

    let saved = await apiGetProduct(product.id)
    expect(saved.specifications.find((s: { id: string }) => s.id === 'spec_m1').text).toBe('Exigence révisée depuis la mission')
    // Rien de ce que l'onglet ne montre n'a été perdu.
    expect(saved.specifications.map((s: { id: string }) => s.id)).toEqual(['spec_m1', 'spec_m2'])
    expect(saved.userStories.map((us: { title: string; specificationId: string }) => [us.title, us.specificationId])).toEqual([
      ['Story de l’autre mission', 'spec_m2'],
      ['Commander sans attendre', 'spec_m1'],
    ])
    expect(saved.testScenarios.map((t: { id: string }) => t.id)).toEqual(['t_m1'])

    // Reprendre l'exigence d'une autre mission (ce que permettait la
    // matrice, retirée) puis la relier à « Payer » depuis sa carte : elle
    // entre dans l'onglet, le lien est enregistré sur la mission.
    await expect(panel.locator('.tabs.subtabs button', { hasText: 'Matrice' })).toHaveCount(0)
    await panel.locator('.tabs.subtabs button', { hasText: 'Spécifications' }).click()
    await panel.getByLabel('Reprendre une spécification du produit').selectOption({ label: 'SSS-002 — Exigence d’une autre mission' })
    const otherCard = panel.locator('[data-trace-id="spec_m2"]')
    await expect(otherCard).toBeVisible()
    await otherCard.getByLabel('Relier une activité').selectOption({ label: `Payer — Client (${missionName})` })
    await expect(otherCard.locator('.trace-links')).toContainText('Payer — Client')
    await expect(panel.locator('.tabs.subtabs button', { hasText: 'Spécifications (2)' })).toBeVisible()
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

    // Suppression d'une SSS depuis l'onglet : retirée du produit et des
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

test('onglet « Spécifications et VV » : explique quoi faire sans produit ou sans Cible', async ({ page }) => {
  const unlinkedName = uniqueName('e2e-mission-sans-produit')
  const unlinked = await apiCreateProject(unlinkedName)
  const product = await apiCreateProduct(uniqueName('e2e-produit-sans-cible'))
  const noTargetName = uniqueName('e2e-mission-sans-cible')
  const noTarget = await apiCreateProject(noTargetName)
  await apiSaveProject({ ...noTarget, productId: product.id })

  try {
    await openMission(page, unlinkedName)
    await page.getByRole('button', { name: 'Spécifications et VV' }).click()
    await expect(page.locator('.editor')).toContainText("n'est rattachée à aucun produit")

    await openMission(page, noTargetName)
    await page.getByRole('button', { name: 'Spécifications et VV' }).click()
    await expect(page.locator('.editor')).toContainText("Seule la variante Cible est tracée")
    await expect(page.locator('.editor').getByRole('button', { name: '+ Créer la cible' })).toBeVisible()
  } finally {
    await apiDeleteProject(unlinked.id)
    await apiDeleteProject(noTarget.id)
    await apiDeleteProduct(product.id)
  }
})
