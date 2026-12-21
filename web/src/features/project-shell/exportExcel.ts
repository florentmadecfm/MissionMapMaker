import type { Product, Project } from '../../api/types'
import { formatUserStoryGherkin } from '../products/gherkin'
import { buildKpiTree } from '../products/kpiTree'
import { versionColorOf, versionTagOf } from '../products/productVersions'

// exceljs pèse plusieurs centaines de Ko à lui seul : importé
// dynamiquement ici plutôt qu'en haut de fichier, pour que ce coût ne
// parte que si l'utilisateur clique effectivement sur "Exporter en
// Excel", au lieu d'alourdir le bundle initial de toute l'application
// (même principe que l'extraction de PDF, voir pdfText.ts). Préféré à
// `xlsx` (SheetJS), qui porte une vulnérabilité haute sévérité non
// corrigée sur le registre npm (prototype pollution / ReDoS).

function actorName(project: Project, actorId: string) {
  return project.actors.find((a) => a.id === actorId)?.name ?? '(acteur supprimé)'
}

function phaseName(project: Project, phaseId: string) {
  return project.phases.find((p) => p.id === phaseId)?.name ?? '(phase supprimée)'
}

function activityLabel(project: Project, activityId: string) {
  const act = project.activities.find((a) => a.id === activityId)
  if (!act) return '(activité supprimée)'
  return `${act.name} (${actorName(project, act.actorId)})`
}

const SPEC_TYPE_LABELS: Record<string, string> = {
  StakeholderNeed: 'Besoin partie prenante (SSS)',
  SystemRequirement: 'Exigence système',
  SubsystemRequirement: 'Exigence sous-système',
  VerificationCriterion: 'Critère de vérification',
}

// Noms (pas les ids, illisibles dans un tableur) des KPI liés — utilisé
// pour la colonne "KPI liés" des feuilles Activités/Phases. `product`
// peut être null (aucun produit associé à cette mission) : renvoie alors
// une chaîne vide plutôt que de planter.
// Colonne « Version » (vue CONOPS) : le NOM de la version, « Hors
// produit », ou vide (non précisée) — relu par nom à l'import
// (importExcel.ts), l'id n'ayant pas de sens hors de l'application.
function versionCell(product: Product | null, versionId: string | undefined): string {
  return versionTagOf({ productVersionId: versionId }, product?.versions ?? []) ?? ''
}

function kpiNames(product: Product | null, kpiIds: string[]): string {
  if (!product) return ''
  return kpiIds
    .map((id) => product.kpis.find((k) => k.id === id)?.name)
    .filter((name): name is string => Boolean(name))
    .join(', ')
}

interface Column {
  header: string
  key: string
  width: number
}

// Assemble une feuille par catégorie (acteurs, phases, activités, user
// stories, interactions, spécifications, tests V&V, traçabilité, produit
// et ses KPI), avec des libellés lisibles (noms résolus depuis les ids)
// plutôt que les identifiants internes bruts, et déclenche le
// téléchargement du classeur. `product` (le produit associé à cette
// mission, ou null) et `linkedMissionNames` (les AUTRES missions liées à
// ce même produit, à titre indicatif) sont fournis par ProjectShell.tsx —
// voir la feuille "Produit" ci-dessous. Les feuilles Spécifications/Tests
// V&V/Traçabilité sont désormais sourcées depuis `product` (plus
// `project`, voir api/types.ts : les spécifications/tests qualifient le
// produit, pas une mission précise) — vides si aucun produit n'est
// associé.
export async function exportProjectToExcel(project: Project, product: Product | null, linkedMissionNames: string[]) {
  const ExcelJS = (await import('exceljs')).default
  const wb = buildProjectWorkbook(ExcelJS, project, product, linkedMissionNames)
  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = `${project.name || 'projet'}.xlsx`.replace(/[/\\?%*:|"<>]/g, '_')
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Classeur de la mission, sans le téléchargement (testable : aller-retour
// avec importProjectFromExcel, voir excelRoundTrip.test.ts).
export function buildProjectWorkbook(
  ExcelJS: typeof import('exceljs'),
  project: Project,
  product: Product | null,
  linkedMissionNames: string[],
) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Pulse.MissionMap'
  wb.created = new Date()

  const addSheet = (name: string, columns: Column[], rows: Record<string, unknown>[]) => {
    const sheet = wb.addWorksheet(name)
    sheet.columns = columns
    sheet.getRow(1).font = { bold: true }
    sheet.addRows(rows)
  }

  addSheet(
    'Acteurs',
    [
      { header: 'Nom', key: 'nom', width: 26 },
      { header: 'Couleur', key: 'couleur', width: 12 },
      { header: 'Description', key: 'description', width: 50 },
      { header: 'Sous-lignes', key: 'sousLignes', width: 12 },
      { header: 'Back-stage', key: 'backstage', width: 12 },
      { header: 'Système', key: 'system', width: 10 },
      { header: 'À propos', key: 'about', width: 40 },
      { header: 'Bio', key: 'bio', width: 50 },
    ],
    project.actors.map((a) => ({
      nom: a.name,
      couleur: a.color,
      description: a.description,
      sousLignes: a.subLanes,
      backstage: a.backstage ? 'Oui' : 'Non',
      system: a.kind === 'system' ? 'Oui' : 'Non',
      about: a.about,
      bio: a.bio,
    })),
  )

  addSheet(
    'Objectifs acteur',
    [
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Texte', key: 'texte', width: 60 },
    ],
    project.actors.flatMap((a) => a.goals.map((g) => ({ acteur: a.name, texte: g.text }))),
  )

  addSheet(
    'Points de friction acteur',
    [
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Texte', key: 'texte', width: 60 },
    ],
    project.actors.flatMap((a) => a.painPoints.map((p) => ({ acteur: a.name, texte: p.text }))),
  )

  addSheet(
    'Phases',
    [
      { header: 'Ordre', key: 'ordre', width: 8 },
      { header: 'Nom', key: 'nom', width: 40 },
      { header: 'Icône', key: 'icone', width: 10 },
      { header: 'Sous-colonnes', key: 'sousColonnes', width: 14 },
      { header: 'Durée', key: 'duree', width: 14 },
      { header: 'Satisfaction (1-5)', key: 'satisfaction', width: 16 },
      { header: 'KPI liés', key: 'kpis', width: 30 },
    ],
    [...project.phases]
      .sort((a, b) => a.order - b.order)
      .map((p) => ({
        ordre: p.order,
        nom: p.name,
        icone: p.icon,
        sousColonnes: p.subColumns,
        duree: p.duration ?? '',
        satisfaction: p.satisfactionScore ? p.satisfactionScore : '',
        kpis: kpiNames(product, p.kpiLinks),
      })),
  )

  addSheet(
    'Activités',
    [
      { header: 'Nom', key: 'nom', width: 40 },
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Phase', key: 'phase', width: 24 },
      { header: 'Description', key: 'description', width: 50 },
      { header: 'Texte source', key: 'texteSource', width: 50 },
      { header: 'Spécifications liées', key: 'specs', width: 30 },
      { header: 'KPI liés', key: 'kpis', width: 30 },
      { header: 'Version', key: 'version', width: 16 },
      { header: 'Sous-colonne', key: 'sousColonne', width: 12 },
      { header: 'Sous-ligne', key: 'sousLigne', width: 12 },
      { header: 'Décalage X', key: 'decalageX', width: 12 },
      { header: 'Décalage Y', key: 'decalageY', width: 12 },
    ],
    project.activities.map((act) => ({
      nom: act.name,
      acteur: actorName(project, act.actorId),
      phase: phaseName(project, act.phaseId),
      description: act.description,
      texteSource: act.sourceText ?? '',
      specs: act.traceLinks
        .map((specId) => product?.specifications.find((s) => s.id === specId)?.code)
        .filter(Boolean)
        .join(', '),
      kpis: kpiNames(product, act.kpiLinks),
      version: versionCell(product, act.productVersionId),
      sousColonne: act.column,
      sousLigne: act.subRow,
      decalageX: act.offsetX,
      decalageY: act.offsetY,
    })),
  )
  // Code couleur par numéro de version (le même que le diagramme) : fond
  // pastel de la cellule « Version ».
  const activitySheet = wb.getWorksheet('Activités')
  project.activities.forEach((act, i) => {
    const color = versionColorOf(act, product?.versions ?? [])
    if (!color || !activitySheet) return
    activitySheet.getRow(i + 2).getCell('version').fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: `FF${color.fill.slice(1).toUpperCase()}` },
    }
  })

  addSheet(
    'User stories',
    [
      { header: 'Activité', key: 'activite', width: 40 },
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Titre', key: 'titre', width: 40 },
      { header: 'Priorité', key: 'priorite', width: 12 },
      { header: 'Release', key: 'release', width: 14 },
      { header: 'Statut', key: 'statut', width: 14 },
    ],
    project.activities.flatMap((act) =>
      act.userStories.map((us) => ({
        activite: act.name,
        acteur: actorName(project, act.actorId),
        titre: us.title,
        priorite: us.priority,
        release: us.release,
        statut: us.status,
      })),
    ),
  )

  addSheet(
    'Points de friction',
    [
      { header: 'Activité', key: 'activite', width: 40 },
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Texte', key: 'texte', width: 60 },
      { header: 'Résolu (SSS)', key: 'resolu', width: 14 },
    ],
    project.activities.flatMap((act) =>
      act.painPoints.map((pp) => ({
        activite: act.name,
        acteur: actorName(project, act.actorId),
        texte: pp.text,
        // Code de la SSS générée pour la solution choisie (ADR-066) —
        // vide tant qu'aucune solution n'a été retenue.
        resolu: product?.specifications.find((s) => s.id === pp.resolvedBySpecId)?.code ?? '',
      })),
    ),
  )

  addSheet(
    'Interactions',
    [
      { header: 'Depuis', key: 'depuis', width: 34 },
      { header: 'Vers', key: 'vers', width: 34 },
      { header: 'Information échangée', key: 'information', width: 40 },
      { header: 'Description', key: 'description', width: 40 },
      { header: 'Condition (embranchement)', key: 'condition', width: 34 },
      { header: 'Preuve(s) physique(s)', key: 'physicalEvidence', width: 34 },
    ],
    project.interactions.map((i) => ({
      depuis: activityLabel(project, i.fromActivityId),
      vers: activityLabel(project, i.toActivityId),
      information: i.information,
      description: i.description ?? '',
      condition: i.condition ?? '',
      physicalEvidence: i.physicalEvidence ?? '',
    })),
  )

  addSheet(
    'Spécifications',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Type', key: 'type', width: 28 },
      { header: 'Texte', key: 'texte', width: 60 },
      { header: 'Justification', key: 'justification', width: 40 },
      { header: 'Parent', key: 'parent', width: 12 },
      { header: 'Statut', key: 'statut', width: 12 },
      { header: 'Priorité', key: 'priorite', width: 12 },
    ],
    (product?.specifications ?? []).map((s) => ({
      code: s.code,
      type: SPEC_TYPE_LABELS[s.type] ?? s.type,
      texte: s.text,
      justification: s.rationale ?? '',
      parent: product?.specifications.find((p) => p.id === s.parentId)?.code ?? '',
      statut: s.status,
      priorite: s.priority,
    })),
  )

  // User Stories Gherkin du produit (une ligne par User Story, texte
  // Gherkin complet dans une seule cellule — copiable tel quel dans un
  // fichier .feature, relu par parseUserStoryGherkin à l'import). Nom de
  // feuille distinct de "User stories" ci-dessus (backlog d'activité,
  // autre concept, voir api/types.ts) : Excel compare les noms de feuille
  // sans tenir compte de la casse.
  addSheet(
    'User Stories Gherkin',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Spécification', key: 'specification', width: 14 },
      { header: 'Titre', key: 'titre', width: 40 },
      { header: 'Gherkin', key: 'gherkin', width: 80 },
      { header: "Critères d'acceptation", key: 'criteres', width: 50 },
      { header: 'Statut', key: 'statut', width: 12 },
    ],
    (product?.userStories ?? []).map((us) => {
      const specCode = product?.specifications.find((s) => s.id === us.specificationId)?.code ?? ''
      return {
        code: us.code,
        specification: specCode,
        titre: us.title,
        gherkin: formatUserStoryGherkin(us, specCode || undefined),
        criteres: us.acceptanceCriteria.join('\n'),
        statut: us.status,
      }
    }),
  )

  addSheet(
    'Tests V&V',
    [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Titre', key: 'titre', width: 40 },
      { header: 'Spécification', key: 'specification', width: 14 },
      { header: 'User Story', key: 'userStory', width: 12 },
      { header: 'Préconditions', key: 'preconditions', width: 40 },
      { header: 'Étapes', key: 'etapes', width: 60 },
      { header: "Critères d'acceptation", key: 'criteres', width: 50 },
      { header: 'Statut', key: 'statut', width: 12 },
    ],
    (product?.testScenarios ?? []).map((t) => ({
      code: t.code,
      titre: t.title,
      specification: product?.specifications.find((s) => s.id === t.specificationId)?.code ?? '',
      userStory: t.userStoryId ? (product?.userStories.find((us) => us.id === t.userStoryId)?.code ?? '') : '',
      preconditions: t.preconditions ?? '',
      etapes: t.steps.map((s, i) => `${i + 1}. ${s.action} → ${s.expectedResult}`).join('\n'),
      criteres: t.acceptanceCriteria.join('\n'),
      statut: t.status,
    })),
  )

  addSheet(
    'Traçabilité',
    [
      { header: 'Activité', key: 'activite', width: 40 },
      { header: 'Acteur', key: 'acteur', width: 24 },
      { header: 'Spécification', key: 'specification', width: 14 },
      { header: 'Texte de la spécification', key: 'texte', width: 60 },
      { header: 'Testée par', key: 'testeePar', width: 24 },
    ],
    project.activities.flatMap((act) =>
      act.traceLinks.map((specId) => {
        const spec = product?.specifications.find((s) => s.id === specId)
        const testedBy = (product?.testScenarios ?? [])
          .filter((t) => t.specificationId === specId)
          .map((t) => t.code)
          .join(', ')
        return {
          activite: act.name,
          acteur: actorName(project, act.actorId),
          specification: spec?.code ?? '(spécification supprimée)',
          texte: spec?.text ?? '',
          testeePar: testedBy || '—',
        }
      }),
    ),
  )

  // Produit associé à cette mission (Phase 1 du plan Produit/Vision/KPI) —
  // exporté à titre de RÉFÉRENCE (voir le commentaire sur `product` dans
  // ExportImportMenu.tsx : jamais modifié/réassigné par un import, un même
  // produit pouvant être partagé par plusieurs missions). "Autres missions
  // liées" liste les AUTRES missions rattachées à ce même produit, pour
  // rendre visible ce partage plutôt que de le laisser invisible dans le
  // fichier.
  addSheet(
    'Produit',
    [
      { header: 'Champ', key: 'champ', width: 24 },
      { header: 'Valeur', key: 'valeur', width: 80 },
    ],
    product
      ? [
          { champ: 'Nom du produit', valeur: product.name },
          { champ: 'Vision', valeur: product.visionStatement ?? '' },
          { champ: 'Différenciateurs', valeur: product.differentiators.join('\n') },
          { champ: 'Piliers stratégiques', valeur: product.pillars.join('\n') },
          {
            champ: 'Autres missions liées à ce produit',
            valeur: linkedMissionNames.length > 0 ? linkedMissionNames.join('\n') : '(aucune autre)',
          },
        ]
      : [{ champ: 'Produit associé', valeur: '(aucun)' }],
  )

  // Liste à plat ordonnée en profondeur (buildKpiTree, kpiTree.ts) — même
  // logique de rendu que ProductsScreen.tsx, l'indentation du nom
  // (espaces en préfixe) suggère la hiérarchie sans avoir besoin d'une
  // colonne dédiée. Cette indentation n'affecte pas la résolution de la
  // colonne "KPI liés" des feuilles Activités/Phases à l'import (comparée
  // par nom déjà `.trim()`, voir importExcel.ts).
  addSheet(
    'KPI produit',
    [
      { header: 'Nom', key: 'nom', width: 36 },
      { header: 'Définition', key: 'definition', width: 50 },
      { header: 'Unité', key: 'unite', width: 14 },
      { header: 'Actuel', key: 'actuel', width: 14 },
      { header: 'Cible', key: 'cible', width: 14 },
      { header: 'Pilier', key: 'pilier', width: 24 },
      { header: 'Sous-KPI de', key: 'sousKpiDe', width: 30 },
    ],
    product
      ? buildKpiTree(product.kpis).map(({ kpi, depth }) => ({
          nom: `${'  '.repeat(depth)}${kpi.name}`,
          definition: kpi.definition ?? '',
          unite: kpi.unit ?? '',
          actuel: kpi.baseline ?? '',
          cible: kpi.target ?? '',
          pilier: kpi.pillar ?? '',
          sousKpiDe: product.kpis.find((k) => k.id === kpi.parentId)?.name ?? '',
        }))
      : [],
  )

  return wb
}
