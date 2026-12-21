import { expect, test } from '@playwright/test'
import { apiCreateProject, apiDeleteProject, apiGetProject, apiSaveProject, gotoHome, uniqueName } from './helpers.js'

// Retour utilisateur : « quand on remplit les fiches Persona de nouveau
// persona créé, même quand on sauvegarde ça ne fonctionne pas ». Cause :
// un persona présent dans l'Actuel ET la Cible (la Cible copie l'Actuel)
// voyait sa fiche, modifiée d'un côté, écrasée par la copie inchangée de
// l'autre ; un persona créé dans la Cible seulement n'apparaissait pas
// dans l'écran Personas.

const actor = (id: string, name: string) => ({
  id, name, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [],
})
const phases = [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }]

test('fiche persona : enregistrée depuis l’écran Personas et depuis la mission, Actuel et Cible ; persona créé dans la Cible listé', async ({ page }) => {
  const sommelier = uniqueName('Sommelier')
  const barman = uniqueName('Barman')
  const missionName = uniqueName('e2e-mission-persona')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    actors: [actor('a1', sommelier)],
    phases,
    activities: [],
    interactions: [],
    target: { label: 'Cible', actors: [actor('a1', sommelier), actor('a2', barman)], phases, activities: [], interactions: [] },
  })
  const abouts = async () => {
    const p = await apiGetProject(mission.id)
    const about = (list: { name: string; about: string }[], name: string) => list.find((a) => a.name === name)?.about
    return [about(p.actors, sommelier), about(p.target.actors, sommelier), about(p.target.actors, barman)]
  }

  try {
    // Écran Personas + « Sauvegarder » : les deux copies du persona suivent.
    await gotoHome(page)
    await page.locator('.sidebar-actors').click()
    const select = page.locator('.actor-missions-screen .actor-select')
    await select.selectOption({ label: `${sommelier} (1 mission)` })
    await page.getByRole('button', { name: 'Voir la fiche' }).click()
    await page.locator('#actor-about').fill('Conseille les vins')
    await page.getByRole('button', { name: 'Sauvegarder' }).click()
    await expect.poll(abouts, { timeout: 5000 }).toEqual(['Conseille les vins', 'Conseille les vins', ''])
    await page.getByRole('button', { name: 'Fermer' }).click()

    // Persona créé dans la Cible seulement : listé, fiche enregistrée.
    await select.selectOption({ label: `${barman} (1 mission)` })
    await page.getByRole('button', { name: 'Voir la fiche' }).click()
    await page.locator('#actor-about').fill('Prépare les cocktails')
    await page.getByRole('button', { name: 'Sauvegarder' }).click()
    await expect.poll(abouts, { timeout: 5000 }).toEqual(['Conseille les vins', 'Conseille les vins', 'Prépare les cocktails'])
    await page.getByRole('button', { name: 'Fermer' }).click()

    // Dans la mission (variante Actuel, sauvegarde automatique).
    await page.locator('.project-list button', { hasText: missionName }).click()
    await page.locator('.tabs button', { hasText: 'Vue par persona' }).click()
    await page.getByRole('button', { name: 'Voir la fiche' }).click()
    await page.locator('#actor-about').fill('Choisit les accords mets-vins')
    await page.getByRole('button', { name: 'Fermer' }).click()
    await expect.poll(abouts, { timeout: 5000 }).toEqual(['Choisit les accords mets-vins', 'Choisit les accords mets-vins', 'Prépare les cocktails'])
  } finally {
    await apiDeleteProject(mission.id)
  }
})
