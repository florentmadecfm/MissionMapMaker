import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { apiCreateProduct, apiCreateProject, apiDeleteProduct, apiDeleteProject, apiGetProduct, apiGetProject, apiSaveProduct, apiSaveProject, gotoHome, missionSubTab, openMission, uniqueName, openProduct } from './helpers.js'

// Demande utilisateur : « améliorer l'outil afin de générer un CONOPS par
// produit en fonction des mission maps », d'après les bonnes pratiques
// CONOPS (OpsCon ISO/IEC/IEEE 29148, sections 1 à 9, démarche, pièges).

// Type proposé par l'IA pour SCN-002 et libellé de la bonne pratique
// « hors nominal » — évoluent avec les familles de scénarios.
const SCN2_KIND = 'failure'
const COVERAGE_CHECK = 'Chaque mission : un nominal et au moins une exception ou une panne'

const actor = (id: string, name: string) => ({
  id, name, color: '#4f46e5', description: '', subLanes: 0, backstage: false, about: '', bio: '', goals: [], painPoints: [],
})
const phases = [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [], duration: '10 min' }]
const activity = (id: string, name: string, actorId: string, extra: Record<string, unknown> = {}) => ({
  id, name, actorId, phaseId: 'p1', order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
  userStories: [], traceLinks: [], painPoints: [], kpiLinks: [], ...extra,
})

test('CONOPS du produit : assemblé depuis les missions, contexte saisi, vérification et export Word', async ({ page }) => {
  const productName = uniqueName('e2e-produit-conops')
  const product = await apiCreateProduct(productName)
  await apiSaveProduct({
    ...product,
    kpis: [{ id: 'k1', name: 'Temps de commande', unit: 'min', baseline: '10', target: '2' }],
    versions: [{ id: 'ver_c1', name: 'V1' }],
  })
  const missionName = uniqueName('e2e-mission-conops')
  const mission = await apiCreateProject(missionName)
  const actors = [actor('a1', 'Client'), actor('a2', 'Caisse')]
  await apiSaveProject({
    ...mission,
    productId: product.id,
    actors,
    phases,
    activities: [activity('x1', 'Commander au comptoir', 'a1', { painPoints: [{ id: 'pp', text: 'Attente de 10 minutes' }] })],
    interactions: [],
    target: {
      label: 'Cible',
      actors,
      phases,
      activities: [
        activity('t1', 'Scanner le QR code', 'a1', { productVersionId: 'ver_c1' }),
        activity('t2', 'Encaisser', 'a2', { productVersionId: 'out-of-product' }),
      ],
      interactions: [{ id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' }],
    },
  })

  try {
    // Type d'acteur « système » (Édition de la mission, vue Cible) : une
    // mission rattachée s'ouvre dans le parcours de son produit.
    await openMission(page, missionName)
    await missionSubTab(page, 'Édition')
    await page.locator('.variant-toggle-target').click()
    const caisse = page.locator('.editor li').filter({ has: page.locator('input[value="Caisse"]') })
    await caisse.getByLabel('système').check()
    await expect
      .poll(async () => (await apiGetProject(mission.id)).target.actors.find((a: { name: string }) => a.name === 'Caisse')?.kind, { timeout: 5000 })
      .toBe('system')

    // Parcours CONOPS du produit, étape par étape.
    await gotoHome(page)
    await openProduct(page, { name: productName })
    const step = (label: string) => page.locator('.journey-nav button', { hasText: label }).click()

    // Étape 5 — Rédiger : le document assemblé depuis les missions.
    await step('Rédiger')
    const conops = page.locator('.conops')
    await expect(conops.locator('.conops-level')).toContainText('OpsCon')
    // Sommaire : une section à la fois avec son état ; « Document entier »
    // (choix mémorisé) pour la suite.
    const toc = conops.locator('.redige-toc')
    await expect(toc.locator('[data-toc="mission"] .toc-todo')).toBeVisible()
    await toc.locator('[data-toc="current"]').click()
    await expect(conops.locator('.redige-body [data-section]')).toHaveCount(1)
    await expect(conops.locator('[data-section="current"]')).toContainText('Commander au comptoir (Client) : Attente de 10 minutes')
    await toc.getByRole('button', { name: 'Document entier' }).click()
    await expect(conops.locator('[data-section="mission"]')).toContainText('Temps de commande : 10 → 2 (min)')
    await expect(conops.locator('[data-section="mission"]')).toContainText(`Hors produit : Encaisser — Caisse (${missionName})`)
    await expect(conops.locator('[data-section="current"]')).toContainText('Commander au comptoir (Client) : Attente de 10 minutes')
    // Chaque mission en diagramme ou en tableau (bouton radio) : la carte
    // Cible au §5 par défaut, le tableau des activités au choix.
    const concept = conops.locator('[data-section="concept"]')
    await expect(concept.locator('.conops-diagram .react-flow__node-activity')).toHaveCount(2)
    await concept.getByRole('radio', { name: 'Tableau' }).check()
    await expect(concept.locator('.conops-map-or-table .conops-table')).toContainText('Scanner le QR code')
    await expect(concept.locator('.conops-diagram')).toHaveCount(0)
    await concept.getByRole('radio', { name: 'Diagramme' }).check()
    await expect(concept.locator('.conops-diagram')).toHaveCount(1)
    await expect(conops.locator('[data-section="environment"]')).toContainText('Scanner le QR code (Client) → Encaisser (Caisse) : Commande')
    const checklist = conops.locator('.conops-checklist')
    const score = async () => Number(/(\d+)\//.exec((await checklist.locator('h4').textContent()) ?? '')?.[1])
    const before = await score()

    // Étape 1 — Cadrer : le problème se saisit ici ; le document le reprend
    // en lecture et la vérification suit.
    await step('Cadrer')
    await page.locator('.cadrage').getByLabel('Problème à résoudre').fill('Le client attend 10 minutes pour commander.')
    await step('Rédiger')
    await expect.poll(score).toBe(before + 1)
    await expect(conops.locator('[data-section="mission"]')).toContainText('Le client attend 10 minutes pour commander.')
    // Les décisions se saisissent en mode « À compléter ».
    await toc.getByRole('radio', { name: 'À compléter' }).click()
    await expect(conops.locator('[data-section="mission"]')).toHaveCount(0)
    await conops.getByRole('button', { name: '+ Tracer une décision' }).click()
    await conops.getByLabel('Sujet').fill('Paiement')
    await conops.getByLabel('Décision', { exact: true }).fill('Hors produit en V1')
    await conops.getByLabel('Raison').fill('La caisse actuelle reste en place')
    await expect
      .poll(async () => {
        const saved = await apiGetProduct(product.id)
        return [saved.conops.problem, saved.conops.decisions[0]?.decision]
      }, { timeout: 5000 })
      .toEqual(['Le client attend 10 minutes pour commander.', 'Hors produit en V1'])
    await toc.getByRole('radio', { name: 'Aperçu' }).click()

    // Étape 1 — une hypothèse qualifiée (risque, vérification) ; tombée,
    // elle signale un CONOPS à réviser sur tout le parcours et au §8.
    await step('Cadrer')
    const cadrage = page.locator('.cadrage')
    await cadrage.getByRole('button', { name: '+ Ajouter une hypothèse' }).click()
    const hyp = cadrage.locator('[data-hypothesis="HYP-001"]')
    await hyp.getByLabel('Énoncé de HYP-001').fill('Les clients ont un smartphone')
    await hyp.getByLabel('Risque de HYP-001').fill('Commande impossible')
    await hyp.getByLabel('Vérification de HYP-001').fill('Sondage en salle')
    await hyp.getByLabel('État de HYP-001').selectOption('fallen')
    await expect(page.locator('.journey-alert')).toContainText('Hypothèse tombée : HYP-001 (Les clients ont un smartphone)')
    await step('Rédiger')
    // L'alerte ouvre le §1, où figurent les hypothèses.
    await expect(conops.locator('[data-section="mission"] .conops-alert')).toContainText('Le CONOPS est à réviser')
    await expect(conops.locator('[data-section="mission"]')).toContainText('HYP-001 — Les clients ont un smartphone')
    // Pas encore prêt à valider : l'hypothèse tombée se reprend à l'étape 4.
    await expect(conops.locator('.conops-not-ready')).toContainText('Pas encore prêt à valider')
    await expect(conops.locator('.conops-not-ready').getByRole('button', { name: /^4\. Éprouver/ })).toBeVisible()
    await step('Cadrer')
    // Vue d'ensemble du cadrage : l'hypothèse est une ligne du tableau, son
    // état se change sur place.
    await expect(cadrage.locator('.scenario-indicator').filter({ has: page.locator('.scenario-indicator-label', { hasText: /^Hypothèses$/ }) })).toContainText('1 tombée')
    await hyp.getByLabel('État de HYP-001').selectOption('verified')
    await expect(page.locator('.journey-alert')).toHaveCount(0)
    await expect.poll(async () => (await apiGetProduct(product.id)).conops.hypotheses?.[0]?.status, { timeout: 5000 }).toBe('verified')

    // Lot K5 : un risque qualifié se saisit sur place (risque, conséquence,
    // parade) ; le §8 le présente en tableau et la parade manquante est
    // contrôlée.
    await cadrage.getByRole('button', { name: '+ Ajouter un risque' }).click()
    const risk = cadrage.locator('[data-risk="RSQ-001"]')
    await expect(risk.getByLabel('Risque RSQ-001')).toBeFocused()
    await risk.getByLabel('Risque RSQ-001').fill('Panne du réseau de la salle')
    await risk.getByLabel('Conséquence de RSQ-001').fill('Commandes perdues')
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.risks, { timeout: 5000 })
      .toMatchObject([{ code: 'RSQ-001', text: 'Panne du réseau de la salle', effect: 'Commandes perdues' }])
    await step('Rédiger')
    await expect(conops.locator('[data-section="impacts"] .conops-table').last()).toContainText('RSQ-001 — Panne du réseau de la salle')
    await expect(checklist.locator('li', { hasText: 'Chaque risque a sa conséquence et sa parade' })).toContainText('RSQ-001 (parade à dire)')
    await step('Cadrer')
    await risk.getByLabel('Parade de RSQ-001').fill('Commande au comptoir')
    await step('Rédiger')
    await expect(checklist.locator('li.ok', { hasText: 'Chaque risque a sa conséquence et sa parade' })).toHaveCount(1)

    // Étape 3 — Scénariser : vue d'ensemble (indicateurs), nominal depuis
    // le chemin, ouvert dans sa page ; lecture pas à pas par « Consulter ».
    await step('Scénariser')
    const scenarios = page.locator('.conops-scenarios')
    await expect(scenarios.locator('.scenario-indicator', { hasText: 'Scénarios retenus' })).toContainText('0')
    // Complétude des cas : 5 familles par mission avec une Cible ; le détail
    // de ce qui manque s'affiche au survol.
    const casesTile = scenarios.locator('.scenario-indicator', { hasText: 'Cas couverts' })
    await expect(casesTile.locator('.scenario-indicator-value')).toHaveText('0/5')
    await casesTile.hover()
    await expect(casesTile.locator('.scenario-indicator-more')).toContainText(`${missionName} — Nominal`)
    await scenarios.getByRole('button', { name: `+ Nominal depuis « ${missionName} »` }).click()
    const scn1 = scenarios.locator('article[data-scenario="SCN-001"]')
    await expect(scn1.locator('.conops-step')).toHaveCount(2)
    await expect(scn1.locator('.scenario-steps thead')).toContainText('Qui décide')
    // Rien n'est recopié : par défaut, la décision suit le type de l'acteur.
    await expect(scn1.getByLabel('Qui décide').nth(1)).toHaveValue('')
    await expect(scn1.getByLabel('Qui décide').nth(1).locator('option:checked')).toContainText('le système décide')
    // Exigences et tests : masqués, consultables par le menu.
    await expect(scn1.locator('.conops-links')).toHaveCount(0)
    const consult = async (item: string | RegExp) => {
      await page.locator('article.scenario-page').getByRole('button', { name: 'Consulter ▾' }).click()
      await page.locator('article.scenario-page').getByRole('menuitem', { name: item }).click()
    }
    await consult(/^Exigences et tests liés/)
    await expect(scn1.locator('.consult-panel .conops-links')).toContainText('Exigences')
    await consult('Lecture pas à pas')
    const player = scn1.locator('.conops-player')
    await expect(player.locator('.conops-player-activity.current')).toContainText('Scanner le QR code')
    await player.getByRole('button', { name: 'Suivant ▶' }).click()
    await expect(player.locator('.conops-player-activity.current')).toContainText('Encaisser')
    await expect(player.locator('.conops-player-activity.visited')).toContainText('Scanner le QR code')
    await expect(player.locator('.conops-player-caption')).toContainText('le système décide')
    // Retour explicite à la fiche du scénario après consultation.
    await scn1.getByRole('button', { name: '← Retour à la fiche du scénario' }).click()
    await expect(scn1.locator('.consult-panel')).toHaveCount(0)
    await expect(scn1.getByLabel('Titre du scénario')).toBeVisible()

    // Proposition par l'IA pour une case de la grille de couverture
    // (réponse simulée : pas de fournisseur en e2e) — la case est passée
    // en focus du contexte.
    let focus: unknown
    await page.route('**/api/generate-conops-scenarios', (route) => {
      focus = route.request().postDataJSON().focus
      return route.fulfill({
        json: [
          {
            title: 'Paiement refusé',
            kind: 'failure',
            mission: missionName,
            rationale: 'Le terminal de paiement tombe en panne en plein service.',
            trigger: 'La carte du client est refusée.',
            steps: [{ activityRef: 't2', actor: 'Caisse', action: 'Refuse le paiement', decision: 'system' }],
            decisionPoint: { who: 'Client', when: 'au refus', information: 'le motif affiché' },
            outcome: 'Le client paie autrement.',
            successCriterion: 'La table est réglée en moins de 5 minutes.',
            needs: ['Connaître le motif du refus'],
          },
        ],
      })
    })
    await scenarios.getByRole('button', { name: '← Tous les scénarios' }).click()
    await scenarios.getByLabel('Proposer des scénarios pour').selectOption({ label: `${missionName} — Panne` })
    await scenarios.getByRole('button', { name: 'Proposer des scénarios (IA)' }).click()
    await expect(scenarios.locator('tr[data-scenario="SCN-002"]')).toContainText('Paiement refusé')
    expect(focus).toEqual({ mission: missionName, kind: 'failure' })
    await expect(scenarios.locator('[data-cell$=":failure"] .conops-chip')).toHaveText('SCN-002')
    await scenarios.locator('tr[data-scenario="SCN-002"]').getByRole('button', { name: 'Ouvrir' }).click()
    const scn2 = scenarios.locator('article[data-scenario="SCN-002"]')
    await expect(scn2.getByLabel('Titre du scénario')).toHaveValue('Paiement refusé')
    await expect(scn2.getByLabel('Famille du scénario')).toHaveValue(SCN2_KIND)
    await expect(scn2.getByLabel('Qui décide (point de décision)')).toHaveValue('Client')
    await expect(scn2.getByLabel('Besoin 1', { exact: true })).toHaveValue('Connaître le motif du refus')
    await expect(scn2.getByLabel("Activité de l'étape")).toHaveValue('t2')
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.scenarios.map((s: { code: string; steps: unknown[] }) => `${s.code}:${s.steps.length}`), {
        timeout: 5000,
      })
      .toEqual(['SCN-001:2', 'SCN-002:1'])

    // Une option écartée sort du récit et garde sa raison.
    await scenarios.getByRole('button', { name: '← Tous les scénarios' }).click()
    await scenarios.getByRole('button', { name: '+ Nouveau scénario' }).click()
    const scn3 = scenarios.locator('article[data-scenario="SCN-003"]')
    await scn3.getByLabel('Titre du scénario').fill('Commande par téléphone')
    await scn3.getByLabel('Famille du scénario').selectOption('load')
    await scn3.getByRole('button', { name: 'Écarter' }).click()
    await expect(scn3).toHaveCount(0)
    await scenarios.getByLabel('Raison de l’écart de SCN-003').fill('Pas de standard téléphonique')
    await expect(scenarios.locator('[data-cell$=":load"] .conops-chip')).toHaveCount(0)
    await expect(scenarios.locator('.scenario-indicator', { hasText: 'Scénarios retenus' })).toContainText('1 écarté')

    // Étape 4 — Éprouver : revue contradictoire (réponse IA simulée), chaque
    // objection tranchée.
    await page.route('**/api/review-conops', (route) =>
      route.fulfill({
        json: [
          { title: 'Aucun repli si la caisse est indisponible', challenge: 'SCN-002 suppose la caisse en état.', category: 'failure', target: 'SCN-002', suggestion: 'Un scénario de panne de caisse' },
          { title: 'Paiement à table trop lent', challenge: 'Le client attend sa note.', category: 'decision' },
        ],
      }),
    )
    await step('Éprouver')
    const review = page.locator('.conops-review')
    await review.getByRole('button', { name: 'Lancer la revue contradictoire (IA)' }).click()
    await expect(review.locator('[data-challenge]')).toHaveCount(2)
    const obj1 = review.locator('[data-challenge="OBJ-001"]')
    // L'objection vise SCN-002 : elle se consulte avec lui — l'objection
    // en tête, puis le scénario en tableau et sur la carte.
    await obj1.getByRole('button', { name: 'Consulter SCN-002' }).click()
    const focusPage = page.locator('.eprouver-focus')
    await expect(focusPage.locator('[data-challenge="OBJ-001"]')).toBeVisible()
    const consulted = focusPage.locator('.eprouver-scenario-consult[data-scenario="SCN-002"]')
    await expect(consulted.locator('.conops-table')).toContainText('Refuse le paiement')
    await expect(consulted.locator('[data-scenario-map="SCN-002"]')).toBeVisible()
    await focusPage.getByRole('button', { name: '← Toutes les objections' }).click()
    await obj1.getByRole('button', { name: 'Créer un nouveau scénario' }).click()
    await expect(obj1.getByLabel('Décision sur OBJ-001', { exact: true })).toHaveValue('retained')
    await expect(obj1.getByLabel('Raison de la décision sur OBJ-001')).toHaveValue('Traitée par le scénario SCN-004.')
    const obj2 = review.locator('[data-challenge="OBJ-002"]')
    await obj2.getByLabel('Décision sur OBJ-002', { exact: true }).selectOption('risk')
    await obj2.getByLabel('Raison de la décision sur OBJ-002').fill('Acceptable en V1')
    await expect(page.locator('.sync-matrix')).toHaveCount(0)
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.challenges.map((c: { code: string; status: string }) => `${c.code}:${c.status}`), { timeout: 5000 })
      .toEqual(['OBJ-001:retained', 'OBJ-002:risk'])

    // Étape 5 : le scénario hors nominal coche la bonne pratique ; le
    // document montre les scénarios en lecture, modifiables à l'étape 3.
    await step('Rédiger')
    await expect(checklist.locator('li', { hasText: COVERAGE_CHECK })).toHaveClass(/ok/)
    await expect(conops.locator('[data-section="scenarios"] [data-scenario="SCN-002"]')).toContainText('Refuse le paiement')
    await expect(conops.locator('[data-section="scenarios"] [data-scenario="SCN-002"]')).toContainText('Client décide, au refus, sur la base de : le motif affiché.')
    // Options écartées en annexe B.
    await expect(conops.locator('[data-section="discarded"]')).toContainText('Pas de standard téléphonique')
    await expect(conops.locator('[data-section="sync"]')).toHaveCount(0)
    await expect(checklist.locator('li', { hasText: 'Revue contradictoire menée' })).toHaveClass(/ok/)
    await expect(conops.locator('[data-section="impacts"]')).toContainText('Acceptable en V1')

    // Validation par l'exploitant, figée pour la version V1 (« Valider et
    // figer… » ouvre le mode « À compléter »).
    await conops.getByRole('button', { name: 'Actions du document' }).click()
    await conops.getByRole('button', { name: 'Valider et figer…' }).click()
    await conops.getByLabel('Validé par').fill('Chef de salle')
    await conops.getByLabel('Le', { exact: true }).fill('2026-12-21')
    await conops.getByLabel('Version du produit validée').selectOption({ label: 'V1' })
    await conops.getByRole('button', { name: 'Figer la version validée' }).click()
    const status = conops.getByTestId('conops-snapshot-status')
    await expect(status).toContainText('Identique à la dernière version validée (V1)')
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.snapshots.map((s: { versionName: string; validatedBy: string }) => `${s.versionName}:${s.validatedBy}`), {
        timeout: 5000,
      })
      .toEqual(['V1:Chef de salle'])
    // Le document vivant évolue : la version figée, elle, ne bouge pas.
    await step('Cadrer')
    await page.locator('.cadrage').getByLabel('Problème à résoudre').fill('Le client attend 12 minutes pour commander.')
    await step('Rédiger')
    await expect(status).toContainText('Modifié depuis la dernière version validée (V1)')
    const frozenDownload = page.waitForEvent('download')
    await conops.locator('.conops-snapshot-list').getByRole('button', { name: 'Exporter cette version (Word)' }).click()
    expect((await frozenDownload).suggestedFilename()).toBe(`CONOPS - ${productName} - V1 - validation du 2026-12-21.docx`)

    // Mise à jour de la mission (sans attendre son enregistrement
    // automatique) : la mission, rattachée, s'ouvre depuis la barre
    // latérale dans le parcours (Cartographier, onglet de la mission) ; le
    // parcours reflète la modification, scénarios compris.
    await expect(page.locator('.project-list .project-group', { hasText: productName })).toBeVisible()
    await page.locator('.project-list button', { hasText: missionName }).click()
    await expect(page.locator('.journey-nav button.active')).toContainText('Cartographier')
    await expect(page.locator('.carto-mission-tabs [role="tab"][aria-selected="true"]')).toHaveText(missionName)
    await missionSubTab(page, 'Édition')
    await page.locator('.variant-toggle-target').click()
    await page.locator('.journey-workspace .editor input[value="Encaisser"]').fill('Encaisser la note')
    // L'Édition ne répète plus les scénarios : ils se modifient à l'étape 3.
    await expect(page.locator('.journey-workspace .mission-scenarios')).toHaveCount(0)
    // Carte (diagramme éditable ou tableau) — Actuel et Cible dans le même
    // espace, par un bouton.
    await missionSubTab(page, 'Carte')
    const cartoMap = page.locator('.journey-workspace')
    await cartoMap.getByRole('radio', { name: 'Tableau' }).check()
    await expect(cartoMap.locator('.conops-table')).toContainText('Encaisser la note')
    await cartoMap.getByRole('radio', { name: 'Actuel', exact: true }).click()
    await expect(cartoMap.locator('.conops-table')).toContainText('Commander au comptoir')
    await expect(cartoMap.locator('.conops-table')).not.toContainText('Encaisser la note')
    // Comparer Actuel et Cible : sur place, sans quitter le parcours.
    await cartoMap.getByRole('button', { name: 'Comparer' }).click()
    await expect(cartoMap.locator('.variant-comparison-screen')).toBeVisible()
    await expect(page.locator('.journey-nav button.active')).toContainText('Cartographier')
    await cartoMap.getByRole('button', { name: 'Fermer la comparaison' }).click()
    await expect(cartoMap.locator('.variant-comparison-screen')).toHaveCount(0)
    await cartoMap.getByRole('radio', { name: 'Cible', exact: true }).click()
    await cartoMap.getByRole('radio', { name: 'Diagramme' }).check()
    // SCN-001, SCN-002 et SCN-004 (né de l'objection OBJ-001) ; SCN-003 écarté.
    await step('Scénariser')
    await expect(scenarios.locator('tr[data-scenario]')).toHaveCount(3)
    await expect(scenarios.locator('.conops-discarded')).toContainText('SCN-003')
    await scenarios.locator('tr[data-scenario="SCN-001"]').getByRole('button', { name: 'Ouvrir' }).click()
    await scenarios.locator('article[data-scenario="SCN-001"]').getByLabel('Titre du scénario').fill('Commande à table')
    await expect
      .poll(async () => (await apiGetProduct(product.id)).conops.scenarios.find((s: { code: string }) => s.code === 'SCN-001')?.title, { timeout: 5000 })
      .toBe('Commande à table')
    await scenarios.getByRole('button', { name: '← Tous les scénarios' }).click()
    await step('Scénariser')
    await scenarios.locator('tr[data-scenario="SCN-001"]').getByRole('button', { name: 'Ouvrir' }).click()
    const scn1Page = scenarios.locator('article[data-scenario="SCN-001"]')
    await expect(scn1Page.getByLabel('Titre du scénario')).toHaveValue('Commande à table')
    await expect(scn1Page.getByLabel("Action de l'étape").nth(1)).toHaveAttribute('placeholder', 'Encaisser la note')

    // Parcours du scénario sur la carte, toujours visible sous le tableau
    // des étapes de la fiche.
    const inlineMap = scn1Page.locator('.scenario-map-block [data-scenario-map="SCN-001"]')
    await expect(inlineMap.locator('.react-flow__node-activity[data-id="t2"] .activity-card-scenario-steps')).toHaveText('2')

    // Cartographier › Édition puis › Carte : la mission s'édite dans le
    // parcours (sous-menus), sans le quitter ; sur le diagramme, sélecteur
    // de scénario, lecture pas à pas, fiche d'activité, puis retour sur le
    // scénario (« Ouvrir dans le CONOPS »).
    await step('Cartographier')
    const subnav = page.locator('.journey-subnav')
    await subnav.getByRole('tab', { name: 'Édition' }).click()
    await expect(page.locator('.journey-workspace .editor input[value="Encaisser la note"]')).toBeVisible()
    await subnav.getByRole('tab', { name: 'Carte' }).click()
    const scenarioSelect = page.getByLabel('Scénario opérationnel affiché')
    const scn1Id = await scenarioSelect.locator('option', { hasText: 'SCN-001' }).getAttribute('value')
    await scenarioSelect.selectOption(scn1Id!)
    await expect(scenarioSelect.locator('option:checked')).toContainText('SCN-001')
    const card = (id: string) => page.locator(`.journey-workspace .react-flow__node-activity[data-id="${id}"]`)
    await expect(card('t1').locator('.activity-card-scenario-steps')).toHaveText('1')
    await expect(card('t2').locator('.activity-card-scenario-steps')).toHaveText('2')
    await expect(card('t1').locator('.activity-card')).toHaveClass(/activity-card-scenario-current/)
    await page.getByRole('button', { name: 'Étape suivante' }).click()
    await expect(page.locator('.diagram-scenario-position')).toHaveText('Étape 2 / 2')
    await expect(card('t2').locator('.activity-card')).toHaveClass(/activity-card-scenario-current/)
    await expect(page.locator('.diagram-scenario-caption')).toContainText('Encaisser la note')
    await expect(page.locator('.diagram-scenario-caption')).toContainText('le système décide')
    // Hors scénario : repère « SCN ×n » sur les cartes, et fiche d'activité.
    await scenarioSelect.selectOption('')
    await expect(card('t2').locator('.activity-card-scenarios')).toHaveText(/SCN ×2/)
    await card('t2').click()
    const modal = page.locator('.activity-detail-modal')
    await expect(modal).toContainText('SCN-001')
    await expect(modal).toContainText('SCN-002')
    await modal.locator('li', { hasText: 'SCN-002' }).getByRole('button', { name: 'Voir sur la carte' }).click()
    await expect(scenarioSelect.locator('option:checked')).toContainText('SCN-002')
    await page.getByRole('button', { name: 'Ouvrir dans le CONOPS' }).click()
    await expect(page.locator('.journey-nav button.active')).toContainText('Scénariser')
    await expect(page.locator('article.scenario-page[data-scenario="SCN-002"]')).toBeVisible()

    // Export Word (étape 5).
    await step('Rédiger')
    const download = page.waitForEvent('download')
    await conops.getByRole('button', { name: 'Exporter (Word)' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`CONOPS - ${productName}.docx`)
    const word = await readFile((await file.path())!)
    expect(word.subarray(0, 2).toString()).toBe('PK')
    // Cartes des missions (état actuel en §2, Cible en §5) rendues et insérées.
    expect(word.includes(Buffer.from('word/media/'))).toBe(true)

    // Étape 6 — le besoin révélé par SCN-002 devient une SSS liée au scénario.
    await step('Exiger')
    await page.locator('.tabs.subtabs button', { hasText: 'Besoins → exigences' }).click()
    const needs = page.locator('.revealed-needs')
    await expect(needs).toContainText('Connaître le motif du refus')
    await needs.getByRole('button', { name: 'Créer la SSS' }).click()
    await expect(needs.locator('.conops-chip')).toHaveText(/SSS-\d{3}/)
    await expect
      .poll(
        async () => {
          const saved = await apiGetProduct(product.id)
          const spec = saved.specifications.find((sp: { text: string }) => sp.text === 'Connaître le motif du refus')
          const scn2 = saved.conops.scenarios.find((sc: { code: string }) => sc.code === 'SCN-002')
          return Boolean(spec && scn2.specificationIds.includes(spec.id) && scn2.needs[0].specificationId === spec.id)
        },
        { timeout: 5000 },
      )
      .toBe(true)
  } finally {
    await apiDeleteProject(mission.id)
    await apiDeleteProduct(product.id)
  }
})
