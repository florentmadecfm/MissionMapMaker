import { expect, test } from '@playwright/test'
import { API_BASE, apiCreateProduct, apiDeleteProduct, apiDeleteProject, gotoHome, uniqueName } from './helpers.js'

// Lot G5 de l'audit « simplifier, automatiser, favoriser l'IA » : mener
// l'entretien avec l'exploitant (mode Express), réponses gardées dans le
// navigateur, puis l'IA lit le compte rendu comme un brief (IA simulée).
test('entretien avec l’exploitant : réponses gardées, compte rendu envoyé à l’IA', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-entretien'))
  const missionName = uniqueName('Traiter un appel')
  let sent = ''
  await page.route('**/api/read-brief', (route) => {
    sent = (route.request().postDataJSON() as { brief: string }).brief
    return route.fulfill({ json: { hypotheses: [], missions: [{ name: missionName, description: 'L’opérateur décroche puis transfère.' }] } })
  })
  await page.route('**/api/generate', (route) =>
    route.fulfill({ json: { actors: [{ name: 'Opérateur' }], phases: [{ name: 'Décroché', order: 1 }], activities: [{ name: 'Décrocher', actorName: 'Opérateur', phaseName: 'Décroché' }], interactions: [] } }),
  )
  for (const path of ['propose-target', 'generate-conops-scenarios', 'review-conops', 'draft-conops-fields', 'proofread-conops'])
    await page.route(`**/api/${path}`, (route) => route.fulfill({ json: path === 'propose-target' ? { activities: [], interactions: [] } : [] }))
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  let createdId: string | undefined
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${product.id}"]`).click()
    const express = page.locator('.express')
    await express.getByRole('tab', { name: 'Mener un entretien' }).click()
    const interview = express.locator('.ai-interview')
    const submit = interview.getByRole('button', { name: '✨ Préparer le CONOPS à partir de l’entretien' })
    await interview.getByLabel('Personne interrogée').fill('chef de salle')
    await interview.locator('[data-question="mission"] textarea').fill('L’opérateur décroche, qualifie puis transfère au service compétent.')
    await expect(submit).toBeDisabled()
    await interview.locator('[data-question="irritants"] textarea').fill('3 appels sur 10 transférés plus d’une fois.')
    await interview.locator('[data-question="success"] textarea').fill('Moyens engagés en moins de 2 minutes.')
    await expect(interview).toContainText('3 / 10 réponses')

    // Les réponses survivent à un rechargement (entretien en plusieurs fois).
    await page.reload()
    await page.locator(`.project-list .project-group-title[data-product-id="${product.id}"]`).click()
    await express.getByRole('tab', { name: 'Mener un entretien' }).click()
    await expect(interview.locator('[data-question="success"] textarea')).toHaveValue('Moyens engagés en moins de 2 minutes.')

    await submit.click()
    await expect(express.locator('[data-stage="brief"]')).toHaveClass(/ai-stage-done/)
    expect(sent).toContain('Compte rendu d’entretien avec l’exploitant (chef de salle).')
    expect(sent).toContain('### Qu’est-ce qui coince aujourd’hui ?\n3 appels sur 10 transférés plus d’une fois.')
    await expect(express.locator('[data-stage="maps"]')).toHaveClass(/ai-stage-done/)
    const missions = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; name: string }>
    createdId = missions.find((m) => m.name === missionName)?.id
    expect(createdId).toBeTruthy()
  } finally {
    if (createdId) await apiDeleteProject(createdId)
    await apiDeleteProduct(product.id)
  }
})
