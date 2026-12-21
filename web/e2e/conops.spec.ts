import { readFile } from 'node:fs/promises'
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
  gotoHome,
  openMission,
  uniqueName,
} from './helpers.js'

// Demande utilisateur : « améliorer l'outil afin de générer un CONOPS par
// produit en fonction des mission maps », d'après les bonnes pratiques
// CONOPS (OpsCon ISO/IEC/IEEE 29148, sections 1 à 9, démarche, pièges).

const actor = (id: string, name: string) => ({
  id, name, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [],
})
const phases = [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [], duration: '10 min' }]
const activity = (id: string, name: string, actorId: string, extra: Record<string, unknown> = {}) => ({
  id, name, actorId, phaseId: 'p1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
  userStories: [], traceLinks: [], painPoints: [], kpiLinks: [], ...extra,
})

test('CONOPS du produit : assemblé depuis les missions, contexte saisi, vérification et export Word', async ({ page }) => {
  const productName = uniqueName('e2e-produit-conops')
  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    kpis: [{ id: 'k1', name: 'Temps de commande', unit: 'min', baseline: '10', target: '2' }],
    versions: [{ id: 'ver_c1', name: 'V1' }],
  })
  const missionName = uniqueName('e2e-mission-conops')
  const mission = await apiCreateProject(missionName)
  const actors = [actor('a1', 'Client'), actor('a2', 'Caisse')]
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors,
    phases,
    activities: [activity('x1', 'Commander au comptoir', 'a1', { painPoints: [{ id: 'pp', text: 'Attente de 10 minutes' }] })],
    interactions: [],
    target: {
      label: 'Cible',
      actors,
      phases,
      activities: [
        activity('t1', 'Scanner le QR code', 'a1', { productVersionId: 'ver_c1' }),
        activity('t2', 'Encaisser', 'a2', { productVersionId: 'out-of-product' }),
      ],
      interactions: [{ id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' }],
    },
  })

  try {
    // Type d'acteur « système » (onglet Édition, vue Cible).
    await openMission(page, missionName)
    await page.getByRole('button', { name: 'Édition' }).click()
    await page.locator('.variant-toggle-target').click()
    const caisse = page.locator('.editor li').filter({ has: page.locator('input[value="Caisse"]') })
    await caisse.getByLabel('système').check()
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.actors.find((a: { name: string }) => a.name === 'Caisse')?.kind, { timeout: 5000 })
      .toBe('system')

    // Onglet CONOPS du produit.
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await page.locator('.products-select').selectOption({ label: productName })
    await page.locator('.tabs button', { hasText: 'CONOPS' }).click()
    const conops = page.locator('.conops')
    await expect(conops.locator('.conops-level')).toContainText('OpsCon')
    await expect(conops.locator('[data-section="mission"]')).toContainText('Temps de commande : 10 → 2 (min)')
    await expect(conops.locator('[data-section="mission"]')).toContainText(`Hors produit : Encaisser — Caisse (${missionName})`)
    await expect(conops.locator('[data-section="current"]')).toContainText('Commander au comptoir (Client) : Attente de 10 minutes')
    await expect(conops.locator('[data-section="environment"]')).toContainText('Scanner le QR code (Client) → Encaisser (Caisse) : Commande')
    const checklist = conops.locator('.conops-checklist')
    const score = async () => Number(/(\d+)\//.exec((await checklist.locator('h4').textContent()) ?? '')?.[1])
    const before = await score()

    // Contexte saisi : enregistré avec le produit, la vérification suit.
    await conops.getByLabel('Problème à résoudre').fill('Le client attend 10 minutes pour commander.')
    await expect.poll(score).toBe(before + 1)
    await conops.getByRole('button', { name: '+ Tracer une décision' }).click()
    await conops.getByLabel('Sujet').fill('Paiement')
    await conops.getByLabel('Décision', { exact: true }).fill('Hors produit en V1')
    await conops.getByLabel('Raison').fill('La caisse actuelle reste en place')
    await expect
      .poll(async () => {
        const saved = await apiGetProduct(product.id)
        return [saved.conops.problem, saved.conops.decisions[0]?.decision]
      }, { timeout: 5000 })
      .toEqual(['Le client attend 10 minutes pour commander.', 'Hors produit en V1'])

    // Export Word.
    const download = page.waitForEvent('download')
    await conops.getByRole('button', { name: 'Exporter le CONOPS (Word)' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`CONOPS - ${productName}.docx`)
    expect((await readFile((await file.path())!)).subarray(0, 2).toString()).toBe('PK')
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
