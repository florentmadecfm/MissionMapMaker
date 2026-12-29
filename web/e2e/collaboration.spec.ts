import { expect, test, type Page } from '@playwright/test'
import {
  API_BASE,
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiGetProject,
  apiSaveProject,
  gotoHome,
  missionSubTab,
  nameInput,
  openMission,
  openProduct,
  uniqueName,
} from './helpers.js'

// Lot E1 de l'audit (travail à plusieurs, sans comptes).

// « Quelqu'un d'autre » (un autre onglet, une autre personne) enregistre
// pendant que la page travaille sur la version qu'elle a lue.
async function someoneElseSaves(page: Page, path: string, entity: { updatedAt: string }) {
  const res = await page.request.put(`${API_BASE}/${path}`, {
    data: entity,
    headers: { 'X-Client-Id': 'autre-personne', 'X-Base-Updated-At': entity.updatedAt },
  })
  expect(res.status()).toBe(200)
}

test('produit modifié ailleurs : prévenu au lieu d’écraser, puis « Garder ma version »', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-conflit'))
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    const problem = page.getByLabel('Problème à résoudre')
    await expect(problem).toBeVisible()

    // Pendant ce temps, quelqu'un d'autre enregistre sa version.
    await someoneElseSaves(page, `products/${product.id}`, { ...product, conops: { ...product.conops, problem: 'Version de l’autre' } })

    // La modification d'ici n'écrase pas la sienne : bandeau, rien d'enregistré.
    await problem.fill('Ma version')
    const banner = page.locator('.conflict-banner')
    await expect(banner).toContainText('modifié ailleurs')
    await page.waitForTimeout(1500)
    expect((await apiGetProduct(product.id)).conops.problem).toBe('Version de l’autre')

    // « Garder ma version » : elle remplace l'autre, en connaissance de cause.
    await banner.getByRole('button', { name: 'Garder ma version' }).click()
    await expect(banner).toHaveCount(0)
    await expect.poll(async () => (await apiGetProduct(product.id)).conops.problem).toBe('Ma version')

    // La suite s'enregistre normalement.
    await problem.fill('Ma version, complétée')
    await expect.poll(async () => (await apiGetProduct(product.id)).conops.problem, { timeout: 5000 }).toBe('Ma version, complétée')
  } finally {
    await apiDeleteProduct(product.id)
  }
})

test('mission modifiée ailleurs : « Recharger la version enregistrée » reprend la sienne', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-mission-conflit'))
  const missionName = uniqueName('e2e-mission-conflit')
  const created = await apiCreateProject(missionName)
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
  const mission = await apiSaveProject({ ...created, ...base, productId: product.id })
  try {
    await openMission(page, missionName)
    await missionSubTab(page, 'Édition')
    await expect(nameInput(page, 'Activités')).toHaveValue('Commander')

    const theirs = await apiGetProject(mission.id)
    theirs.activities[0].name = 'Commander au comptoir'
    await someoneElseSaves(page, `projects/${mission.id}`, theirs)

    await nameInput(page, 'Activités').fill('Commander à table')
    const banner = page.locator('.conflict-banner')
    await expect(banner).toContainText(`Mission « ${missionName} » modifiée ailleurs`)
    expect((await apiGetProject(mission.id)).activities[0].name).toBe('Commander au comptoir')

    await banner.getByRole('button', { name: 'Recharger la version enregistrée' }).click()
    await expect(banner).toHaveCount(0)
    await expect(nameInput(page, 'Activités')).toHaveValue('Commander au comptoir')
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})

test('relecture : commentaires par section, puis circuit Brouillon → En relecture → Validé', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-relecture'))
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    await page.locator('.journey-nav button', { hasText: 'Rédiger' }).click()
    const conops = page.locator('.conops')
    const toc = conops.locator('.redige-toc')

    // Un commentaire sur le §5, signalé au sommaire tant qu'il est en suspens.
    await toc.locator('[data-toc="concept"]').click()
    const comments = conops.locator('[data-comments="concept"]')
    await comments.getByRole('button', { name: /Commentaires/ }).click()
    await comments.getByLabel('Votre nom').fill('Alex, exploitant')
    await comments.getByLabel('Votre commentaire').fill('Et le service de nuit ?')
    await comments.getByRole('button', { name: 'Commenter' }).click()
    await expect(toc.locator('[data-toc="concept"] .toc-comments')).toHaveText('💬1')
    await comments.getByRole('button', { name: 'Marquer comme traité' }).click()
    await expect(toc.locator('[data-toc="concept"] .toc-comments')).toHaveCount(0)

    // Circuit de relecture (annexe C).
    await toc.locator('[data-toc="validation"]').click()
    const circuit = conops.locator('.review-circuit')
    await expect(circuit).toHaveAttribute('data-status', 'draft')
    await expect(circuit.getByRole('button', { name: 'Soumettre en relecture' })).toBeDisabled()
    await circuit.getByLabel('Relecteur — Exploitant').fill('Chef de salle')
    await circuit.getByRole('button', { name: 'Soumettre en relecture' }).click()
    await expect(circuit).toHaveAttribute('data-status', 'in_review')
    await circuit.locator('[data-role="exploitant"]').getByRole('button', { name: 'Approuve' }).click()
    await circuit.getByRole('button', { name: 'Valider le CONOPS (exploitant)' }).click()
    await expect(circuit).toHaveAttribute('data-status', 'validated')
    await expect
      .poll(async () => {
        const c = (await apiGetProduct(product.id)).conops
        return [c.review?.status, c.review?.reviewers?.find((r: { role: string }) => r.role === 'exploitant')?.decision, c.validatedBy, c.comments?.[0]?.resolved]
      }, { timeout: 5000 })
      .toEqual(['validated', 'approved', 'Chef de salle', true])
  } finally {
    await apiDeleteProduct(product.id)
  }
})

// Lot F de l'audit contradictoire : relecture du DOCUMENT par l'IA (réponse
// simulée) — ses remarques deviennent des commentaires de section signés
// « Relecteur IA » ; une nouvelle relecture remplace celles en suspens.
test('relecture par l’IA : remarques déposées en commentaires, remplacées à la relecture suivante', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-relecture-ia'))
  try {
    const sentSections: string[][] = []
    let round = 0
    await page.route('**/api/proofread-conops', (route) => {
      sentSections.push((route.request().postDataJSON() as { sections: { id: string }[] }).sections.map((s) => s.id))
      round++
      return route.fulfill({
        json:
          round === 1
            ? [
                { section: 'mission', category: 'vague', remark: '« Plus vite » ne se vérifie pas.', excerpt: 'plus vite', suggestion: 'Donner un seuil chiffré.' },
                { section: 'concept', category: 'jargon', remark: '« Cible » n’est pas défini pour l’exploitant.' },
              ]
            : [{ section: 'mission', category: 'clarity', remark: 'Phrase trop longue.' }],
      })
    })
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    await page.locator('.journey-nav button', { hasText: 'Rédiger' }).click()
    const conops = page.locator('.conops')
    const toc = conops.locator('.redige-toc')

    await conops.getByRole('button', { name: 'Actions du document' }).click()
    await conops.getByRole('button', { name: 'Faire relire (IA)' }).click()
    await expect(conops.getByRole('status').filter({ hasText: '2 remarques déposées en commentaires' })).toBeVisible()
    // Le document entier part à la relecture, section par section.
    expect(sentSections[0]).toEqual(expect.arrayContaining(['mission', 'actors', 'scenarios', 'glossary']))
    await expect(toc.locator('[data-toc="mission"] .toc-comments')).toHaveText('💬1')
    await expect(toc.locator('[data-toc="concept"] .toc-comments')).toHaveText('💬1')
    await toc.locator('[data-toc="mission"]').click()
    const comments = conops.locator('[data-comments="mission"]')
    await comments.getByRole('button', { name: /Commentaires/ }).click()
    await expect(comments).toContainText('Relecteur IA')
    await expect(comments).toContainText('Invérifiable — « Plus vite » ne se vérifie pas. Passage : « plus vite ». Suggestion : Donner un seuil chiffré.')

    await conops.getByRole('button', { name: 'Actions du document' }).click()
    await conops.getByRole('button', { name: 'Faire relire (IA)' }).click()
    await expect(conops.getByRole('status').filter({ hasText: 'Une remarque déposée en commentaires' })).toBeVisible()
    await expect(toc.locator('[data-toc="concept"] .toc-comments')).toHaveCount(0)
    await expect
      .poll(async () => ((await apiGetProduct(product.id)).conops.comments ?? []).map((c: { author?: string; text?: string }) => `${c.author} : ${c.text}`), { timeout: 5000 })
      .toEqual(['Relecteur IA : Clarté — Phrase trop longue.'])
  } finally {
    await apiDeleteProduct(product.id)
  }
})
