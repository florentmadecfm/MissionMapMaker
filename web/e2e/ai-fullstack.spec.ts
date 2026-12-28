import { expect, test } from '@playwright/test'
import { API_BASE, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiCreateProduct, gotoHome, openProduct, uniqueName } from './helpers.js'
import { apiClearLlm, apiConfigureLlm, startFakeLlm, type FakeLlmHandler } from './fakeLlm.js'

// Passe « code mort et tests » : « Partir d'un brief » de bout en bout, à
// travers le vrai serveur (service, client Mistral, normalisation des
// réponses) — là où ai-brief.spec.ts simule les routes /api côté
// navigateur. Le faux fournisseur répond selon l'outil demandé ; chaque
// étape (brief, carte, Cible, scénarios, revue, champs, relecture) passe
// donc par son outil et son prompt.
test('du brief au CONOPS à travers le serveur : les 7 outils IA sont appelés et leurs propositions enregistrées', async ({ page }) => {
  const missionName = uniqueName('Servir un client')
  const handler: FakeLlmHandler = (tool, input) => {
    switch (tool) {
      case 'read_brief':
        return {
          problem: 'Aux heures de pointe, le client attend plus de 10 minutes pour commander.',
          hypotheses: [{ text: 'Les clients acceptent de commander depuis leur téléphone.', risk: 'Retour à la commande au serveur.' }],
          missions: [
            {
              name: missionName,
              description: 'Le client appelle le serveur, qui note la commande sur un carnet puis la porte en cuisine.',
              painPoints: [{ activity: 'noter la commande', text: 'Commande mal relue en cuisine' }],
            },
          ],
        }
      case 'extract_process':
        return {
          actors: [{ name: 'Client' }, { name: 'Serveur' }],
          phases: [{ name: 'Commande', order: 1 }],
          activities: [
            { name: 'Appeler le serveur', actorName: 'Client', phaseName: 'Commande' },
            { name: 'Noter la commande sur un carnet', actorName: 'Serveur', phaseName: 'Commande' },
          ],
          interactions: [],
        }
      case 'propose_target':
        return { activities: [{ name: 'Commander depuis le QR code', actor: 'Client', phase: 'Commande', version: 'V1' }], interactions: [] }
      case 'propose_conops_scenarios': {
        const mission = input.missions[0]
        return {
          scenarios: [
            {
              title: 'Commander au coup de feu du midi',
              kind: 'load',
              mission: mission.name,
              steps: [{ activityRef: mission.activities[0].ref, actor: 'Client', action: 'Scanne le QR code et commande' }],
              outcome: 'La commande arrive en cuisine sans ressaisie.',
            },
          ],
        }
      }
      case 'challenge_conops':
        return { challenges: [{ title: 'Wifi en panne', challenge: 'Que devient la commande si le réseau tombe ?', category: 'failure', suggestion: 'Garder la commande au serveur en secours.' }] }
      case 'draft_conops_fields':
        return {
          fields: input.fields.map((f: { key: string; label: string; list?: boolean }) =>
            f.list ? { key: f.key, items: [`Proposition pour ${f.label}`] } : { key: f.key, text: `Proposition pour ${f.label}.` },
          ),
        }
      case 'proofread_conops':
        return { remarks: [{ section: input.sections[0].id, category: 'clarity', remark: 'Phrase trop longue.' }] }
      case 'suggest_product_kpis':
        return { kpis: [{ name: 'Attente avant de commander', unit: 'min', baseline: input.conops?.problem?.includes('10 minutes') ? '10' : '' }] }
      default:
        throw new Error(`outil inattendu : ${tool}`)
    }
  }
  const llm = await startFakeLlm(handler)
  await apiConfigureLlm(llm.url)
  const product = await apiCreateProduct(uniqueName('e2e-produit-pile'))
  let missionId = ''
  try {
    await gotoHome(page)
    await openProduct(page, { id: product.id })
    const bar = page.locator('.ai-bar')
    await bar.getByRole('button', { name: '✨ Partir d’un brief' }).click()
    await bar.getByLabel('Brief', { exact: true }).fill('Compte rendu de l’atelier : les commandes se perdent entre la salle et la cuisine.')
    await bar.getByRole('button', { name: '✨ Préparer le CONOPS' }).click()
    const progress = bar.locator('.ai-bar-progress')
    for (const stage of ['brief', 'maps', 'target', 'scenarios', 'details', 'review', 'roles', 'kpis', 'fields', 'proofread'])
      await expect(progress.locator(`[data-stage="${stage}"]`)).toHaveClass(/ai-stage-done/, { timeout: 15000 })
    // Lot H3 : fiches de scénario, rôles et mesures d'efficacité en plus.
    expect(llm.calls).toEqual([
      'read_brief',
      'extract_process',
      'propose_target',
      'propose_conops_scenarios',
      'draft_conops_fields',
      'challenge_conops',
      'draft_conops_fields',
      'suggest_product_kpis',
      'draft_conops_fields',
      'proofread_conops',
    ])

    const missions = (await (await page.request.get(`${API_BASE}/projects`)).json()) as Array<{ id: string; name: string; productId?: string }>
    const created = missions.find((m) => m.name === missionName)!
    missionId = created.id
    expect(created.productId).toBe(product.id)
    const mission = (await (await page.request.get(`${API_BASE}/projects/${created.id}`)).json()) as {
      activities: { name: string; painPoints: { text: string }[] }[]
      target?: { activities: { id: string; name: string }[] }
    }
    expect(mission.activities.map((a) => [a.name, a.painPoints.map((p) => p.text)])).toEqual([
      ['Appeler le serveur', []],
      ['Noter la commande sur un carnet', ['Commande mal relue en cuisine']],
    ])
    expect(mission.target?.activities.map((a) => a.name)).toEqual(['Commander depuis le QR code'])

    // Tout arrive dans le CONOPS, marqué « à valider » quand c'est une
    // proposition (champ, hypothèse, scénario, Cible).
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.comments?.length ?? 0, { timeout: 5000 })
      .toBe(1)
    const conops = (await apiGetProduct(product.id)).conops
    expect(conops.problem).toBe('Aux heures de pointe, le client attend plus de 10 minutes pour commander.')
    expect(conops.hypotheses.map((h: { code: string }) => h.code)).toEqual(['HYP-001'])
    const [scenario] = conops.scenarios
    expect([scenario.code, scenario.kind, scenario.missionId, scenario.steps[0].activityId]).toEqual([
      'SCN-001',
      'load',
      created.id,
      mission.target!.activities[0].id,
    ])
    expect(conops.challenges.map((c: { title: string; category: string }) => [c.title, c.category])).toEqual([['Wifi en panne', 'failure']])
    expect(conops.comments[0]).toMatchObject({ author: 'Relecteur IA', text: 'Clarté — Phrase trop longue.' })
    // La mesure d'efficacité : départ tiré du cadrage, cible « [à chiffrer] ».
    const kpis = (await apiGetProduct(product.id)).kpis as { name: string; baseline: string; target: string }[]
    expect(kpis.map((k) => [k.name, k.baseline, k.target])).toEqual([['Attente avant de commander', '10', '[à chiffrer]']])
    const pending: string[] = conops.aiPending
    expect(pending).toContain(`scenario:${scenario.id}`)
    expect(pending).toContain(`target:${created.id}`)
    expect(pending).toContain(`hypothesis:${conops.hypotheses[0].id}`)
    expect(pending.filter((k) => k.startsWith('field:')).length).toBeGreaterThan(0)
  } finally {
    await apiClearLlm()
    await llm.close()
    if (missionId) await apiDeleteProject(missionId)
    await apiDeleteProduct(product.id)
  }
})
