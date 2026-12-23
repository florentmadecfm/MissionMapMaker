import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiSaveProject,
  openMission,
  uniqueName,
} from './helpers.js'

// Dégradation gracieuse de la génération assistée quand aucune clé API
// n'est configurée (état par défaut, y compris en CI — voir
// cmd/server/main.go, setupGenerateService) : le message explicite
// s'affiche au lieu de planter. Ne couvre jamais un vrai appel LLM (coût,
// non-déterminisme, clé API à gérer en secret CI — voir le plan tests/
// CI) : seule cette dégradation l'est.
test('génération sans clé API configurée affiche le message "non configuré" au lieu de planter', async ({ page }) => {
  const missionName = uniqueName('e2e-generation-non-configuree')
  const mission = await apiCreateProject(missionName)

  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))

  try {
    await openMission(page, missionName)
    await page.getByRole('button', { name: 'Générer (langage naturel)' }).click()
    await page.locator('.nl-input textarea').fill('Le fonctionnement d\'un restaurant : le client entre, commande, mange, paie.')
    await page.getByRole('button', { name: 'Générer', exact: true }).click()

    await expect(page.getByText(/Génération indisponible : aucune clé API n'est configurée/)).toBeVisible({ timeout: 10000 })
    expect(errors).toEqual([])
  } finally {
    await apiDeleteProject(mission.id)
  }
})

// Chaîne automatique SSS → User Stories → tests (ProjectShell.
// runAutoSpecPipeline) : sans clé, "+ Créer la cible" d'une mission liée
// explique pourquoi rien n'a été généré ; pour une mission non liée, la
// Cible est créée et le message dit comment obtenir la chaîne.
test('« + Créer la cible » explique pourquoi SSS/User Stories/tests ne sont pas générés (sans clé, ou mission non liée)', async ({ page }) => {
  const product = await apiCreateProduct(uniqueName('e2e-produit-sans-cle'))
  const linkedName = uniqueName('e2e-mission-liee-sans-cle')
  const unlinkedName = uniqueName('e2e-mission-non-liee')
  const linked = await apiCreateProject(linkedName)
  const base = {
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'act1', name: 'Commander', actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  }
  await apiSaveProject({ ...linked, ...base, productId: product.id })
  const unlinked = await apiCreateProject(unlinkedName)
  await apiSaveProject({ ...unlinked, ...base })

  try {
    await openMission(page, linkedName)
    await page.getByRole('button', { name: '+ Créer la cible' }).click()
    const banner = page.locator('.spec-pipeline-status')
    await expect(banner).toHaveAttribute('data-kind', 'error', { timeout: 10000 })
    await expect(banner).toContainText("aucune clé API n'est configurée")
    expect((await apiGetProduct(product.id)).specifications).toEqual([])

    await openMission(page, unlinkedName)
    await page.getByRole('button', { name: '+ Créer la cible' }).click()
    await expect(banner).toHaveAttribute('data-kind', 'info')
    await expect(banner).toContainText("n'est liée à aucun produit")
    await banner.getByRole('button', { name: 'Fermer' }).click()
    await expect(banner).toHaveCount(0)
  } finally {
    await apiDeleteProject(linked.id)
    await apiDeleteProject(unlinked.id)
    await apiDeleteProduct(product.id)
  }
})
