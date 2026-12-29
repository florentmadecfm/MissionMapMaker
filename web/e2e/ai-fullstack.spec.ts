import { expect, test } from '@playwright/test'
import { API_BASE, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiCreateProduct, gotoHome, openProduct, uniqueName } from './helpers.js'
import { apiClearLlm, apiConfigureLlm, startFakeLlm, type FakeLlmHandler } from './fakeLlm.js'

// Passe « code mort et tests » : « Partir d'un brief » de bout en bout, à
// travers le vrai serveur (service, client Mistral, normalisation des
// réponses) — là où ai-brief.spec.ts simule les routes /api côté
// navigateur. Le faux fournisseur répond selon l'outil demandé ; chaque
// étape (brief, carte, Cible, scénarios, revue, champs, relecture) passe
// donc par son outil et son prompt.
test('du brief au CONOPS à travers le serveur : chaque outil IA appelé, propositions enregistrées et ancrées dans le brief', async ({ page }) => {
  const missionName = uniqueName('Servir un client')
  const mapTexts: string[] = []
  const handler: FakeLlmHandler = (tool, input, raw) => {
    switch (tool) {
      case 'read_brief':
        return {
          problem: 'Aux heures de pointe, le client attend plus de 10 minutes pour commander.',
          // Lot H4 : une citation exacte, une inventée.
          hypotheses: [{ text: 'Les clients acceptent de commander depuis leur téléphone.', risk: 'Retour à la commande au serveur.', evidence: 'Tous les clients adorent leur téléphone.' }],
          evidence: [{ field: 'problem', quote: 'les commandes se perdent entre la salle et la cuisine' }],
          missions: [
            {
              name: missionName,
              description: 'Le client appelle le serveur, qui note la commande sur un carnet puis la porte en cuisine.',
              painPoints: [
                { activity: 'noter la commande', text: 'Commande mal relue en cuisine' },
                { activity: 'attendre la carte', text: 'Attente de la carte' },
              ],
            },
          ],
        }
      case 'extract_process':
        mapTexts.push(raw)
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
        // Lot I2 : la case manquante de la grille (focus) est demandée à part.
        if (input.focus)
          return {
            scenarios: [
              {
                title: input.focus.kind === 'failure' ? 'Le réseau tombe pendant le service' : 'Un client commande à table',
                kind: input.focus.kind,
                mission: input.focus.mission,
                steps: [{ activityRef: mission.activities[0].ref, actor: 'Client', action: 'Commande' }],
              },
            ],
          }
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
    for (const stage of ['brief', 'maps', 'target', 'scenarios', 'coverage', 'details', 'review', 'roles', 'kpis', 'fields', 'proofread'])
      await expect(progress.locator(`[data-stage="${stage}"]`)).toHaveClass(/ai-stage-done/, { timeout: 15000 })
    // Lot H3 : fiches de scénario, rôles et mesures d'efficacité en plus ;
    // lot I2 : le nominal et la panne manquants, demandés à part ; lot J1 :
    // revue, rôles et mesures partent en même temps (ordre libre).
    expect(llm.calls.slice(0, 7)).toEqual([
      'read_brief',
      'extract_process',
      'propose_target',
      'propose_conops_scenarios',
      'propose_conops_scenarios',
      'propose_conops_scenarios',
      'draft_conops_fields',
    ])
    expect(llm.calls.slice(7, 10).sort()).toEqual(['challenge_conops', 'draft_conops_fields', 'suggest_product_kpis'])
    expect(llm.calls.slice(10)).toEqual(['draft_conops_fields', 'proofread_conops'])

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
      .toBe(2)
    const conops = (await apiGetProduct(product.id)).conops
    expect(conops.problem).toBe('Aux heures de pointe, le client attend plus de 10 minutes pour commander.')
    expect(conops.hypotheses.map((h: { code: string }) => h.code)).toEqual(['HYP-001'])
    // Lot I2 : la grille est couverte — charge, puis nominal et panne demandés à part.
    expect(conops.scenarios.map((sc: { kind: string }) => sc.kind).sort()).toEqual(['failure', 'load', 'nominal'])
    const [scenario] = conops.scenarios
    expect([scenario.code, scenario.kind, scenario.missionId, scenario.steps[0].activityId]).toEqual([
      'SCN-001',
      'load',
      created.id,
      mission.target!.activities[0].id,
    ])
    expect(conops.challenges.map((c: { title: string; category: string }) => [c.title, c.category])).toEqual([['Wifi en panne', 'failure']])
    // Lot H4 : l'irritant que la carte ne reconnaît pas devient un commentaire.
    expect(conops.comments.map((c: { author: string }) => c.author).sort()).toEqual(['Lecture du brief', 'Relecteur IA'])
    expect(conops.comments.find((c: { author: string }) => c.author === 'Relecteur IA')).toMatchObject({ text: 'Clarté — Phrase trop longue.' })
    expect(conops.comments.find((c: { author: string }) => c.author === 'Lecture du brief').text).toContain('« Attente de la carte »')
    // Le brief est gardé comme source ; la carte s'est dessinée d'après lui.
    expect(conops.sources.map((src: { kind: string; text: string }) => [src.kind, src.text])).toEqual([['brief', 'Compte rendu de l’atelier : les commandes se perdent entre la salle et la cuisine.']])
    expect(mapTexts[0]).toContain('### Brief d’origine — pour le détail ; ne dessine que la mission')
    expect(mapTexts[0]).toContain('les commandes se perdent entre la salle et la cuisine')
    // La mesure d'efficacité : départ tiré du cadrage, cible « [à chiffrer] ».
    const kpis = (await apiGetProduct(product.id)).kpis as { name: string; baseline: string; target: string }[]
    expect(kpis.map((k) => [k.name, k.baseline, k.target])).toEqual([['Attente avant de commander', '10', '[à chiffrer]']])
    // Les citations se vérifient dans la file : l'une figure dans le brief, l'autre non.
    await bar.getByRole('button', { name: /✨ À valider/ }).click()
    for (const group of [/§1 /, /Hypothèses/]) await bar.locator('.ai-queue-group-toggle', { hasText: group }).click()
    await expect(bar.locator('[data-queue="field:problem"] .ai-evidence')).toHaveText('D’après le brief : « les commandes se perdent entre la salle et la cuisine »')
    await expect(bar.locator('[data-queue^="hypothesis:"] .ai-evidence-missing')).toContainText('Citation introuvable dans le brief')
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
