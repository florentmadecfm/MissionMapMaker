import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { API_BASE, apiDeleteProduct, apiDeleteProject, apiGetProduct, gotoHome } from './helpers.js'

// Lot D de l'audit (conformité IEEE 1362 / ISO/IEC/IEEE 29148) :
// justification du changement, modes de fonctionnement, analyse du
// système proposé, glossaire et documents de référence ; export Word à la
// charte de l'organisation, PDF par l'impression du navigateur.
test('CONOPS conforme : justification, modes, analyse, annexes, charte et PDF', async ({ page }) => {
  const productName = 'Exemple — Centre d’appels d’urgence 112'
  // window.print bloquerait le test : on compte les appels.
  await page.addInitScript(() => {
    const w = globalThis as unknown as {
      __printed: number
      __pageCss: string | null
      print: () => void
      document: { getElementById: (id: string) => { textContent: string | null } | null }
    }
    w.__printed = 0
    w.__pageCss = null
    w.print = () => {
      w.__printed++
      // Lot F : en-tête et pied de page du PDF, présents le temps de l'impression.
      w.__pageCss = w.document.getElementById('conops-print-page')?.textContent ?? null
    }
  })
  const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()
  let productId = ''
  try {
    await gotoHome(page)
    await page.locator('.sidebar-menu-trigger').click()
    await page.getByRole('button', { name: 'Charger l’exemple 112 (appels d’urgence)' }).click()
    await expect(page.locator('.product-name-input')).toHaveValue(productName)
    const products = (await (await page.request.get(`${API_BASE}/products`)).json()) as Array<{ id: string; name: string }>
    productId = products.find((p) => p.name === productName)!.id

    // Étape 1 : justification du changement.
    await page.getByLabel('Pourquoi changer').fill('Trois transferts par appel en moyenne ; l’adresse est demandée à chaque fois.')
    await page.getByLabel('Priorités entre les changements').fill('La file unique (V1) avant la localisation (V2).')

    // Étape 3 : modes proposés d'après les familles des scénarios.
    await step('Scénariser')
    const modes = page.locator('.conops-modes')
    await modes.getByRole('button', { name: /Proposer depuis les familles des scénarios/ }).click()
    await expect(modes.locator('[data-mode="Normal"]')).toBeVisible()
    await expect(modes.locator('[data-mode="Dégradé"] .conops-chip[aria-pressed="true"]')).toHaveText('SCN-003')
    // Lot I6 : l'exemple a aussi un scénario de maintenance (SCN-006).
    await expect(modes.locator('[data-mode="Maintenance"] .conops-chip[aria-pressed="true"]')).toHaveText('SCN-006')

    // Étape 5 : le document les reprend.
    await step('Rédiger')
    const conops = page.locator('.conops')
    await conops.locator('.redige-toc').getByRole('button', { name: 'Document entier' }).click()
    await expect(conops.locator('[data-section="current"]')).toContainText('Trois transferts par appel en moyenne')
    const modesTable = conops.locator('[data-section="concept"] table', { hasText: 'Mode' })
    await expect(modesTable).toContainText('Dégradé')
    await expect(modesTable).toContainText('SCN-003')
    const analysis = conops.locator('[data-section="analysis"]')
    await expect(analysis).toContainText('Gain visé — Délai de décroché : 25 → 10 s')
    await expect(analysis).toContainText('Changé après la revue — OBJ-001')
    await expect(conops.locator('[data-section="glossary"] table')).toContainText('Cible')

    // Mode « À compléter » : analyse et documents de référence se saisissent ici.
    await page.getByRole('radio', { name: 'À compléter' }).click()
    await analysis.getByLabel('Avantages').fill('Un seul décroché, sans transfert.')
    await page.getByLabel('Documents de référence').fill('Directive (UE) 2018/1972, art. 109')
    await expect
      .poll(async () => {
        const c = (await apiGetProduct(productId)).conops
        return [c.changeReasons?.slice(0, 16), c.modes?.length, c.advantages, c.references?.[0]]
      }, { timeout: 5000 })
      .toEqual(['Trois transferts', 3, 'Un seul décroché, sans transfert.', 'Directive (UE) 2018/1972, art. 109'])

    // Charte de l'export : gardée dans le navigateur.
    await page.getByRole('radio', { name: 'Aperçu' }).click()
    await page.getByRole('button', { name: 'Actions du document' }).click()
    await page.getByRole('button', { name: 'Charte de l’export…' }).click()
    const charter = page.getByRole('dialog', { name: 'Charte de l’export' })
    await charter.getByLabel('Organisation').fill('SDIS 99')
    await charter.getByLabel('Mention de diffusion').fill('Diffusion restreinte')
    await charter.getByRole('button', { name: 'Enregistrer la charte' }).click()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mmm-export-charter') ?? '{}').organisation)).toBe('SDIS 99')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Exporter (Word)' }).click()
    // Nom non ASCII ignoré par Chromium sans interface (voir
    // exportConopsToWord) : on vérifie le contenu, un .docx (zip).
    expect(readFileSync((await (await download).path())!).subarray(0, 2).toString()).toBe('PK')

    // PDF : le document entier part à l'impression, la vue d'avant revient.
    await conops.locator('.redige-toc [data-toc="analysis"]').click()
    await page.getByRole('button', { name: 'Actions du document' }).click()
    await page.getByRole('button', { name: 'Imprimer / PDF' }).click()
    await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __printed: number }).__printed)).toBe(1)
    const pageCss = await page.evaluate(() => (globalThis as unknown as { __pageCss: string | null }).__pageCss)
    expect(pageCss).toContain(`@top-left { content: "Concept d’opérations — ${productName}"`)
    expect(pageCss).toContain('SDIS 99')
    expect(pageCss).toContain('counter(page)')
    expect(await page.locator('#conops-print-page').count()).toBe(0)
    await expect(conops.locator('.redige-body [data-section]')).toHaveCount(1)
  } finally {
    const projects = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; productId?: string }>
    const products = (await (await page.request.get(`${API_BASE}/products`)).json()) as Array<{ id: string; name: string }>
    for (const p of products.filter((x) => x.name === productName)) {
      for (const m of projects.filter((x) => x.productId === p.id)) await apiDeleteProject(m.id)
      await apiDeleteProduct(p.id)
    }
  }
})
