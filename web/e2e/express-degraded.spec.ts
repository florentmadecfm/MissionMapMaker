import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiSaveProduct, apiSaveProject, gotoHome, uniqueName } from './helpers.js'

// Lot I2 de l'audit qualité du CONOPS produit : un CONOPS validé ne
// décrivait que le nominal et la charge, et l'objection « Wifi en panne »
// était seulement acceptée comme risque. La couverture (un nominal et une
// panne ou exception par mission) est essentielle ; dans « Vérifier », la
// case manquante se demande à l'IA, et une objection se traite par un
// scénario dont l'IA rédige la fiche (IA simulée).
test('Vérifier : cas à couvrir proposés par l’IA, objections traitées par des scénarios — une seule demande pour leurs fiches', async ({ page }) => {
  const created = await apiCreateProduct(uniqueName('e2e-produit-degrade'))
  const missionName = uniqueName('Servir un client')
  const mission = await apiCreateProject(missionName)
  const actor = (id: string, name: string) => ({ id, name, color: '#4f46e5', description: `${name} de la salle.`, subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [] })
  const activity = (id: string, name: string, actorId: string, order: number) => ({
    id, name, actorId, phaseId: 'ph1', order, column: order, subRow: 0, offsetX: 0, offsetY: 0, description: '', userStories: [], traceLinks: [], painPoints: [], kpiLinks: [],
  })
  const variant = {
    actors: [actor('a1', 'Client'), actor('a2', 'Serveur')],
    phases: [{ id: 'ph1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
    activities: [activity('x1', 'Commander depuis le QR code', 'a1', 0), activity('x2', 'Recevoir la commande', 'a2', 1)],
    interactions: [],
  }
  await apiSaveProject({ ...mission, productId: created.id, ...variant, target: variant })
  const product = await apiGetProduct(created.id)
  await apiSaveProduct({
    ...product,
    conops: {
      ...product.conops,
      scenarios: [
        {
          id: 's1',
          code: 'SCN-001',
          title: 'Commande à table',
          kind: 'nominal',
          missionId: mission.id,
          trigger: 'Un client s’assoit.',
          decisionPoint: { who: 'Serveur' },
          outcome: 'La commande part en cuisine.',
          successCriterion: 'En moins de 2 minutes.',
          steps: [],
          needs: [],
          specificationIds: [],
        },
      ],
      challenges: [
        { id: 'c1', code: 'OBJ-001', title: 'Wifi en panne', text: 'Que devient la commande sans réseau ?', category: 'failure', status: 'open' },
        { id: 'c2', code: 'OBJ-002', title: 'Client sans téléphone', text: 'Et le client qui n’a pas de téléphone ?', category: 'gap', status: 'open' },
      ],
    },
  })
  const asked: string[] = []
  await page.route('**/api/generate-conops-scenarios', (route) => {
    const focus = (route.request().postDataJSON() as { focus?: { mission: string; kind: string } }).focus
    asked.push(`${focus?.mission}:${focus?.kind}`)
    return route.fulfill({
      json: [
        {
          title: 'La cuisine ne reçoit plus les commandes',
          kind: focus?.kind,
          mission: focus?.mission,
          trigger: 'L’écran de la cuisine s’éteint.',
          decisionPoint: { who: 'Serveur' },
          outcome: 'Les commandes passent sur papier.',
          successCriterion: 'Aucune commande perdue.',
          steps: [],
          needs: [],
        },
      ],
    })
  })
  const drafted: string[][] = []
  await page.route('**/api/draft-conops-fields', (route) => {
    const body = route.request().postDataJSON() as { fields: { key: string }[] }
    drafted.push(body.fields.map((f) => f.key))
    return route.fulfill({ json: body.fields.map((f) => ({ key: f.key, text: f.key.endsWith(':decisionWho') ? 'Serveur' : `${f.key.split(':').pop()} rédigé par l’IA.` })) })
  })
  await page.addInitScript(() => localStorage.setItem('mmm-journey-mode', 'express'))
  try {
    await gotoHome(page)
    await page.locator(`.project-list .project-group-title[data-product-id="${created.id}"]`).click()
    const verify = page.locator('[data-express="verifier"]')
    const missing = verify.locator('.express-missing')
    await expect(missing.locator('[data-check="coverage"]')).toBeVisible()
    await missing.locator('[data-check="coverage"]').getByRole('button', { name: 'Régler ci-dessous' }).click()

    // La case manquante (une panne) est demandée à l'IA, ciblée.
    const gaps = verify.getByRole('region', { name: 'Cas à couvrir' })
    await expect(gaps).toContainText(`« ${missionName} » — ni panne ni exception`)
    await gaps.getByRole('button', { name: '✨ Proposer les scénarios manquants' }).click()
    await expect(gaps).toHaveCount(0)
    await expect(missing.locator('[data-check="coverage"]')).toHaveCount(0)
    expect(asked).toEqual([`${missionName}:failure`])

    // L'objection se traite par un scénario de panne, sans raison à taper :
    // l'IA rédige sa fiche, à relire. Lot J2 : deux objections traitées
    // d'affilée — une seule demande rédige les deux fiches.
    const triage = verify.getByRole('region', { name: 'Objections à trancher' })
    await triage.locator('li[data-challenge="OBJ-001"]').getByRole('button', { name: '✨ Traiter par un scénario de panne' }).click()
    await triage.locator('li[data-challenge="OBJ-002"]').getByRole('button', { name: '✨ Traiter par un scénario', exact: true }).click()
    await expect(triage).toHaveCount(0)
    await expect
      .poll(async () => {
        const c = (await apiGetProduct(created.id)).conops
        const born = c.scenarios.find((sc: { code: string }) => sc.code === 'SCN-003')
        const other = c.scenarios.find((sc: { code: string }) => sc.code === 'SCN-004')
        return [c.challenges[0].status, c.challenges[0].reason, born?.kind, born?.title, born?.trigger, born?.decisionPoint?.who, (c.aiPending ?? []).includes(`scenario:${born?.id}`), other?.kind, other?.trigger]
      }, { timeout: 8000 })
      .toEqual(['retained', 'Traitée par le scénario SCN-003.', 'failure', 'Wifi en panne', 'trigger rédigé par l’IA.', 'Serveur', true, 'exception', 'trigger rédigé par l’IA.'])
    expect(drafted).toHaveLength(1)
    expect(drafted[0].filter((k) => k.endsWith(':trigger'))).toHaveLength(2)
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(created.id)
  }
})
