import { expect, test } from '@playwright/test'
import { gotoHome } from './helpers.js'

// Passe « code mort et tests » : l'onglet « Avancé » des Paramètres
// regroupe Prompts et Skills ; chacun sert les 14 tâches de
// génération, chacune avec son texte par défaut servi par le serveur.
// Consultation seulement : enregistrer écrirait la configuration du
// serveur partagée par toute la suite.
test('Paramètres › Avancé : prompts et skills des 14 tâches, textes par défaut servis', async ({ page }) => {
  await gotoHome(page)
  await page.getByRole('button', { name: 'Options' }).click()
  await page.getByRole('button', { name: 'Paramètres' }).click()
  const modal = page.locator('.modal', { has: page.getByRole('heading', { name: 'Paramètres' }) })
  await modal.locator('nav.tabs').getByRole('button', { name: 'Avancé', exact: true }).click()
  const advanced = modal.locator('.settings-advanced')
  await expect(advanced.getByRole('tab', { name: 'Prompts (contexte et objectif)' })).toHaveAttribute('aria-selected', 'true')

  const tasks = advanced.locator('.sub-tabs button')
  await expect(tasks).toHaveCount(14)
  await tasks.filter({ hasText: 'Du brief au CONOPS' }).click()
  await expect(advanced.locator('.skill-card h3')).toHaveText('Du brief au CONOPS — contexte & objectif')
  await expect(advanced.locator('.skill-card .status-badge')).toHaveText('Par défaut')
  await expect(advanced.locator('.skill-card textarea')).not.toHaveValue('')

  await advanced.getByRole('tab', { name: 'Skills (méthode)' }).click()
  await expect(tasks).toHaveCount(14)
  await tasks.filter({ hasText: 'Cible' }).first().click()
  await expect(advanced.locator('.skill-card h3')).toContainText('Cible')
  await expect(advanced.locator('.skill-card textarea')).not.toHaveValue('')
})
