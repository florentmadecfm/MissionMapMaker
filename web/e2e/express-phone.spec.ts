import { expect, test, type Page } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiSaveProduct, apiSaveProject, uniqueName } from './helpers.js'

// Revue UX « qualité, ergonomie » : sur un téléphone (390 px), le menu
// déplié prenait 300 px et l'écran du produit n'en gardait que 90 —
// Express était inutilisable. Le menu démarre replié, se replie après un
// choix ; rien ne déborde de l'écran. Au passage : un même décideur mal
// placé se corrige en un choix, plus de liens « objections / remarques »
// en double, et « pas encore prêt » (Exporter) renvoie à « Vérifier ».
test.use({ viewport: { width: 390, height: 844 } })

// Éléments de l'écran qui dépassent son bord droit (défilement horizontal).
async function overflowing(page: Page): Promise<string[]> {
  return page.locator('main').evaluate((main) => {
    const right = main.getBoundingClientRect().right
    return [...main.querySelectorAll('*')]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.right > right + 1
      })
      .map((el) => `${el.tagName}.${el.className} « ${(el.textContent ?? '').trim().slice(0, 30)} »`)
  })
}

test('Express sur téléphone : menu replié, rien ne déborde, un décideur corrigé en un choix', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-telephone'))
  const mission = await apiCreateProject(uniqueName('Servir un client'))
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: 'Rôle décrit.', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string) => ({ id, name, actorId, phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] })
  await apiSaveProject({
    ...mission,
    productId: created.id,
    actors: [actor('a1', 'Client'), actor('a2', 'Serveur')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [activity('x1', 'Appeler le serveur', 'a1'), activity('x2', 'Noter la commande', 'a2')],
    interactions: [],
  })
  const product = await apiGetProduct(created.id)
  const scenario = (id: string, code: string, title: string) => ({ id, code, title, kind: 'nominal', missionId: mission.id, steps: [], needs: [], specificationIds: [], decisionPoint: { who: 'Chef de cuisine' } })
  await apiSaveProduct({
    ...product,
    conops: {
      ...product.conops,
      challenges: [{ id: 'c1', code: 'OBJ-001', title: 'Wifi en panne', text: 'Que devient la commande sans réseau ?', category: 'failure', status: 'open' }],
      comments: [{ id: 'cm1', sectionId: 'mission', author: 'Relecteur IA', text: 'Clarté — « rapidement » n’est pas mesurable.' }],
      scenarios: [scenario('s1', 'SCN-001', 'Commander seul'), scenario('s2', 'SCN-002', 'Coup de feu')],
    },
  })
  await page.addInitScript(() => {
    localStorage.setItem('mmm-welcome-tour-seen', '1')
    localStorage.setItem('mmm-journey-mode', 'express')
    // Préférence du poste (menu déplié) : le téléphone l'ignore au démarrage.
    localStorage.setItem('mmm-sidebar-collapsed', '0')
  })
  try {
    await page.goto('/')
    const aside = page.locator('aside.shell-sidebar')
    await expect(aside).toHaveClass(/collapsed/)
    expect((await page.locator('main').boundingBox())!.width).toBeGreaterThan(320)

    // Déplié, le menu passe par-dessus l'écran ; choisir un produit le replie.
    await page.getByRole('button', { name: 'Déplier le menu' }).click()
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    await expect(aside).toHaveClass(/collapsed/)

    const verify = page.locator('[data-express="verifier"]')
    await expect(verify).toBeVisible()
    // Les trois onglets tiennent sur une ligne.
    const tops = await page.locator('.express [role="tab"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
    expect(new Set(tops).size).toBe(1)
    expect(await overflowing(page)).toEqual([])

    // Objections et remarques se traitent dans leurs panneaux : plus de liens en double vers le mode Expert.
    await expect(verify.getByRole('button', { name: /objection à trancher|remarque du relecteur IA/ })).toHaveCount(0)
    await expect(verify.getByRole('region', { name: 'Objections à trancher' })).toBeVisible()
    await expect(verify.getByRole('region', { name: 'Commentaires en suspens' })).toContainText('rapidement')

    // Le même décideur mal placé dans deux scénarios : un choix, un clic.
    const deciders = verify.getByRole('region', { name: 'Décideurs des scénarios' })
    await expect(deciders.locator('li')).toHaveCount(1)
    await deciders.getByLabel('Qui décide — SCN-001, SCN-002').selectOption('Serveur')
    await deciders.getByRole('button', { name: 'Remplacer dans les 2 scénarios' }).click()
    await expect(deciders).toHaveCount(0)
    await expect
      .poll(async () => (await apiGetProduct(created.id)).conops.scenarios.map((s: { decisionPoint?: { who?: string } }) => s.decisionPoint?.who), { timeout: 5000 })
      .toEqual(['Serveur', 'Serveur'])

    // Exporter : « pas encore prêt » renvoie à l'onglet Vérifier.
    await page.getByRole('tab', { name: /Exporter/ }).click()
    expect(await overflowing(page)).toEqual([])
    await page.locator('.conops-not-ready').getByRole('button', { name: /à régler dans « 2\. Vérifier »/ }).click()
    await expect(page.getByRole('tab', { name: /Vérifier/ })).toHaveAttribute('aria-selected', 'true')
  } finally {
    await apiDeleteProject(mission.id).catch(() => {})
    await apiDeleteProduct(created.id).catch(() => {})
  }
})
