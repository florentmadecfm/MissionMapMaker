import type { ConopsScenario, Product, Project } from '../../api/types'
import { versionState } from './productVersions'
import { filled, isOut, sortedActivities } from './conopsShared'
import { KINDS, SCENARIO_KIND_LABEL, discardedScenarios, retainedScenarios, scenarioCoverage } from './conopsScenarios'
import { revealedNeeds } from './conopsNeeds'

// --- Indicateurs de l'étape 3 (vue d'ensemble des scénarios) ---

// Ce qu'il manque à la fiche d'un scénario retenu pour être complète.
export function missingSheetFields(sc: ConopsScenario): string[] {
  return [
    filled(sc.trigger) ? '' : 'déclencheur',
    filled(sc.decisionPoint?.who) ? '' : 'point de décision',
    // Lot K4 : un décideur sans ce qu'il décide.
    !filled(sc.decisionPoint?.who) || filled(sc.decisionPoint?.what) ? '' : 'ce qui est décidé',
    filled(sc.outcome) ? '' : 'résultat',
    filled(sc.successCriterion) ? '' : 'critère de succès',
  ].filter(Boolean)
}

export interface ScenarioIndicators {
  retained: number
  discarded: number
  // Missions (avec une Cible) qui ont un nominal et une exception ou une panne.
  missionsCovered: number
  missionsTotal: number
  // Couverture du concept : activités du produit (Cible, situées dans une
  // version — à défaut, toutes sauf le hors produit) parcourues par au
  // moins une étape d'un scénario retenu.
  activitiesTraversed: number
  activitiesTotal: number
  // Les activités du produit qu'aucun scénario retenu ne parcourt
  // (« Mission › Activité »), pour l'infobulle de la tuile.
  activitiesUntraversed: string[]
  // Complétude des cas : au moins un scénario retenu par famille (nominal,
  // charge, exception, panne, maintenance) et par mission avec une Cible.
  kindCellsCovered: number
  kindCellsTotal: number
  // Les cases encore vides (« Mission — Famille »).
  kindCellsMissing: string[]
  complete: number
  needs: number
  needsWithSpec: number
}

export function scenarioIndicators(product: Product, missions: Project[]): ScenarioIndicators {
  const retained = retainedScenarios(product.conops)
  const coverage = scenarioCoverage(product, missions)
  let traversed = 0
  let total = 0
  const untraversed: string[] = []
  for (const m of missions) {
    const t = m.target
    if (!t) continue
    const inVersion = t.activities.filter((a) => versionState(a, product.versions).kind === 'version')
    const scope = inVersion.length > 0 ? inVersion : t.activities.filter((a) => !isOut(product, a))
    const passed = new Set(retained.filter((sc) => sc.missionId === m.id).flatMap((sc) => sc.steps.map((st) => st.activityId)))
    total += scope.length
    traversed += scope.filter((a) => passed.has(a.id)).length
    for (const a of sortedActivities({ phases: t.phases, activities: scope })) {
      if (!passed.has(a.id)) untraversed.push(`${m.name} › ${a.name}`)
    }
  }
  const kindCellsMissing = coverage.flatMap((row) =>
    KINDS.filter((k) => row.cells[k].length === 0).map((k) => `${row.mission.name} — ${SCENARIO_KIND_LABEL[k]}`),
  )
  const needs = revealedNeeds(product)
  return {
    retained: retained.length,
    discarded: discardedScenarios(product.conops).length,
    missionsCovered: coverage.filter((row) => row.cells.nominal.length > 0 && row.cells.exception.length + row.cells.failure.length > 0).length,
    missionsTotal: coverage.length,
    activitiesTraversed: traversed,
    activitiesTotal: total,
    activitiesUntraversed: untraversed,
    kindCellsCovered: coverage.length * KINDS.length - kindCellsMissing.length,
    kindCellsTotal: coverage.length * KINDS.length,
    kindCellsMissing,
    complete: retained.filter((sc) => missingSheetFields(sc).length === 0).length,
    needs: needs.length,
    needsWithSpec: needs.filter((n) => n.spec).length,
  }
}
