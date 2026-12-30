import type { Product, ProductConops, Project, ProjectVariant } from '../../api/types'
import { OUT_OF_PRODUCT, versionState } from './productVersions'
import { filled, nb, targetOf } from './conopsShared'
import { allApproved, openComments, reviewOf } from './conopsReview'
import { type ConopsDocument, acronymsToDefine, actorRows, effectiveModes, kpiDeadline, systemsByFrontier } from './conopsDocument'
import { fallenHypotheses, statedHypotheses } from './conopsHypotheses'
import { coverageGaps, degradedLikeNominal, discardedScenarios, duplicateScenarios, orphanSteps, retainedScenarios, scenarioCoverage } from './conopsScenarios'
import { revealedNeeds } from './conopsNeeds'
import { openChallenges } from './conopsChallenges'
import { pendingProposals } from './conopsTarget'
import { aiHoles } from './conopsText'
import { absentDeciders, genericFields, mentionsActor, misplacedDecisions } from './conopsSubstance'
import { goneRoles } from './conopsImpacts'
import { statedRisks, unqualifiedRisks } from './conopsRisks'

// --- Liste de vérification (bonnes pratiques) ---

export interface ConopsCheck {
  id: string
  label: string
  ok: boolean
  hint: string
  // Lot B : ne peut se régler qu'une fois la Cible d'une mission créée —
  // affiché « à faire après la Cible » plutôt que comme un simple manque.
  after?: 'target'
  // Mode Express (audit « simplifier ») : 30 bonnes pratiques en trois
  // niveaux. « Prêt à valider » ne demande que les essentielles.
  level?: CheckLevel
}

export type CheckLevel = 'essential' | 'recommended' | 'advanced'

export const CHECK_LEVEL_LABEL: Record<CheckLevel, string> = { essential: 'Essentiel', recommended: 'Recommandé', advanced: 'Avancé' }

// Essentiel : ce sans quoi l'exploitant ne peut pas valider en confiance —
// le problème, la Cible et son périmètre, qui fait quoi, des scénarios
// complets et éprouvés, des mesures d'efficacité, et tout ce que l'IA a
// proposé relu. Avancé : l'ingénierie (SSS), la finition du document.
// Lot I1 : le décideur de chaque scénario est un acteur de sa mission
// (essentiel) ; les textes rédigés citent le CONOPS (recommandé : une
// heuristique ne bloque pas la validation, la file de relecture la signale).
// Lot I2 : un nominal et un mode dégradé (exception ou panne) par mission
// — un CONOPS qui ne dit pas ce qui se passe quand ça tourne mal n'est pas
// validable.
const ESSENTIAL = new Set(['problem', 'missions', 'scope', 'actors', 'coverage', 'scenarioDetails', 'orphanSteps', 'decisionMakers', 'review', 'fallenHypotheses', 'moe', 'aiReviewed', 'aiHoles', 'comments', 'reviewApproved', 'validation'])
const ADVANCED = new Set(['needs', 'references', 'modes', 'figures', 'moeMeasured', 'length', 'systems'])
export const checkLevel = (id: string): CheckLevel => (ESSENTIAL.has(id) ? 'essential' : ADVANCED.has(id) ? 'advanced' : 'recommended')

// Bonnes pratiques qui portent sur la Cible des missions.
const NEEDS_TARGET = new Set(['scope', 'coverage', 'moeMeasured'])

// --- Contrôles de substance (lot F de l'audit contradictoire) ---
// L'audit : « la liste mesure le remplissage, pas la substance » — un
// problème « lent », un critère de succès « ça marche » ou un KPI jamais
// rattaché à la mission passaient. Heuristiques volontairement simples,
// expliquées dans le libellé du contrôle.

const words = (s: string | undefined) => (s ?? '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
// Au moins une phrase complète (sujet, verbe, complément ≈ 6 mots) : un
// mot-clé ne décrit rien. 8 mots refusaient « Le client attend 10 minutes
// pour commander. », un énoncé de problème correct.
const MIN_SENTENCE_WORDS = 6
export const isSentence = (s: string | undefined) => words(s) >= MIN_SENTENCE_WORDS
// Critère vérifiable : un seuil chiffré, ou un quantificateur absolu
// (« aucun appel bloqué », « chaque commande », « jamais »).
const isMeasurable = (s: string | undefined) =>
  /\d/.test(s ?? '') || /(^|[^\p{L}])(aucune?|zéro|tou(te)?s|chaque|jamais)(?=[^\p{L}]|$)/iu.test(s ?? '')
// Valeur de KPI chiffrée (« 25 », « 4,5 », « 30 % », « 3/5 »).
const hasFigure = (s: string | undefined) => /\d/.test(s ?? '')
// Lot K2 (2e audit qualité) : une cible égale à la valeur de départ ne
// mesure aucun effet (« de 25 à 25 s ») — même chiffre, à la virgule près.
const figure = (s: string | undefined) => (s ?? '').replace(/\s/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/)?.[0]
const sameFigure = (a: string | undefined, b: string | undefined) => figure(a) !== undefined && figure(a) === figure(b)
export type KpiProblem = 'figures' | 'same'
export function kpiProblem(k: { baseline?: string; target?: string }): KpiProblem | null {
  if (!hasFigure(k.baseline) || !hasFigure(k.target)) return 'figures'
  return sameFigure(k.baseline, k.target) ? 'same' : null
}


// Nombre de pages estimé du document exporté (≈ 300 mots par page) :
// « 15 à 30 pages lues valent mieux que 150 ignorées ».
function estimatePages(doc: ConopsDocument, conops: ProductConops): number {
  let words = 0
  const count = (s: string) => (words += s.split(/\s+/).filter(Boolean).length)
  for (const section of doc.sections) {
    for (const b of section.blocks) {
      if (b.kind === 'paragraph' || b.kind === 'heading' || b.kind === 'missing' || b.kind === 'lead' || b.kind === 'alert') count(b.text)
      else if (b.kind === 'missionMap') words += 150 // une carte ≈ une demi-page
      else if (b.kind === 'mapOrTable') {
        words += 150
        b.rows.forEach((r) => r.forEach(count))
      }
      else if (b.kind === 'list') b.items.forEach(count)
      else if (b.kind === 'table') b.rows.forEach((r) => r.forEach(count))
      else if (b.kind === 'field') count(conops[b.field] ?? '')
      else if (b.kind === 'listField') (conops[b.field] ?? []).forEach(count)
      else if (b.kind === 'risks') statedRisks(conops).forEach((r) => [r.text, r.effect, r.mitigation].forEach((x) => count(x ?? '')))
      else if (b.kind === 'decisions') conops.decisions.forEach((d) => [d.subject, d.decision, d.reason].forEach((x) => count(x ?? '')))
      else if (b.kind === 'scenarios')
        b.items.forEach((v) =>
          [v.title, v.rationale, v.trigger, v.decisionPoint, v.outcome, v.successCriterion, ...v.needs, ...v.steps.map((st) => `${st.actor} ${st.action}`)].forEach(count),
        )
    }
  }
  return Math.max(1, Math.ceil(words / 300))
}

export function conopsChecklist(product: Product, missions: Project[], doc: ConopsDocument): ConopsCheck[] {
  const c = product.conops
  const targets = missions.map(targetOf).filter((t): t is ProjectVariant => t !== null)
  const targetActivities = targets.flatMap((t) => t.activities)
  const actors = actorRows(product, missions)
  const pages = estimatePages(doc, c)
  const retained = retainedScenarios(c)
  const coverage = scenarioCoverage(product, missions)
  const gaps = coverageGaps(product, missions)
  const needs = revealedNeeds(product)
  // Lot I3 : les modes saisis, sinon ceux que les familles des scénarios établissent.
  const modes = effectiveModes(product).modes
  const scenarioIds = new Set(retained.map((sc) => sc.id))
  const holes = aiHoles(doc, c)
  const misplaced = misplacedDecisions(product, missions)
  const absent = absentDeciders(product, missions)
  const orphans = orphanSteps(product, missions)
  const duplicates = duplicateScenarios(c)
  const sameAsNominal = degradedLikeNominal(c)
  const untoldRoles = goneRoles(product, missions).filter((g) => !mentionsActor(c.organizationalImpacts, g.actor))
  const unqualified = unqualifiedRisks(c)
  const undated = product.kpis.filter((k) => !kpiDeadline(product, k))
  const generic = genericFields(product, missions, doc)
  const acronyms = acronymsToDefine(doc.sections, c)
  const checks: ConopsCheck[] = [
    {
      id: 'problem',
      label: 'Problème à résoudre décrit (une phrase au moins)',
      ok: isSentence(c.problem),
      hint: '§1 — qui est gêné, dans quelle situation, avec quelle conséquence ; du point de vue de l’exploitant, sans solution technique.',
    },
    {
      id: 'justification',
      label: 'Changement justifié (pourquoi, en une phrase au moins ; priorités)',
      ok: isSentence(c.changeReasons) && filled(c.changePriorities),
      hint: 'Étape 1 — « Justification du changement » : les manques qui rendent le changement nécessaire et ce qui passe d’abord (§2).',
    },
    { id: 'missions', label: 'Au moins une mission liée avec une Cible', ok: targets.length > 0, hint: 'Le concept proposé se lit dans la Cible des missions.' },
    {
      id: 'scope',
      label: 'Chaque activité Cible située (version ou « Hors produit »)',
      ok: targetActivities.length > 0 && targetActivities.every((a) => versionState(a, product.versions).kind !== 'unset'),
      hint: 'Champ « Version » des activités (diagramme ou onglet Édition).',
    },
    {
      id: 'exclusions',
      label: 'Exclusions explicites',
      ok: targetActivities.some((a) => a.productVersionId === OUT_OF_PRODUCT) || filled(c.exclusions),
      hint: '§1 — activités « Hors produit » ou autres exclusions.',
    },
    {
      id: 'irritants',
      label: 'Irritants de la situation actuelle relevés',
      ok: missions.some((m) => m.activities.some((a) => a.painPoints.length > 0)),
      hint: '§2 — points de friction sur la variante Actuel.',
    },
    {
      id: 'figures',
      label: 'Situation actuelle chiffrée',
      ok: missions.some((m) => m.phases.some((p) => filled(p.duration) || (p.satisfactionScore ?? 0) > 0)) || product.kpis.some((k) => filled(k.baseline)),
      hint: '§2 — durées, satisfaction des phases ou valeurs de départ des KPI.',
    },
    {
      id: 'actors',
      label: 'Rôle décrit pour chaque acteur',
      ok: actors.length > 0 && actors.every((a) => filled(a.role)),
      hint: '§3 — fiche persona (à propos) ou description.',
    },
    // Lot K1 : un voisin est hors du produit (aucune activité dedans).
    {
      id: 'systems',
      label: 'Systèmes voisins identifiés',
      ok: systemsByFrontier(product, missions).neighbours.length > 0,
      hint: '§4 — acteurs de type « système » qui n’ont aucune activité dans le produit (« Hors produit ») ; un système qui porte une activité du produit en fait partie.',
    },
    {
      id: 'environment',
      label: 'Environnement décrit (lieux, réglementation, sécurité)',
      ok: filled(c.places) && filled(c.regulations) && filled(c.safety),
      hint: '§4.',
    },
    {
      id: 'support',
      label: 'Soutien décrit (formation, maintenance, retrait)',
      ok: filled(c.training) && filled(c.maintenance) && filled(c.retirement),
      hint: '§7.',
    },
    {
      id: 'concept',
      label: 'Concept proposé présenté dans son ensemble (une phrase au moins)',
      ok: isSentence(c.conceptOverview),
      hint: '§5 — comment les missions se déroulent avec le produit, qui fait quoi, ce qui change par rapport à aujourd’hui.',
    },
    {
      id: 'scenarios',
      label: `5 à 10 scénarios opérationnels retenus (${retained.length})`,
      ok: retained.length >= 5 && retained.length <= 10,
      hint: '§6 — fréquents, critiques, hors norme ; au-delà de 10, personne ne les relit.',
    },
    {
      id: 'coverage',
      label: 'Chaque mission : un nominal et au moins une exception ou une panne',
      ok: coverage.length > 0 && gaps.length === 0,
      hint:
        gaps.length === 0
          ? 'Étape 3 — grille de couverture mission × famille.'
          : `Manque : ${gaps.map((g) => `« ${g.mission.name} » — ${g.kind === 'nominal' ? 'nominal' : 'panne ou exception'}`).join(' ; ')}.`,
    },
    {
      id: 'scenarioDetails',
      label: 'Fiches complètes (déclencheur, qui décide quoi, résultat, critère de succès) ; options écartées motivées',
      ok:
        retained.length > 0 &&
        retained.every((sc) => filled(sc.trigger) && filled(sc.decisionPoint?.who) && filled(sc.decisionPoint?.what) && filled(sc.outcome) && filled(sc.successCriterion)) &&
        discardedScenarios(c).every((sc) => filled(sc.discardReason)),
      hint: 'Étape 3 — une fiche par scénario retenu ; la raison de chaque option écartée.',
    },
    // Lot K2 : deux scénarios qui racontent la même chose ; une panne qui
    // déroule les étapes du nominal.
    {
      id: 'duplicates',
      label: 'Aucun scénario en double',
      ok: duplicates.length === 0,
      hint:
        duplicates.length === 0
          ? 'Étape 3 — même titre, ou même mission, même famille et mêmes étapes.'
          : `${duplicates.map(([a, b]) => `${a.code} et ${b.code}`).join(' ; ')} — racontent la même chose : en écarter un, ou les différencier.`,
    },
    {
      id: 'degradedDiffers',
      label: 'Chaque panne ou exception change le déroulé (pas les étapes du nominal)',
      ok: sameAsNominal.length === 0,
      hint:
        sameAsNominal.length === 0
          ? 'Étape 3 — un mode dégradé montre ce qui se passe autrement.'
          : `${sameAsNominal.map((d) => `${d.scenario.code} (mêmes étapes que ${d.nominal.code})`).join(', ')} — décrire ce qui se passe autrement quand le moyen manque.`,
    },
    // Lot K1 : une étape dont l'activité a quitté la carte s'affichait
    // « ? : … » dans le document remis à l'exploitant.
    {
      id: 'orphanSteps',
      label: 'Chaque étape de scénario garde son activité sur la carte',
      ok: orphans.length === 0,
      hint:
        orphans.length === 0
          ? 'Étape 3 — une étape posée sur une activité retirée de la Cible se réécrit ou se retire.'
          : `${orphans.map((o) => `${o.scenario.code} (${nb(o.stepIds.length, 'étape')})`).join(', ')} — activité retirée de la carte Cible : retirer l’étape ou la rattacher à une autre activité.`,
    },
    {
      id: 'decisionMakers',
      label: 'Dans chaque scénario, celui qui décide agit dans la mission, à une étape du scénario',
      ok: misplaced.length === 0 && absent.length === 0,
      hint:
        misplaced.length + absent.length === 0
          ? 'Étape 3 — « Qui décide (point de décision) » : un acteur qui a une activité dans la Cible de la mission, et une étape dans le scénario.'
          : [
              misplaced.length > 0
                ? `${misplaced.map((d) => `${d.scenario.code} : « ${d.who} »`).join(', ')} — sans activité dans la mission ; choisir un acteur qui y agit, ou lui donner son activité sur la Cible.`
                : '',
              absent.length > 0
                ? `${absent.map((d) => `${d.scenario.code} : « ${d.who} »`).join(', ')} — n’intervient à aucune étape du scénario ; lui ajouter son étape, ou confier la décision à un acteur des étapes.`
                : '',
            ]
              .filter(Boolean)
              .join(' '),
    },
    {
      id: 'successMeasurable',
      label: 'Critères de succès vérifiables (un seuil chiffré, ou « aucun », « chaque »…)',
      ok: retained.length > 0 && retained.every((sc) => isMeasurable(sc.successCriterion)),
      hint: 'Étape 3 — ex. « moyens engagés en moins de 2 min », « aucun appel perdu » ; « ça marche » ne se vérifie pas.',
    },
    {
      id: 'modes',
      label: 'Modes de fonctionnement décrits, chacun illustré par un scénario',
      ok: modes.length > 0 && modes.every((m) => m.scenarioIds.some((id) => scenarioIds.has(id))),
      hint: 'Étape 3 — normal, dégradé, maintenance… (§5) ; « Proposer depuis les familles des scénarios ».',
    },
    {
      id: 'hypotheses',
      label: 'Hypothèses qualifiées (risque et vérification)',
      ok: statedHypotheses(c).length > 0 && statedHypotheses(c).every((h) => filled(h.risk) && filled(h.verification)),
      hint: 'Étape 1 — peu d’hypothèses, chacune liée à un risque, à un moyen de la vérifier et si possible à un scénario de rechange.',
    },
    {
      id: 'review',
      label: 'Revue contradictoire menée, chaque objection tranchée',
      ok: (c.challenges ?? []).length > 0 && openChallenges(c).length === 0,
      hint: 'Étape 4 — retenue (le concept change), acceptée comme risque, ou écartée avec sa raison.',
    },
    {
      id: 'fallenHypotheses',
      label: 'Aucune hypothèse tombée',
      ok: fallenHypotheses(c).length === 0,
      hint: 'Une hypothèse tombée remet le concept en cause : révisez-le, puis reformulez ou retirez l’hypothèse.',
    },
    {
      id: 'impacts',
      label: 'Impacts sur l’organisation et pendant la transition décrits',
      ok: isSentence(c.organizationalImpacts) && filled(c.transitionImpacts),
      hint: '§8 — effectifs, compétences, procédures ; double fonctionnement, reprise des données, formation.',
    },
    // Lot K1 : un rôle qui n'a plus d'activité dans la Cible.
    {
      id: 'goneRoles',
      label: 'Le devenir des rôles qui disparaissent d’une mission est décrit',
      ok: untoldRoles.length === 0,
      hint:
        untoldRoles.length === 0
          ? '§8 — un rôle sans activité dans la Cible : réaffectation, formation, effectifs.'
          : `${untoldRoles.map((g) => `« ${g.actor} » (${g.mission.name})`).join(', ')} — plus aucune activité dans la Cible : dire son devenir dans les impacts sur l’organisation (§8).`,
    },
    { id: 'risks', label: 'Risques listés', ok: statedRisks(c).length > 0 || statedHypotheses(c).some((h) => filled(h.risk)), hint: '§8.' },
    // Lot K5 du 2e audit qualité : un risque d'une ligne ne se gère pas.
    {
      id: 'riskMitigation',
      label: 'Chaque risque a sa conséquence et sa parade',
      ok: unqualified.length === 0,
      hint:
        unqualified.length === 0
          ? '§8 — ce qui peut arriver, ce que cela coûte s’il survient, comment on le prévient ou on s’en remet.'
          : `${unqualified
              .map((r) => `${r.code} (${[!filled(r.effect) && 'conséquence', !filled(r.mitigation) && 'parade'].filter(Boolean).join(' et ')} à dire)`)
              .join(', ')} — étape 1 (Cadrer), §8.`,
    },
    {
      id: 'needs',
      label: 'Chaque besoin révélé par un scénario a sa SSS',
      ok: needs.length > 0 && needs.every((n) => n.spec),
      hint: 'Étape 3 — besoins révélés de chaque fiche ; étape 6 — « Créer la SSS ».',
    },
    {
      id: 'moe',
      label: 'Mesures d’efficacité chiffrées (valeur de départ et cible différentes)',
      ok: product.kpis.length > 0 && product.kpis.every((k) => kpiProblem(k) === null),
      hint: product.kpis.some((k) => kpiProblem(k) === 'same')
        ? `§9 — cible égale au départ, aucun effet mesuré : ${product.kpis
            .filter((k) => kpiProblem(k) === 'same')
            .map((k) => `« ${k.name} »`)
            .join(', ')}.`
        : '§9 — KPI du produit ; un indicateur qualitatif se chiffre sur une échelle (note sur 5…).',
    },
    // Lot K5 : « 25 → 10 s », mais pour quand, avec quelle version ?
    {
      id: 'moeHorizon',
      label: 'Chaque mesure d’efficacité dit pour quand (échéance ou version)',
      ok: product.kpis.length > 0 && undated.length === 0,
      hint:
        undated.length > 0 && undated.length < product.kpis.length
          ? `Sans échéance : ${undated.map((k) => `« ${k.name} »`).join(', ')} — Cadrer › Stratégie, §9.`
          : '§9 « Échéance » — Cadrer › Stratégie : la version du produit qui tient la cible, et quand (« 6 mois après la mise en service »).',
    },
    {
      id: 'moeMeasured',
      label: 'Chaque mesure d’efficacité rattachée à l’endroit de la mission où elle se mesure',
      ok: product.kpis.length > 0 && product.kpis.every((k) => targets.some((t) => [...t.phases, ...t.activities].some((x) => x.kpiLinks.includes(k.id)))),
      hint: '§9 « Mesuré sur » — fiche de la phase ou de l’activité de la Cible, rubrique KPI.',
    },
    {
      id: 'analysis',
      label: 'Système proposé analysé (avantages et limites argumentés, alternatives)',
      ok: isSentence(c.advantages) && isSentence(c.disadvantages) && filled(c.alternatives),
      hint: '§10 — y compris les autres concepts envisagés et les compromis retenus.',
    },
    {
      id: 'substance',
      label: 'Textes rédigés ancrés dans les missions (ils citent un acteur, une mission, une activité ou un chiffre)',
      ok: generic.length === 0,
      hint:
        generic.length === 0
          ? 'Un texte qui vaudrait pour n’importe quel produit ne dit rien à l’exploitant.'
          : `Génériques : ${generic.map((f) => f.label).join(', ')} — à réécrire avec les acteurs, les activités ou les chiffres du CONOPS.`,
    },
    {
      id: 'acronyms',
      label: 'Sigles du document définis au glossaire',
      ok: acronyms.length === 0,
      hint:
        acronyms.length === 0
          ? 'Annexe D — chaque sigle employé, avec sa forme développée.'
          : `À définir (annexe D, une ligne « Sigle : définition » chacun) : ${acronyms.join(', ')}.`,
    },
    { id: 'references', label: 'Documents de référence listés', ok: (c.references ?? []).some((r) => filled(r)), hint: 'Annexe E — textes applicables et documents cités.' },
    {
      id: 'reviewApproved',
      label: 'Relu et approuvé (exploitant, et MOA / maîtrise d’œuvre s’ils sont sollicités)',
      ok: allApproved(reviewOf(c)),
      hint: 'Annexe C — nommer les relecteurs, « Soumettre en relecture », recueillir les avis.',
    },
    {
      id: 'aiReviewed',
      label: 'Aucune proposition de l’IA en attente de relecture',
      ok: pendingProposals(c, missions, product.kpis).length === 0,
      hint: 'Chaque texte marqué ✨ se relit : le modifier ou « Valider » le fait sien.',
    },
    {
      id: 'aiHoles',
      label: 'Aucun trou laissé dans le texte ([à chiffrer], [à préciser], (à vérifier))',
      ok: holes.length === 0,
      hint:
        holes.length === 0
          ? 'Ce que l’IA écrit quand une information manque : à remplacer par la vraie valeur, ou à retirer.'
          : `À remplacer par la vraie valeur, ou à retirer : ${holes.map((h) => `§${h.number} (${h.count})`).join(', ')}.`,
    },
    {
      id: 'comments',
      label: 'Aucun commentaire de relecture en suspens',
      ok: openComments(c.comments).length === 0,
      hint: 'Chaque commentaire traité (« Marquer comme traité ») ; le sommaire signale les sections concernées (💬).',
    },
    { id: 'validation', label: 'Validé par l’exploitant', ok: filled(c.validatedBy) && filled(c.validatedAt), hint: 'Annexe C — puis figé pour chaque version du produit.' },
    { id: 'length', label: `Longueur raisonnable (≈ ${pages} page${pages > 1 ? 's' : ''}, 30 au plus)`, ok: pages <= 30, hint: '15 à 30 pages lues valent mieux que 150 ignorées.' },
  ]
  const leveled = checks.map((check) => ({ ...check, level: checkLevel(check.id) }))
  if (targets.length > 0) return leveled
  return leveled.map((check) => {
    if (check.id === 'missions' && missions.length > 0)
      return { ...check, hint: 'Créez la Cible d’une mission : étape 2, Cartographier, ou directement depuis Scénariser.' }
    return NEEDS_TARGET.has(check.id) && !check.ok ? { ...check, after: 'target' } : check
  })
}
