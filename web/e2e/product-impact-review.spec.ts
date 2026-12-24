import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiSaveProduct, apiSaveProject, gotoHome, uniqueName, openProduct } from './helpers.js'

// Régression directe sur la demande : "quand on lie une nouvelle mission à
// un produit, il faut relancer la génération des SSS et VV du système en
// prenant en compte les différentes missions" — un bandeau d'impact
// apparaît dans "Spécification et VV" dès qu'une mission est liée depuis
// l'écran Produits, et se vide soit en lançant l'analyse (bouton "Analyser
// l'impact", qui réutilise le même appel IA que "Proposer les SSS…", testé
// ailleurs — ici sans clé API, qui affiche le message habituel "non
// configuré" sans planter) soit en l'ignorant explicitement.
test('lier une nouvelle mission fait apparaître un bandeau d\'impact, "Ignorer" le vide sans appel IA', async ({ page }) => {
  const productName = uniqueName('e2e-produit-impact')
  const mission1Name = uniqueName('e2e-mission-impact-1')
  const mission2Name = uniqueName('e2e-mission-impact-2')

  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    specifications: [
      {
        id: 'spec1',
        code: 'SSS-001',
        type: 'StakeholderNeed',
        text: 'Le système doit permettre au client de commander depuis la table.',
        status: 'approved',
        priority: 'must',
      },
    ],
  })

  const mission1 = await apiCreateProject(mission1Name)
  const base1 = {
    productId: product.id,
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'act1', name: 'Commander depuis la table', actorId: 'a1', phaseId: 'p1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: ['spec1'], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  }
  await apiSaveProject({ ...mission1, ...base1, target: { label: 'Cible', ...base1 } })

  // Mission 2 : PAS ENCORE liée au produit (liée plus bas via l'UI, geste
  // que ce test exerce explicitement plutôt que de court-circuiter via
  // l'API comme product-spec-vv.spec.ts).
  const mission2 = await apiCreateProject(mission2Name)
  const base2 = {
    actors: [{ id: 'a2', name: 'Client', color: '#059669', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'p2', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'act2', name: 'Commander par téléphone', actorId: 'a2', phaseId: 'p2', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  }
  await apiSaveProject({ ...mission2, ...base2, target: { label: 'Cible', ...base2 } })

  try {
    await gotoHome(page)
    await openProduct(page, { name: productName })

    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    await expect(page.locator('.impact-review-banner')).toHaveCount(0)

    // Lie la mission 2 depuis l'onglet Stratégie (section "Missions rattachées").
    await page.locator('.tabs button', { hasText: 'Cartographier' }).click()
    // Cartographier › « + Ajouter une mission » › « Mission existante » :
    // une ligne par mission, bouton « Rattacher ».
    await page.locator('.carto-missions-toggle').click()
    await page.locator('.carto-missions-panel').getByRole('tab', { name: /^Mission existante/ }).click()
    await page.locator('.carto-linkable-list li', { hasText: mission2Name }).getByRole('button', { name: 'Rattacher' }).click()
    // Rattachée : elle a son onglet, et le panneau se referme.
    await expect(page.locator('.carto-mission-tabs [role="tab"]', { hasText: mission2Name })).toBeVisible()
    await expect(page.locator('.carto-missions-panel')).toHaveCount(0)

    // Le bandeau d'impact apparaît, avec le nom de la mission fraîchement
    // liée ET le DELTA exact qu'elle apporte (acteur + phase + nom, voir
    // activityDelta.ts) : son activité "Commander par téléphone" n'a pas
    // d'équivalent dans la mission 1 déjà liée ("Commander depuis la
    // table", même acteur/phase mais nom différent) — bouton "Analyser
    // l'impact" donc activé (demande explicite : n'analyser que ce qui
    // est réellement nouveau, jamais tout le produit).
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()
    const banner = page.locator('.impact-review-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText(mission2Name)
    await expect(banner).toContainText('1 nouvelle activité')
    await expect(banner).toContainText('Commander par téléphone')
    await expect(page.getByRole('button', { name: "Analyser l'impact" })).toBeEnabled()

    const productAfterLink = await apiGetProduct(product.id)
    expect(productAfterLink.pendingImpactReviewMissionIds).toEqual([mission2.id])

    // "Ignorer" : vide la liste côté produit sans appel IA (aucune clé
    // configurée en e2e — si un appel partait, generateNotConfigured
    // s'afficherait, jamais le cas ici). Passe par onChange/setDraftDirty
    // (autosave débouncée, ProductsScreen.tsx), pas une sauvegarde
    // immédiate : laisse le débounce (900ms) passer avant de vérifier côté
    // API, même convention que products-autosave.spec.ts.
    await page.getByRole('button', { name: 'Ignorer' }).click()
    await expect(banner).toHaveCount(0)
    await expect(page.locator('.nl-warning', { hasText: 'aucune clé API' })).toHaveCount(0)
    await page.waitForTimeout(1300)

    const productAfterDismiss = await apiGetProduct(product.id)
    expect(productAfterDismiss.pendingImpactReviewMissionIds).toEqual([])
  } finally {
    await apiDeleteProject(mission1.id)
    await apiDeleteProject(mission2.id)
    await apiDeleteProduct(product.id)
  }
})

// Signalement utilisateur : juste après avoir lié une mission, les boutons
// "Analyser l'impact"/"Proposer les SSS…" restaient grisés SANS aucune
// explication — cause réelle : la mission liée n'avait pas encore de
// variante Cible (geste "+ Créer la cible" explicite côté mission, jamais
// automatique), donc aucune activité à envoyer au LLM. Le bouton reste à
// raison désactivé (rien à générer), mais un message doit maintenant dire
// pourquoi et quoi faire.
test("bouton grisé sans variante Cible : un message explique pourquoi et quoi faire", async ({ page }) => {
  const productName = uniqueName('e2e-produit-sans-cible')
  const missionName = uniqueName('e2e-mission-sans-cible')

  const product = await apiCreateProduct(productName)
  const mission = await apiCreateProject(missionName)
  const base = {
    productId: product.id,
    actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] }],
    phases: [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [
      { id: 'act1', name: 'Commander', actorId: 'a1', phaseId: 'p1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [] },
    ],
    interactions: [],
  }
  // PAS de `target` : reproduit une mission jamais basculée en Cible.
  await apiSaveProject({ ...mission, ...base })
  await apiSaveProduct({ ...product, pendingImpactReviewMissionIds: [mission.id] })

  try {
    await gotoHome(page)
    await openProduct(page, { name: productName })
    await page.locator('.tabs button', { hasText: 'Spécification et VV' }).click()

    await expect(page.locator('.impact-review-banner')).toBeVisible()
    await expect(page.getByRole('button', { name: "Analyser l'impact" })).toBeDisabled()
    await expect(page.getByRole('button', { name: /Proposer les SSS/ })).toBeDisabled()

    const explanation = page.locator('.placeholder', { hasText: 'Aucune activité Cible disponible' })
    await expect(explanation).toBeVisible()
    await expect(explanation).toContainText(missionName)
    await expect(explanation).toContainText('Créer la cible')
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
