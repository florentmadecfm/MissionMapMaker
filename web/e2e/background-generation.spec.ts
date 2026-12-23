import ExcelJS from 'exceljs'
import { expect, test } from '@playwright/test'
import { apiClearLlm, apiConfigureLlm, startFakeLlm } from './fakeLlm.js'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProduct, apiSaveProject, gotoHome, missionSubTab, uniqueName, selectProduct } from './helpers.js'

// Demandes utilisateur couvertes ici :
// - « quand on lance la génération des specs, même si on change d'onglet
//   il faut que le processus de génération continue » ;
// - « qu'on soit au niveau du produit ou de la mission map il faut un
//   bouton pour exporter toutes ces specs ».
// Faux fournisseur LLM (fakeLlm.ts) avec une latence, le temps de changer
// d'onglet et de vue pendant la génération.

function handler(toolName: string, input: any) {
  switch (toolName) {
    case 'propose_specifications':
      return {
        specifications: input.activities.map((a: { name: string; actorName: string }) => ({
          activityName: a.name,
          actorName: a.actorName,
          text: `Le système doit permettre au ${a.actorName.toLowerCase()} de « ${a.name} » en moins de 30 secondes.`,
        })),
      }
    case 'propose_user_stories':
      return {
        userStories: input.specifications.map((s: { code: string }) => ({
          specificationCode: s.code,
          title: `Parcours ${s.code}`,
          asA: 'client attablé',
          iWant: 'agir depuis mon téléphone',
          soThat: 'être servi en moins de 10 minutes',
          scenarios: [
            { title: 'Nominal', edgeCase: false, given: ['une table identifiée'], when: ['le client valide'], then: ['la demande part'] },
            { title: 'Réseau coupé', edgeCase: true, given: ['aucune connexion'], when: ['le client valide'], then: ['un message explique comment réessayer'] },
          ],
          acceptanceCriteria: ['Service en moins de 10 minutes'],
        })),
      }
    case 'propose_test_scenarios':
      return {
        scenarios: [
          ...input.specifications.map((s: { code: string }) => ({
            specificationCode: s.code,
            title: `Vérifier ${s.code}`,
            steps: [{ action: 'Exécuter', expectedResult: 'OK' }],
            acceptanceCriteria: ['Moins de 30 s'],
          })),
          ...(input.userStories ?? []).map((us: { code: string; specificationCode: string }) => ({
            specificationCode: us.specificationCode,
            userStoryCode: us.code,
            title: `Valider ${us.code}`,
            steps: [{ action: 'Jouer les scénarios', expectedResult: 'Tous passent' }],
            acceptanceCriteria: ['Nominal et cas limites passent'],
          })),
        ],
      }
    default:
      throw new Error(`outil inattendu : ${toolName}`)
  }
}

const base = {
  actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
  phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
  interactions: [],
}
const activity = (id: string, name: string, order: number, traceLinks: string[] = []) => ({
  id, name, actorId: 'a1', phaseId: 'ph1', order, column: order, subRow: 0, offsetX: 0, offsetY: 0, description: '',
  userStories: [], traceLinks, painPoints: [], kpiLinks: [],
})

test('une génération lancée depuis le produit continue quand on change de vue et d’onglet', async ({ page }) => {
  const llm = await startFakeLlm(handler, { delayMs: 700 })
  await apiConfigureLlm(llm.url)
  const productName = uniqueName('e2e-produit-fond')
  const product = await apiCreateProduct(productName)
  const missionName = uniqueName('e2e-mission-fond')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    ...base,
    productId: product.id,
    activities: [],
    target: { label: 'Cible', ...base, activities: [activity('x1', 'Commander', 0), activity('x2', 'Payer', 1)] },
  })

  try {
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await selectProduct(page, { name: productName })
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    await page.getByRole('button', { name: /Proposer les SSS/ }).click()
    const banner = page.locator('.spec-pipeline-status')
    await expect(banner).toHaveAttribute('data-kind', 'running')

    // On quitte l'étape pendant la génération : la mission (rattachée)
    // s'ouvre dans le parcours, sur sa Carte. Le bandeau (global) suit la
    // progression.
    await page.locator('.project-list button', { hasText: missionName }).click()
    await expect(page.locator('.journey-workspace')).toBeVisible()
    await expect(banner).toHaveAttribute('data-kind', 'running')
    await expect(banner).toHaveAttribute('data-kind', 'done', { timeout: 30000 })
    await expect(banner).toContainText('2 SSS proposées')

    const saved = await apiGetProduct(product.id)
    expect(saved.specifications).toHaveLength(2)
    expect(saved.userStories).toHaveLength(2)
    expect(saved.testScenarios).toHaveLength(4)
    // Mission ouverte pendant la génération : liens posés dans son état,
    // enregistrés par sa sauvegarde automatique.
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.activities.map((a: { traceLinks: string[] }) => a.traceLinks.length), {
        timeout: 5000,
      })
      .toEqual([1, 1])
    await page.locator('.variant-toggle-target').click()
    await expect(page.locator('.react-flow__node-activity[data-id="x1"] .activity-card-meta')).toContainText('1 US')
  } finally {
    await apiClearLlm()
    await llm.close()
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})

test('une génération de User Stories lancée depuis Exiger continue quand on change d’étape', async ({ page }) => {
  const llm = await startFakeLlm(handler, { delayMs: 700 })
  await apiConfigureLlm(llm.url)
  const productName = uniqueName('e2e-produit-fond-us')
  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    specifications: [{ id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Commander depuis la table.', status: 'draft', priority: 'must' }],
  })
  const missionName = uniqueName('e2e-mission-fond-us')
  const mission = await apiCreateProject(missionName)
  await apiSaveProject({
    ...mission,
    ...base,
    productId: product.id,
    activities: [],
    target: { label: 'Cible', ...base, activities: [activity('x1', 'Commander', 0, ['s1'])] },
  })

  try {
    // L'onglet « Spécifications et VV » de la mission n'existe plus : les
    // User Stories se génèrent à l'étape Exiger du produit.
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await selectProduct(page, { name: productName })
    const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()
    await step('Exiger')
    await page.locator('.tabs.subtabs button', { hasText: 'User Stories' }).click()
    await page.getByRole('button', { name: /Générer les User Stories/ }).click()
    const banner = page.locator('.spec-pipeline-status')
    await expect(banner).toHaveAttribute('data-kind', 'running')

    // Changement d'étape (et de mission) pendant la génération.
    await step('Cartographier')
    await missionSubTab(page, 'Édition')
    await expect(banner).toHaveAttribute('data-kind', 'done', { timeout: 30000 })
    const saved = await apiGetProduct(product.id)
    expect(saved.userStories.map((us: { code: string }) => us.code)).toEqual(['US-001'])
    expect(saved.testScenarios.length).toBeGreaterThan(0)

    await step('Exiger')
    await page.locator('.tabs.subtabs button', { hasText: 'User Stories (1 · 1 SSS)' }).click()
    await expect(page.locator('.user-story-card')).toHaveCount(1)
  } finally {
    await apiClearLlm()
    await llm.close()
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})

async function readWorkbook(path: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(path)
  return wb
}

test('export Excel des spécifications : cumul des missions, ou restreint à une mission (périmètre)', async ({ page }) => {
  const productName = uniqueName('e2e-produit-export')
  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    specifications: [
      { id: 's1', code: 'SSS-001', type: 'StakeholderNeed', text: 'Exigence de la mission 1', status: 'draft', priority: 'must' },
      { id: 's2', code: 'SSS-002', type: 'StakeholderNeed', text: 'Exigence de la mission 2', status: 'draft', priority: 'must' },
    ],
    userStories: [
      {
        id: 'u1', code: 'US-001', specificationId: 's1', title: 'Commander', asA: 'client', iWant: 'commander', soThat: 'être servi en moins de 10 minutes',
        scenarios: [{ title: 'Nominal', edgeCase: false, given: ['une table'], when: ['je valide'], then: ['la commande part'] }],
        acceptanceCriteria: ['Service en moins de 10 minutes'], status: 'draft',
      },
    ],
    testScenarios: [{ id: 't1', code: 'TC-001', title: 'Test', specificationId: 's1', userStoryId: 'u1', steps: [], acceptanceCriteria: ['OK'], status: 'draft' }],
  })
  const m1Name = uniqueName('e2e-mission-export-1')
  const m1 = await apiCreateProject(m1Name)
  const m2 = await apiCreateProject(uniqueName('e2e-mission-export-2'))
  await apiSaveProject({ ...m1, ...base, productId: product.id, activities: [], target: { label: 'Cible', ...base, activities: [activity('x1', 'Commander', 0, ['s1'])] } })
  await apiSaveProject({ ...m2, ...base, productId: product.id, activities: [], target: { label: 'Cible', ...base, activities: [activity('y1', 'Payer', 0, ['s2'])] } })

  try {
    // Produit : les SSS des deux missions.
    await gotoHome(page)
    await page.locator('.sidebar-products').click()
    await selectProduct(page, { name: productName })
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    await page.locator('.tabs.subtabs button', { hasText: 'Export et Robot Framework' }).click()
    let download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Exporter les spécifications (Excel)' }).click()
    let wb = await readWorkbook((await (await download).path())!)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Synthèse', 'SSS', 'User Stories Gherkin', 'Tests V&V'])
    expect(wb.getWorksheet('SSS')!.rowCount).toBe(3)
    expect(String(wb.getWorksheet('User Stories Gherkin')!.getRow(2).getCell(8).value)).toContain('Fonctionnalité: US-001 — Commander')

    // Sélecteur « Mission » d'Exiger : seulement ce que trace sa Cible.
    await page.getByLabel('Périmètre des exigences').selectOption({ label: m1Name })
    download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Exporter les spécifications (Excel)' }).click()
    wb = await readWorkbook((await (await download).path())!)
    const sss = wb.getWorksheet('SSS')!
    expect(sss.rowCount).toBe(2)
    expect(sss.getRow(2).getCell(1).value).toBe('SSS-001')
    expect(sss.getRow(2).getCell(8).value).toBe(m1Name)
  } finally {
    await apiDeleteProject(m1.id)
    await apiDeleteProject(m2.id)
    await apiDeleteProduct(product.id)
  }
})
