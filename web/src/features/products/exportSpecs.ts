import type { Workbook } from 'exceljs'
import type { GherkinUserStory, ProductVersion, Specification, TestScenario } from '../../api/types'
import { formatUserStoryGherkin } from './gherkin'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { OUT_OF_PRODUCT_LABEL, versionLabel, versionTagOf } from './productVersions'
import { activityLabel, SPEC_TYPES } from './SpecificationList'

// Export Excel des exigences (bouton "Exporter les spécifications" de
// l'onglet "Spécification et VV" du produit et de l'onglet de mission du
// même nom). Côté produit : le CUMUL des exigences de toutes les missions
// rattachées ; côté mission : celles que trace sa Cible. Distinct de
// l'export Excel complet d'une mission (exportExcel.ts, réimportable) :
// ici un document de travail à transmettre (développeurs, testeurs,
// recette), une ligne par exigence / User Story / test, texte Gherkin
// complet compris.

export interface SpecExportInput {
  // Nom du fichier (sans extension).
  title: string
  // Périmètre exporté, en clair (feuille "Synthèse").
  scope: string
  specifications: Specification[]
  userStories: GherkinUserStory[]
  testScenarios: TestScenario[]
  // Activités Cible qui tracent chaque spécification.
  rowsBySpec: Map<string, ActivityRow[]>
  // Versions du produit : étiquette de version de chaque activité tracée
  // (vue CONOPS) — absent : aucune étiquette.
  versions?: ProductVersion[]
}

const STATUS_LABELS: Record<string, string> = { draft: 'brouillon', approved: 'approuvé', deprecated: 'obsolète' }

const lines = (items: string[]) => items.filter((s) => s.trim()).join('\n')

// Construit le classeur (séparé du téléchargement pour être testable).
export function buildSpecsWorkbook(ExcelJS: typeof import('exceljs'), input: SpecExportInput): Workbook {
  const { specifications, userStories, testScenarios, rowsBySpec } = input
  const versions = input.versions ?? []
  const specCode = (id: string) => specifications.find((s) => s.id === id)?.code ?? ''
  // Activité tracée avec son étiquette de version (« … [V1] »), la même
  // que sur les cartes du diagramme.
  const tagOf = (r: ActivityRow) => versionTagOf(r.activity, versions)
  const activityWithTag = (r: ActivityRow) => {
    const tag = tagOf(r)
    return tag ? `${activityLabel(r)} [${tag}]` : activityLabel(r)
  }
  // Versions des activités d'une SSS, dans l'ordre de livraison du produit
  // (« Hors produit » en dernier) : colonne filtrable dans Excel.
  const versionsOf = (rows: ActivityRow[]) => {
    const tags = new Set(rows.map(tagOf).filter((t): t is string => t !== null))
    const ordered = versions.map(versionLabel).filter((name) => tags.has(name))
    return tags.has(OUT_OF_PRODUCT_LABEL) ? [...ordered, OUT_OF_PRODUCT_LABEL] : ordered
  }
  const storyCode = (id?: string) => (id ? (userStories.find((us) => us.id === id)?.code ?? '') : '')

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Pulse.MissionMap'
  wb.created = new Date()

  const addSheet = (name: string, columns: { header: string; key: string; width: number }[], rows: Record<string, unknown>[]) => {
    const sheet = wb.addWorksheet(name)
    sheet.columns = columns
    sheet.getRow(1).font = { bold: true }
    sheet.addRows(rows)
    // Texte long (exigences, Gherkin, étapes) : retour à la ligne dans la
    // cellule plutôt qu'une ligne tronquée.
    sheet.eachRow((row, n) => {
      if (n > 1) row.alignment = { vertical: 'top', wrapText: true }
    })
    sheet.views = [{ state: 'frozen', ySplit: 1 }]
  }

  const edgeCases = userStories.reduce((n, us) => n + us.scenarios.filter((sc) => sc.edgeCase).length, 0)
  const scenarios = userStories.reduce((n, us) => n + us.scenarios.length, 0)
  addSheet(
    'Synthèse',
    [
      { header: 'Élément', key: 'item', width: 34 },
      { header: 'Valeur', key: 'value', width: 90 },
    ],
    [
      { item: 'Périmètre', value: input.scope },
      { item: 'Exporté le', value: new Date().toLocaleString('fr-FR') },
      { item: 'Spécifications (SSS)', value: specifications.length },
      { item: 'User Stories Gherkin', value: userStories.length },
      { item: 'Scénarios Gherkin (dont cas limites)', value: `${scenarios} (${edgeCases})` },
      { item: 'Tests V&V', value: testScenarios.length },
      {
        item: 'SSS sans User Story',
        value: specifications.filter((s) => !userStories.some((us) => us.specificationId === s.id)).length,
      },
      { item: 'SSS sans test', value: specifications.filter((s) => !testScenarios.some((t) => t.specificationId === s.id)).length },
    ],
  )

  addSheet(
    'SSS',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Type', key: 'type', width: 26 },
      { header: 'Texte', key: 'text', width: 70 },
      { header: 'Justification', key: 'rationale', width: 45 },
      { header: 'Statut', key: 'status', width: 12 },
      { header: 'Priorité', key: 'priority', width: 10 },
      { header: 'Parent', key: 'parent', width: 12 },
      { header: 'Missions', key: 'missions', width: 28 },
      { header: 'Activités (Cible)', key: 'activities', width: 45 },
      { header: 'Versions', key: 'versions', width: 18 },
      { header: 'User Stories', key: 'stories', width: 18 },
      { header: 'Tests', key: 'tests', width: 18 },
    ],
    specifications.map((s) => {
      const rows = rowsBySpec.get(s.id) ?? []
      return {
        code: s.code,
        type: SPEC_TYPES.find((t) => t.value === s.type)?.label ?? s.type,
        text: s.text,
        rationale: s.rationale ?? '',
        status: STATUS_LABELS[s.status] ?? s.status,
        priority: s.priority,
        parent: s.parentId ? specCode(s.parentId) : '',
        missions: lines([...new Set(rows.map((r) => r.missionName))]),
        activities: lines(rows.map(activityWithTag)),
        versions: lines(versionsOf(rows)),
        stories: lines(userStories.filter((us) => us.specificationId === s.id).map((us) => us.code)),
        tests: lines(testScenarios.filter((t) => t.specificationId === s.id).map((t) => t.code)),
      }
    }),
  )

  addSheet(
    'User Stories Gherkin',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'SSS', key: 'spec', width: 12 },
      { header: 'Titre', key: 'title', width: 32 },
      { header: 'En tant que', key: 'asA', width: 24 },
      { header: 'Je veux', key: 'iWant', width: 34 },
      { header: 'Afin de', key: 'soThat', width: 34 },
      { header: 'Scénarios', key: 'scenarios', width: 22 },
      { header: 'Gherkin', key: 'gherkin', width: 80 },
      { header: "Critères d'acceptation", key: 'criteria', width: 50 },
      { header: 'Statut', key: 'status', width: 12 },
      { header: 'Tests', key: 'tests', width: 18 },
    ],
    userStories.map((us) => {
      const code = specCode(us.specificationId)
      const edge = us.scenarios.filter((sc) => sc.edgeCase).length
      return {
        code: us.code,
        spec: code,
        title: us.title,
        asA: us.asA,
        iWant: us.iWant,
        soThat: us.soThat,
        scenarios: `${us.scenarios.length - edge} nominal(aux), ${edge} cas limite(s)`,
        gherkin: formatUserStoryGherkin(us, code || undefined),
        criteria: lines(us.acceptanceCriteria),
        status: STATUS_LABELS[us.status] ?? us.status,
        tests: lines(testScenarios.filter((t) => t.userStoryId === us.id).map((t) => t.code)),
      }
    }),
  )

  addSheet(
    'Tests V&V',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Titre', key: 'title', width: 36 },
      { header: 'SSS', key: 'spec', width: 12 },
      { header: 'User Story', key: 'story', width: 12 },
      { header: 'Préconditions', key: 'preconditions', width: 36 },
      { header: 'Étapes', key: 'steps', width: 60 },
      { header: "Critères d'acceptation", key: 'criteria', width: 50 },
      { header: 'Statut', key: 'status', width: 12 },
    ],
    testScenarios.map((t) => ({
      code: t.code,
      title: t.title,
      spec: specCode(t.specificationId),
      story: storyCode(t.userStoryId),
      preconditions: t.preconditions ?? '',
      steps: t.steps.map((step, i) => `${i + 1}. ${step.action} → ${step.expectedResult}`).join('\n'),
      criteria: lines(t.acceptanceCriteria),
      status: STATUS_LABELS[t.status] ?? t.status,
    })),
  )

  return wb
}

export async function exportSpecsToExcel(input: SpecExportInput): Promise<void> {
  // exceljs importé à la demande (voir exportExcel.ts).
  const ExcelJS = (await import('exceljs')).default
  const wb = buildSpecsWorkbook(ExcelJS, input)
  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = `${input.title || 'specifications'}.xlsx`.replace(/[/\\?%*:|"<>]/g, '_')
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
