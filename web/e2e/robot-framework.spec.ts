import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  apiCreateProduct,
  apiCreateProject,
  apiDeleteProduct,
  apiDeleteProject,
  apiGetProduct,
  apiSaveProduct,
  apiSaveProject,
  gotoHome,
  openMission,
  uniqueName,
} from './helpers.js'

// Demande utilisateur : « il faut pouvoir exporter les tests au format
// Robot Framework et avoir un connecteur pour les importer directement
// dans le bon projet Robot Framework » — décisions : connecteur « dossier
// local » (le serveur écrit dans le dossier du projet, ici sous le dossier
// temporaire autorisé par MMM_ROBOT_ROOTS, voir playwright.config.ts), une
// suite par SSS, tests V&V en mots-clés + scénarios Gherkin en BDD.

const base = {
  actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
  phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
  interactions: [],
}
const activity = (id: string, name: string, traceLinks: string[]) => ({
  id, name, actorId: 'a1', phaseId: 'ph1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
  userStories: [], traceLinks, painPoints: [], kpiLinks: [],
})

test('export Robot Framework (archive) et envoi direct dans le dossier du projet de tests', async ({ page }) => {
  const productName = uniqueName('e2e-produit-robot')
  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    specifications: [
      { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Commander depuis la table.', status: 'draft', priority: 'must' },
      { id: 's2', code: 'SSS-002', type: 'StakeholderNeed', text: 'Payer à table.', status: 'draft', priority: 'must' },
    ],
    userStories: [
      {
        id: 'u1', code: 'US-001', specificationId: 's1', title: 'Commander', asA: 'client', iWant: 'commander', soThat: 'être servi en moins de 10 minutes',
        scenarios: [{ title: 'Nominal', edgeCase: false, given: ['une table identifiée', 'un menu chargé'], when: ['je valide'], then: ['la commande part'] }],
        acceptanceCriteria: ['Service en moins de 10 minutes'], status: 'draft',
      },
    ],
    testScenarios: [
      { id: 't1', code: 'TC-001', title: 'Commande', specificationId: 's1', steps: [{ action: 'Valider la commande', expectedResult: 'Le ticket sort en cuisine' }], acceptanceCriteria: [], status: 'draft' },
      { id: 't2', code: 'TC-002', title: 'Paiement', specificationId: 's2', steps: [{ action: 'Payer', expectedResult: 'Reçu envoyé' }], acceptanceCriteria: [], status: 'draft' },
    ],
  })
  const missionName = uniqueName('e2e-mission-robot')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({ ...mission, ...base, productId: product.id, activities: [], target: { label: 'Cible', ...base, activities: [activity('x1', 'Commander', ['s1'])] } })
  const robotDir = path.join(mkdtempSync(path.join(tmpdir(), 'mmm-robot-e2e-')), 'tests', 'pulse')

  try {
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await page.locator('.products-select').selectOption({ label: productName })
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    await page.locator('.tabs.subtabs button', { hasText: 'Export et Robot Framework' }).click()
    const panel = page.locator('.robot-export')

    // 1. Archive : tout le produit.
    let download = page.waitForEvent('download')
    await panel.getByRole('button', { name: 'Exporter les tests (Robot Framework)' }).click()
    let file = await download
    expect(file.suggestedFilename()).toMatch(/^e2e-produit-robot-[a-z0-9-]+-robot-framework\.zip$/)
    expect((await readFile((await file.path())!)).subarray(0, 2).toString()).toBe('PK')

    // 2. Connecteur : sans dossier, l'envoi est impossible ; un dossier hors
    //    des racines autorisées est refusé avec un message explicite.
    const send = panel.getByRole('button', { name: 'Envoyer vers le projet Robot Framework' })
    await expect(send).toBeDisabled()
    const dirInput = panel.getByLabel('Dossier du projet Robot Framework')
    await dirInput.fill('/opt/pulse-robot-e2e-interdit')
    await send.click()
    await expect(panel.getByRole('alert')).toContainText('hors des dossiers où le serveur peut écrire')

    // 3. Dossier autorisé (créé au besoin), envoyé AUSSITÔT après la
    //    frappe : c'est le produit affiché qui est exporté.
    await dirInput.fill(robotDir)
    await send.click()
    const report = panel.getByRole('status')
    await expect(report).toContainText(`Envoyé dans ${robotDir} (dossier créé) : 3 suites créées`)
    await expect(report).toContainText('nouveaux mots-clés à implémenter ajoutés')
    const suite = readFileSync(path.join(robotDir, 'SSS-001.robot'), 'utf8')
    expect(suite).toContain('Language: French')
    expect(suite).toContain('    Étant donné une table identifiée\n    Et un menu chargé\n    Lorsque je valide\n    Alors la commande part')
    expect(suite).toContain('    Valider la commande\n    Vérifier que le ticket sort en cuisine')
    expect(suite).toContain(`Activité (Cible) : Commander — Client (mission ${missionName})`)
    const resourcePath = path.join(robotDir, 'resources', `${productName.toLowerCase()}.resource`)
    expect(readFileSync(resourcePath, 'utf8')).toContain('Skip    Mot-clé à implémenter : Valider la commande')
    // Dossier enregistré avec le produit (sauvegarde automatique).
    await expect.poll(async () => (await apiGetProduct(product.id)).robotFrameworkDir, { timeout: 5000 }).toBe(robotDir)

    // 4. L'équipe implémente un mot-clé ; un nouvel envoi ne le touche pas.
    const implemented = readFileSync(resourcePath, 'utf8').replace(
      /Valider la commande\n(    .*\n)+/,
      'Valider la commande\n    Log    implémenté par l’équipe\n',
    )
    writeFileSync(resourcePath, implemented)

    // 5. Onglet de la mission : archive restreinte à sa Cible ; l'envoi
    //    (tout le produit) ne réécrit rien qui n'a pas changé.
    await openMission(page, missionName)
    await page.getByRole('button', { name: 'Spécifications et VV' }).click()
    const missionPanel = page.locator('.mission-specs .robot-export')
    await expect(missionPanel).toContainText(`l’envoi, ceux de tout le produit, dans ${robotDir}`)
    download = page.waitForEvent('download')
    await missionPanel.getByRole('button', { name: 'Exporter les tests (Robot Framework)' }).click()
    file = await download
    expect(file.suggestedFilename()).toMatch(/^e2e-produit-robot-[a-z0-9-]+-e2e-mission-robot-[a-z0-9-]+-robot-framework\.zip$/)
    await missionPanel.getByRole('button', { name: 'Envoyer vers le projet Robot Framework' }).click()
    await expect(missionPanel.getByRole('status')).toContainText('3 inchangées ; aucun nouveau mot-clé')
    expect(readFileSync(resourcePath, 'utf8')).toBe(implemented)
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
