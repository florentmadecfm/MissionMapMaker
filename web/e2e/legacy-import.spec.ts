import { expect, test } from '@playwright/test'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { API_BASE, apiCreateProduct, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, gotoHome, uniqueName } from './helpers.js'

// Demande utilisateur : « les /data des versions précédentes, avant la
// refonte, doivent pouvoir être importées dans cette nouvelle version pour
// un produit (diagrammes, informations produit) ». Dossiers écrits par les
// anciennes versions elles-mêmes (internal/service/testdata/legacy).
const LEGACY = fileURLToPath(new URL('../../internal/service/testdata/legacy', import.meta.url))

async function openImport(page: import('@playwright/test').Page, productId: string) {
  await gotoHome(page)
  await page.locator(`.project-list .project-group-title[data-product-id="${productId}"]`).click()
  await page.getByRole('button', { name: 'Menu des produits' }).click()
  await page.getByRole('button', { name: 'Importer d’une ancienne version…' }).click()
  return page.getByRole('dialog', { name: 'Importer d’une ancienne version' })
}

test('dossier data d’avant la refonte → un nouveau produit, avec ses diagrammes et ses informations', async ({ page }) => {
  const current = await apiCreateProduct(uniqueName('e2e-produit-ouvert'))
  const missionId = '20261229-servir-un-client-table-a398668a'
  const name = uniqueName('e2e-import-avant-refonte')
  let importedId: string | undefined
  try {
    const dialog = await openImport(page, current.id)
    // Le dossier data entier, tel que choisi dans le navigateur.
    await dialog.getByLabel('Dossier data de l’ancienne version').setInputFiles(join(LEGACY, '1b616aa-avant-refonte'))
    await expect(dialog.getByRole('radio', { name: 'Le produit « Commande à table » (1 mission)' })).toBeChecked()
    await expect(dialog.locator('.legacy-import-missions')).toContainText('Servir un client à table — 3 activités aujourd’hui, Cible : 2 activités')
    await expect(dialog.getByRole('radio', { name: 'Un nouveau produit' })).toBeChecked()
    await dialog.getByLabel('Nom du nouveau produit').fill(name)
    await dialog.getByRole('button', { name: 'Importer' }).click()
    await expect(dialog.getByRole('status')).toContainText(`« ${name} » : 1 mission importée, 1 mesure d’efficacité, 1 exigence, 1 test`)
    await dialog.getByRole('button', { name: 'Ouvrir le produit' }).click()
    await expect(page.getByLabel('Nom du produit')).toHaveValue(name)

    const products = (await (await page.request.get(`${API_BASE}/products`)).json()) as Array<{ id: string; name: string }>
    importedId = products.find((p) => p.name === name)?.id
    const product = await apiGetProduct(importedId!)
    expect([product.visionStatement, product.kpis.length, product.specifications.length, product.versions.length]).toEqual(['Commander sans attendre, sans erreur.', 1, 1, 1])
    // CONOPS d'avant la refonte : hypothèses qualifiées, scénario relié à sa mission.
    expect(product.conops.hypotheses.map((h: { code: string; text: string }) => `${h.code} ${h.text}`)).toEqual(['HYP-001 Les clients ont un téléphone.'])
    expect(product.conops.scenarios[0].missionId).toBe(missionId)
    const mission = await apiGetProject(missionId)
    expect([mission.productId, mission.activities.length, mission.target.activities.length]).toEqual([importedId, 3, 2])
  } finally {
    await apiDeleteProject(missionId).catch(() => {})
    if (importedId) await apiDeleteProduct(importedId).catch(() => {})
    await apiDeleteProduct(current.id).catch(() => {})
  }
})

test('archive .zip de la plus ancienne version → dans le produit ouvert, qui reste enregistrable', async ({ page }) => {
  const current = await apiCreateProduct(uniqueName('e2e-produit-recoit'))
  const missionId = '20261229-servir-un-client-table-fb77b9d6'
  // Archive du dossier data, comme on l'enverrait depuis un serveur.
  const root = join(LEGACY, 'c4bb410-sans-produit')
  const zip = new JSZip()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else zip.file(`data/${relative(root, full)}`, readFileSync(full))
    }
  }
  walk(root)
  const zipPath = join(mkdtempSync(join(tmpdir(), 'legacy-')), 'data.zip')
  writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }))
  try {
    const dialog = await openImport(page, current.id)
    await dialog.getByLabel('Archive .zip du dossier data').setInputFiles(zipPath)
    // Pas de produit dans cette version : les missions sans produit, vers le produit ouvert.
    await expect(dialog.getByRole('radio', { name: 'Les missions sans produit (1)' })).toBeChecked()
    await expect(dialog.getByRole('radio', { name: /Le produit ouvert/ })).toBeChecked()
    await dialog.getByRole('button', { name: 'Importer' }).click()
    await expect(dialog.getByRole('status')).toContainText('1 mission importée, 1 exigence, 1 test')
    await dialog.getByRole('button', { name: 'Ouvrir le produit' }).click()

    // L'exigence et le test de la Cible rejoignent le produit.
    const product = await apiGetProduct(current.id)
    expect(product.specifications.map((s: { code: string }) => s.code)).toEqual(['SSS-001'])
    expect((await apiGetProject(missionId)).productId).toBe(current.id)

    // Le produit ouvert repart de la version importée : une modification
    // s'enregistre sans « modifié ailleurs » et sans effacer l'import.
    const renamed = `${current.name} (repris)`
    await page.getByLabel('Nom du produit').fill(renamed)
    await expect.poll(async () => (await apiGetProduct(current.id)).name, { timeout: 5000 }).toBe(renamed)
    await expect(page.locator('.conflict-banner')).toHaveCount(0)
    expect((await apiGetProduct(current.id)).specifications).toHaveLength(1)
  } finally {
    await apiDeleteProject(missionId).catch(() => {})
    await apiDeleteProduct(current.id).catch(() => {})
  }
})
