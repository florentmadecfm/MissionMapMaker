import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiGetProject,
  apiSaveProject,
  gotoHome,
  openMission,
  uniqueName,
} from './helpers.js'

// Demande utilisateur : « une vue claire du CONOPS du produit dans la
// mission map globale, car l'outil peut ne s'insérer que dans une partie
// du processus à l'instant t » — puis « un champ "version" : l'utilisateur
// peut en créer des customs puis les sélectionner », « toutes les
// modifications doivent être dynamiques ».

const actors = [
  { id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] },
  { id: 'a2', name: 'Serveur', color: '#0f766e', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] },
]
const phases = [
  { id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] },
  { id: 'ph2', name: 'Paiement', order: 1, subColumns: 0, icon: '', kpiLinks: [] },
]
const activity = (id: string, name: string, actorId: string, phaseId: string) => ({
  id, name, actorId, phaseId, order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
  userStories: [], traceLinks: [], painPoints: [], kpiLinks: [],
})
const activities = [
  activity('scan', 'Scanner le QR code', 'a1', 'ph1'),
  activity('accueil', 'Accueillir', 'a2', 'ph1'),
  activity('payer', 'Payer à table', 'a1', 'ph2'),
  activity('avis', 'Laisser un avis', 'a1', 'ph2'),
]
const interactions = [
  { id: 'i1', fromActivityId: 'accueil', toActivityId: 'scan', information: 'Table attribuée' },
  { id: 'i2', fromActivityId: 'scan', toActivityId: 'payer', information: 'Commande' },
  { id: 'i3', fromActivityId: 'payer', toActivityId: 'avis', information: 'Reçu' },
]

test('versions du produit : créées depuis une activité, filtre du diagramme, renommage, ordre et suppression dynamiques', async ({ page }) => {
  const productName = uniqueName('e2e-produit-versions')
  const product = await apiCreateProduct(productName)
  const missionName = uniqueName('e2e-mission-versions')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    actors,
    phases,
    activities: [],
    interactions: [],
    productId: product.id,
    target: { label: 'Cible', actors, phases, activities, interactions },
  })

  try {
    await openMission(page, missionName)
    await page.getByRole('button', { name: 'Diagramme de processus' }).click()
    await page.waitForSelector('.react-flow', { timeout: 10000 })
    await page.locator('.variant-toggle-target').click()
    const summary = page.locator('.diagram-version-summary')
    await expect(summary).toContainText('Créez les versions du produit')

    const modal = page.locator('.activity-detail-modal')
    const card = (id: string) => page.locator(`.react-flow__node-activity[data-id="${id}"]`)
    async function setVersion(id: string, choose: (field: ReturnType<typeof modal.getByLabel>) => Promise<void>) {
      await card(id).click({ position: { x: 10, y: 10 } })
      await choose(modal.getByLabel('Version', { exact: true }))
      await modal.getByRole('button', { name: 'Fermer' }).click()
    }

    // 1. Versions créées sans quitter la fiche d'activité, aussitôt choisies.
    await setVersion('scan', async (field) => {
      await field.selectOption({ label: '+ Nouvelle version…' })
      await expect(modal.getByLabel('Nom de la nouvelle version')).toHaveValue('V1')
      await modal.getByRole('button', { name: 'Créer' }).click()
      await expect(field.locator('option:checked')).toHaveText('À partir de V1')
    })
    await setVersion('accueil', async (field) => {
      await field.selectOption({ label: 'Hors produit (reste manuelle ou faite par un autre outil)' })
    })
    await setVersion('payer', async (field) => {
      await field.selectOption({ label: '+ Nouvelle version…' })
      await modal.getByLabel('Nom de la nouvelle version').fill('V2 paiement')
      await modal.getByRole('button', { name: 'Créer' }).click()
      await expect(field.locator('option:checked')).toHaveText('À partir de V2 paiement')
    })

    await expect.poll(async () => (await apiGetProduct(product.id)).versions.map((v: { name: string }) => v.name)).toEqual(['V1', 'V2 paiement'])
    const versionIds = (await apiGetProduct(product.id)).versions.map((v: { id: string }) => v.id)
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.map((a: { productVersionId?: string }) => a.productVersionId ?? ''), {
        timeout: 5000,
      })
      .toEqual([versionIds[0], 'out-of-product', versionIds[1], ''])

    // 2. Filtre « Version » : à V1, le produit ne couvre que « Scanner » ;
    //    interfaces = liens qui franchissent sa frontière.
    const filter = page.getByLabel('Version du produit affichée')
    await filter.selectOption({ label: 'V1' })
    await expect(summary).toHaveText(
      'En V1 : 1/4 activités prises en charge par le produit · 2 interfaces · 1 prévue plus tard · 1 hors produit · 1 non précisée',
    )
    await expect(card('scan').locator('.activity-card')).toHaveClass(/activity-card-version-covered/)
    await expect(card('payer').locator('.activity-card')).toHaveClass(/activity-card-version-later/)
    await expect(card('accueil').locator('.activity-card-version-badge')).toHaveText('Hors produit')
    await expect(page.locator('.react-flow__edge.diagram-edge-product-interface')).toHaveCount(2)

    // 3. Gestion des versions depuis le diagramme : renommer et réordonner
    //    se voient aussitôt, sans toucher aux activités.
    await page.getByRole('button', { name: 'Gérer les versions…' }).click()
    const versionsModal = page.locator('.product-versions-modal')
    await versionsModal.getByLabel('Nom de la version 1').fill('Pilote')
    await expect(filter.locator('option:checked')).toHaveText('Pilote', { timeout: 5000 })
    await expect(summary).toContainText('En Pilote : 1/4')
    await versionsModal.getByRole('button', { name: 'Avancer V2 paiement' }).click()
    await expect(summary).toContainText('En Pilote : 2/4', { timeout: 5000 })

    // 4. Suppression : confirmation avec l'usage, activités remises à
    //    « non précisée » (mission ouverte comprise).
    let confirmMessage = ''
    page.once('dialog', (dialog) => {
      confirmMessage = dialog.message()
      void dialog.accept()
    })
    await versionsModal.getByRole('button', { name: 'Supprimer V2 paiement' }).click()
    await expect(versionsModal.getByLabel('Nom de la version 2')).toHaveCount(0)
    expect(confirmMessage).toContain('utilisée par 1 activité')
    expect(confirmMessage).toContain(missionName)
    await versionsModal.getByRole('button', { name: 'Fermer' }).click()
    await expect(summary).toContainText('En Pilote : 1/4', { timeout: 5000 })
    await expect
      .poll(async () => (await apiGetProduct(product.id)).versions.map((v: { name: string }) => v.name), { timeout: 5000 })
      .toEqual(['Pilote'])
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.map((a: { productVersionId?: string }) => a.productVersionId ?? ''), {
        timeout: 5000,
      })
      .toEqual([versionIds[0], 'out-of-product', '', ''])

    // 5. Les versions sont celles du produit : visibles dans Produit ›
    //    Stratégie.
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await page.locator('.products-select').selectOption({ label: productName })
    await expect(page.getByLabel('Nom de la version 1')).toHaveValue('Pilote')
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
