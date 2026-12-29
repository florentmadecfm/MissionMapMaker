import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiDeleteProduct, apiGetProduct, gotoHome, openProduct, uniqueName } from './helpers.js'

// Lot G1 de l'audit « simplifier, automatiser, favoriser l'IA » : l'IA
// rédige un premier jet des champs vides (réponse simulée, qui reprend
// chaque champ demandé) ; chaque proposition reste marquée ✨ jusqu'à sa
// relecture — « Valider », ou la modifier.
test('premier jet par l’IA : « Réparer », « Combler les manques », puis relire', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-premier-jet'))
  const asked: string[][] = []
  await page.route('**/api/draft-conops-fields', (route) => {
    const body = route.request().postDataJSON() as { fields: { key: string; list?: boolean }[] }
    asked.push(body.fields.map((f) => f.key))
    return route.fulfill({
      json: body.fields.map((f) => (f.list ? { key: f.key, items: [`Élément proposé pour ${f.key}`] } : { key: f.key, text: `Texte proposé par l’IA pour ${f.key}, à relire.` })),
    })
  })
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    await page.locator('.journey-nav button', { hasText: 'Rédiger' }).click()
    const conops = page.locator('.conops')
    const toc = conops.locator('.redige-toc')

    // « Réparer (IA) » sur une bonne pratique en échec : ses seuls champs.
    await conops.locator('.conops-checklist summary').click()
    await conops.locator('.conops-checklist li', { hasText: 'Soutien décrit' }).getByRole('button', { name: '✨ Réparer (IA)' }).click()
    await expect(conops.getByRole('status').filter({ hasText: '3 champs proposés par l’IA' })).toBeVisible()
    expect(asked[0]).toEqual(['training', 'maintenance', 'retirement'])
    await expect(toc.locator('[data-toc="support"] .toc-ai')).toHaveText('✨3')

    // « Combler les manques » : tous les autres champs vides d'un coup.
    // Lot « actions du document » : l'action est rangée dans le menu Actions.
    await conops.getByRole('button', { name: 'Actions du document' }).click()
    await conops.getByRole('button', { name: /✨ Combler les manques/ }).click()
    await expect(conops.getByRole('status').filter({ hasText: 'champs proposés par l’IA' })).toBeVisible()
    expect(asked[1]).toEqual(expect.arrayContaining(['problem', 'changeReasons', 'places', 'organizationalImpacts', 'advantages', 'references']))
    expect(asked[1]).not.toContain('training')
    expect(asked[1]).not.toContain('validatedBy')
    await conops.getByRole('button', { name: 'Actions du document' }).click()
    await expect(conops.getByRole('button', { name: /✨ Combler les manques \(0\)/ })).toBeDisabled()
    await page.keyboard.press('Escape')

    // Relire : « Valider » fait sienne la proposition.
    // §7 : formation, maintenance, retrait (Réparer) et déploiement (Combler).
    await expect(toc.locator('[data-toc="support"] .toc-ai')).toHaveText('✨4')
    await toc.locator('[data-toc="support"]').click()
    const training = conops.locator('[data-ai-pending="training"]')
    await expect(training).toBeVisible()
    await training.getByRole('button', { name: 'Valider' }).click()
    await expect(training).toHaveCount(0)
    await expect(toc.locator('[data-toc="support"] .toc-ai')).toHaveText('✨3')

    // Cadrer : modifier le problème proposé le fait sien aussi.
    await page.locator('.journey-nav button', { hasText: 'Cadrer' }).click()
    const cadrage = page.locator('.cadrage')
    await expect(cadrage.locator('[data-ai-pending="problem"]')).toBeVisible()
    await cadrage.getByLabel('Problème à résoudre').fill('Les appels arrivent sur trois numéros et l’appelant se répète à chaque transfert.')
    await expect(cadrage.locator('[data-ai-pending="problem"]')).toHaveCount(0)

    await expect
      .poll(async () => {
        const c = (await apiGetProduct(product.id)).conops
        return [c.training, c.references?.[0], c.aiPending?.includes('field:training'), c.aiPending?.includes('field:problem'), c.aiPending?.includes('field:maintenance')]
      }, { timeout: 5000 })
      .toEqual(['Texte proposé par l’IA pour training, à relire.', 'Élément proposé pour references', false, false, true])
  } finally {
    await apiDeleteProduct(product.id)
  }
})
