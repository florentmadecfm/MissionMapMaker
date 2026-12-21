import type {
  Activity,
  Actor,
  ActorGoal,
  ActorPainPoint,
  GherkinUserStory,
  Interaction,
  PainPoint,
  Phase,
  Product,
  ProductVersion,
  Project,
  Specification,
  SpecificationType,
  TestScenario,
  TestStep,
  UserStory,
} from '../../api/types'
import { parseUserStoryGherkin } from '../products/gherkin'
import { newVersionId, OUT_OF_PRODUCT, OUT_OF_PRODUCT_LABEL } from '../products/productVersions'

// Reconstruit un projet à partir du classeur Excel produit par
// exportProjectToExcel (exportExcel.ts) : lecture par NOM de colonne (pas
// par index) puisque exceljs ne conserve pas, au chargement d'un fichier
// existant, les clés de colonne posées à l'écriture — seul le texte de
// l'en-tête (ligne 1) survit dans le fichier réellement écrit sur disque.
// Comme pour l'export, importé dynamiquement pour ne pas alourdir le
// bundle initial (voir exportExcel.ts).

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

const SPEC_TYPE_LABELS: Record<SpecificationType, string> = {
  StakeholderNeed: 'Besoin partie prenante (SSS)',
  SystemRequirement: 'Exigence système',
  SubsystemRequirement: 'Exigence sous-système',
  VerificationCriterion: 'Critère de vérification',
}
const SPEC_LABEL_TO_TYPE: Record<string, SpecificationType> = Object.fromEntries(
  (Object.entries(SPEC_TYPE_LABELS) as [SpecificationType, string][]).map(([type, label]) => [label, type]),
)

function coerce<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  const v = value.trim().toLowerCase()
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

function toNumber(value: string, fallback = 0): number {
  const n = Number(value.trim())
  return Number.isFinite(n) ? n : fallback
}

// Écho de "Oui"/"Non" (voir exportExcel.ts) — insensible à la casse et aux
// espaces, comme le reste de cette lecture par colonne nommée.
function toBool(value: string): boolean {
  return value.trim().toLowerCase() === 'oui'
}

// Une valeur hors de l'échelle 1-5 (cellule vide, texte libre laissé par
// erreur...) retombe sur 0 (non renseigné) plutôt qu'une valeur bornée
// arbitrairement — mieux vaut l'absence du point dans la courbe qu'un
// score inventé.
function clampSatisfaction(value: number): number {
  return value >= 1 && value <= 5 ? Math.round(value) : 0
}

// Une cellule exceljs peut être une valeur brute (ce que l'export écrit
// toujours) ou, si le fichier a été retouché à la main (texte enrichi,
// hyperlien, formule...), un objet porteur — on ne garde alors que le
// texte affichable plutôt que de planter ou d'importer "[object Object]".
function cellToString(value: unknown): string {
  if (value == null) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const v = value as { richText?: { text: string }[]; text?: string; result?: unknown }
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('')
    if (typeof v.text === 'string') return v.text
    if (v.result != null) return String(v.result)
    return ''
  }
  return String(value)
}

async function readSheet(wb: import('exceljs').Workbook, name: string): Promise<Record<string, string>[]> {
  const sheet = wb.getWorksheet(name)
  if (!sheet) return []

  const headers: Record<number, string> = {}
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber] = cellToString(cell.value).trim()
  })

  const rows: Record<string, string>[] = []
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const obj: Record<string, string> = {}
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const header = headers[colNumber]
      if (header) obj[header] = cellToString(cell.value)
    })
    if (Object.values(obj).some((v) => v.trim() !== '')) rows.push(obj)
  })
  return rows
}

// Découpe "Nom de l'activité (Nom de l'acteur)" — format écrit par
// activityLabel() à l'export — en (nomActivité, nomActeur). `.*` étant
// gourmand par défaut, le groupe 1 absorbe tout sauf la toute dernière
// parenthèse du texte, ce qui reste correct même si le nom de l'activité
// contient lui-même des parenthèses.
function splitActivityLabel(label: string): { name: string; actorName: string } | null {
  const m = /^(.*)\s+\(([^()]*)\)$/.exec(label.trim())
  if (!m) return null
  return { name: m[1].trim(), actorName: m[2].trim() }
}

// Découpe le texte "1. Action → Résultat attendu\n2. ..." écrit par
// exportExcel.ts en étapes structurées.
function parseSteps(text: string): TestStep[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const withoutNumber = line.replace(/^\d+\.\s*/, '')
      const [action, expectedResult] = withoutNumber.split('→').map((s) => s.trim())
      return { action: action ?? '', expectedResult: expectedResult ?? '' }
    })
    .filter((s) => s.action !== '' || s.expectedResult !== '')
}

// Une entrée par ligne non vide (critères d'acceptation, écrits un par
// ligne à l'export).
function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

export interface ImportExcelResult {
  // Les 4 collections de `base` (le projet actuellement ouvert) sont
  // remplacées par le contenu du fichier — id/name/createdAt/updatedAt/
  // productId de `base` conservés (le classeur ne porte pas ces champs).
  project: Project
  // Spécifications/scénarios de test du classeur — séparés de `project`
  // depuis leur déplacement vers le produit (voir api/types.ts) : à
  // charge de l'appelant (ExportImportMenu.tsx) de les fusionner dans le
  // PRODUIT associé, le cas échéant (voir son propre commentaire sur le
  // remplacement complet). `project.activities[*].traceLinks` référence
  // déjà leurs id fraîchement générés, cohérents entre les deux — mais
  // orphelins si l'appelant ne les persiste nulle part (aucun produit
  // associé).
  specifications: Specification[]
  testScenarios: TestScenario[]
  userStories: GherkinUserStory[]
  // Versions du produit après import : celles du produit, plus celles que
  // la colonne « Version » nomme sans qu'elles existent (créées, pour ne
  // perdre aucune information du classeur) — à reporter sur le produit
  // par l'appelant, comme les spécifications.
  versions: ProductVersion[]
}

// Reconstruit un Project à partir d'un fichier .xlsx exporté par
// exportProjectToExcel. `product` (le produit ACTUELLEMENT associé à
// `base`, ou null) sert à la fois à résoudre la colonne "KPI liés" des
// feuilles Activités/Phases (les noms qu'elle contient sont comparés,
// insensible à la casse, aux KPI de ce produit, jamais recréés depuis la
// feuille "KPI produit" elle-même, purement informative, voir
// exportExcel.ts — un nom sans correspondance est silencieusement ignoré
// plutôt que de planter, comme un code de spécification introuvable) et à
// numéroter les spécifications/tests importés à la suite de ceux déjà
// existants sur ce produit (voir ExportImportMenu.tsx, qui décide de la
// politique de remplacement). Comme toute autre modification de cet
// écran, le résultat remonte par onChange puis est sauvegardé
// automatiquement après un court délai d'inactivité (voir
// ProjectShell.tsx, runSave) — d'où la confirmation demandée par
// ExportImportMenu.tsx avant d'appeler cette fonction.
export async function importProjectFromExcel(file: File, base: Project, product: Product | null): Promise<ImportExcelResult> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  // exceljs type son argument comme un Buffer Node, mais accepte en
  // pratique un ArrayBuffer côté navigateur (bundle isomorphe) — ce
  // projet frontend n'a pas @types/node, donc le type attendu est
  // récupéré structurellement via Parameters<> plutôt que d'écrire
  // `Buffer` (introuvable) ou `any` (que ce projet évite partout ailleurs).
  type XlsxBuffer = Parameters<typeof wb.xlsx.load>[0]
  await wb.xlsx.load(new Uint8Array(await file.arrayBuffer()) as unknown as XlsxBuffer)

  // Résolution de la colonne "KPI liés" (Activités/Phases) contre le
  // produit ACTUELLEMENT associé à `base` — voir le commentaire de
  // importProjectFromExcel ci-dessus. Un nom sans correspondance (produit
  // changé depuis l'export, faute de frappe, KPI supprimé) est
  // silencieusement ignoré, même politique que specIdByCode plus bas pour
  // un code de spécification introuvable.
  const kpiIdByName = new Map((product?.kpis ?? []).map((k) => [k.name.trim().toLowerCase(), k.id]))
  function parseKpiLinks(value: string): string[] {
    return value
      .split(',')
      .map((name) => kpiIdByName.get(name.trim().toLowerCase()))
      .filter((id): id is string => Boolean(id))
  }

  // Colonne « Version » des activités (vue CONOPS) : relue par nom contre
  // les versions du produit ; un nom inconnu crée la version (contrairement
  // aux KPI, une version n'a rien d'autre qu'un nom : la recréer ne perd
  // rien). Sans produit associé, ignorée (aucun produit où la ranger).
  const versions = [...(product?.versions ?? [])]
  function parseVersion(value: string): string | undefined {
    const name = value.trim()
    if (!product || !name) return undefined
    if (name.toLowerCase() === OUT_OF_PRODUCT_LABEL.toLowerCase()) return OUT_OF_PRODUCT
    const existing = versions.find((v) => v.name.trim().toLowerCase() === name.toLowerCase())
    if (existing) return existing.id
    const created = { id: newVersionId(), name }
    versions.push(created)
    return created.id
  }

  const actorRows = await readSheet(wb, 'Acteurs')
  const actors: Actor[] = actorRows.map((r) => ({
    id: newId('act'),
    name: r['Nom'] ?? '',
    color: r['Couleur'] || '#2563eb',
    description: r['Description'] ?? '',
    subLanes: toNumber(r['Sous-lignes'] ?? '0'),
    backstage: toBool(r['Back-stage'] ?? ''),
    ...(toBool(r['Système'] ?? '') ? { kind: 'system' as const } : {}),
    about: r['À propos'] ?? '',
    bio: r['Bio'] ?? '',
    goals: [],
    painPoints: [],
  }))
  const actorIdByName = new Map(actors.map((a) => [a.name.trim().toLowerCase(), a.id]))

  const actorGoalRows = await readSheet(wb, 'Objectifs acteur')
  for (const r of actorGoalRows) {
    const actor = actors.find((a) => a.name.trim().toLowerCase() === (r['Acteur'] ?? '').trim().toLowerCase())
    const text = (r['Texte'] ?? '').trim()
    if (!actor || !text) continue
    const goal: ActorGoal = { id: newId('goal'), text }
    actor.goals.push(goal)
  }

  const actorPainPointRows = await readSheet(wb, 'Points de friction acteur')
  for (const r of actorPainPointRows) {
    const actor = actors.find((a) => a.name.trim().toLowerCase() === (r['Acteur'] ?? '').trim().toLowerCase())
    const text = (r['Texte'] ?? '').trim()
    if (!actor || !text) continue
    const painPoint: ActorPainPoint = { id: newId('app'), text }
    actor.painPoints.push(painPoint)
  }

  const phaseRows = await readSheet(wb, 'Phases')
  const phases: Phase[] = phaseRows.map((r, i) => ({
    id: newId('ph'),
    name: r['Nom'] ?? '',
    order: toNumber(r['Ordre'] ?? '0', i + 1),
    subColumns: toNumber(r['Sous-colonnes'] ?? '0'),
    icon: r['Icône'] ?? '',
    duration: r['Durée'] ?? '',
    satisfactionScore: clampSatisfaction(toNumber(r['Satisfaction (1-5)'] ?? '0')),
    kpiLinks: parseKpiLinks(r['KPI liés'] ?? ''),
  }))
  const phaseIdByName = new Map(phases.map((p) => [p.name.trim().toLowerCase(), p.id]))

  // Les spécifications sont créées en 2 passes : la colonne "Parent" d'une
  // ligne peut référencer une autre spécification listée plus bas dans la
  // feuille (l'export ne garantit pas un ordre topologique).
  const specRows = await readSheet(wb, 'Spécifications')
  const specifications: Specification[] = specRows.map((r) => ({
    id: newId('spec'),
    code: r['Code'] ?? '',
    type: SPEC_LABEL_TO_TYPE[r['Type'] ?? ''] ?? (r['Type'] as SpecificationType) ?? 'StakeholderNeed',
    text: r['Texte'] ?? '',
    rationale: r['Justification'] || undefined,
    status: coerce(r['Statut'] ?? '', ['draft', 'approved', 'deprecated'], 'draft'),
    priority: r['Priorité'] || 'should',
  }))
  const specIdByCode = new Map(specifications.map((s) => [s.code.trim().toLowerCase(), s.id]))
  specRows.forEach((r, i) => {
    const parentCode = (r['Parent'] ?? '').trim()
    if (parentCode) {
      specifications[i].parentId = specIdByCode.get(parentCode.toLowerCase())
    }
  })

  const activityRows = await readSheet(wb, 'Activités')
  const activities: Activity[] = activityRows.map((r) => {
    const actorId = actorIdByName.get((r['Acteur'] ?? '').trim().toLowerCase()) ?? actors[0]?.id ?? ''
    const phaseId = phaseIdByName.get((r['Phase'] ?? '').trim().toLowerCase()) ?? phases[0]?.id ?? ''
    const traceLinks = (r['Spécifications liées'] ?? '')
      .split(',')
      .map((code) => specIdByCode.get(code.trim().toLowerCase()))
      .filter((id): id is string => Boolean(id))
    const productVersionId = parseVersion(r['Version'] ?? '')
    return {
      id: newId('a'),
      name: r['Nom'] ?? '',
      actorId,
      phaseId,
      order: 0,
      column: toNumber(r['Sous-colonne'] ?? '0'),
      subRow: toNumber(r['Sous-ligne'] ?? '0'),
      offsetX: toNumber(r['Décalage X'] ?? '0'),
      offsetY: toNumber(r['Décalage Y'] ?? '0'),
      description: r['Description'] ?? '',
      sourceText: r['Texte source'] || undefined,
      userStories: [],
      traceLinks,
      painPoints: [],
      kpiLinks: parseKpiLinks(r['KPI liés'] ?? ''),
      ...(productVersionId ? { productVersionId } : {}),
    }
  })
  activities.forEach((a, i) => {
    a.order = i + 1
  })
  // Résolution par (nom d'activité, nom d'acteur) — même clé de
  // désambiguïsation qu'ailleurs dans l'app (mergeDraft.ts) : deux
  // activités homonymes portées par des acteurs différents restent
  // distinctes.
  const activityIdByKey = new Map(
    activities.map((a) => [`${a.name.trim().toLowerCase()}::${a.actorId}`, a.id]),
  )
  function findActivity(name: string, actorName: string) {
    const actorId = actorIdByName.get(actorName.trim().toLowerCase())
    if (!actorId) return undefined
    return activityIdByKey.get(`${name.trim().toLowerCase()}::${actorId}`)
  }

  const userStoryRows = await readSheet(wb, 'User stories')
  for (const r of userStoryRows) {
    const activityId = findActivity(r['Activité'] ?? '', r['Acteur'] ?? '')
    const activity = activities.find((a) => a.id === activityId)
    if (!activity) continue
    const story: UserStory = {
      id: newId('us'),
      title: r['Titre'] ?? '',
      priority: coerce(r['Priorité'] ?? '', ['must', 'should', 'could', 'wont'], 'should'),
      release: r['Release'] ?? '',
      status: coerce(r['Statut'] ?? '', ['todo', 'in_progress', 'done'], 'todo'),
    }
    activity.userStories.push(story)
  }

  const painPointRows = await readSheet(wb, 'Points de friction')
  for (const r of painPointRows) {
    const activityId = findActivity(r['Activité'] ?? '', r['Acteur'] ?? '')
    const activity = activities.find((a) => a.id === activityId)
    const text = (r['Texte'] ?? '').trim()
    if (!activity || !text) continue
    // Résolu (ADR-066) : le code de SSS est résolu vers son id via
    // specIdByCode, déjà construit plus haut (les spécifications sont
    // lues avant les points de friction) — absent si non renseigné ou si
    // le code ne correspond à aucune spécification du classeur.
    const resolvedCode = (r['Résolu (SSS)'] ?? '').trim()
    const painPoint: PainPoint = {
      id: newId('pp'),
      text,
      resolvedBySpecId: resolvedCode ? specIdByCode.get(resolvedCode.toLowerCase()) : undefined,
    }
    activity.painPoints.push(painPoint)
  }

  const interactionRows = await readSheet(wb, 'Interactions')
  const interactions: Interaction[] = []
  for (const r of interactionRows) {
    const from = splitActivityLabel(r['Depuis'] ?? '')
    const to = splitActivityLabel(r['Vers'] ?? '')
    if (!from || !to) continue
    const fromActivityId = findActivity(from.name, from.actorName)
    const toActivityId = findActivity(to.name, to.actorName)
    if (!fromActivityId || !toActivityId) continue
    interactions.push({
      id: newId('int'),
      fromActivityId,
      toActivityId,
      information: r['Information échangée'] ?? '',
      description: r['Description'] || undefined,
      condition: r['Condition (embranchement)'] || undefined,
      physicalEvidence: r['Preuve(s) physique(s)'] || undefined,
    })
  }

  // User Stories Gherkin : récit et scénarios relus depuis la cellule
  // "Gherkin" (format écrit par formatUserStoryGherkin), titre depuis la
  // colonne "Titre" (le titre de "Fonctionnalité:" porte aussi le code).
  // Une User Story dont la spécification est introuvable est ignorée,
  // comme un test : Product.Validate refuserait sinon tout le produit.
  const gherkinStoryRows = await readSheet(wb, 'User Stories Gherkin')
  const userStories: GherkinUserStory[] = []
  for (const r of gherkinStoryRows) {
    const specificationId = specIdByCode.get((r['Spécification'] ?? '').trim().toLowerCase())
    if (!specificationId) continue
    const parsed = parseUserStoryGherkin(r['Gherkin'] ?? '')
    userStories.push({
      id: newId('us'),
      code: r['Code'] ?? '',
      specificationId,
      title: r['Titre'] ?? '',
      asA: parsed.asA,
      iWant: parsed.iWant,
      soThat: parsed.soThat,
      scenarios: parsed.scenarios,
      acceptanceCriteria: splitLines(r["Critères d'acceptation"] ?? ''),
      status: coerce(r['Statut'] ?? '', ['draft', 'approved', 'deprecated'], 'draft'),
    })
  }
  const storyIdByCode = new Map(userStories.map((us) => [us.code.trim().toLowerCase(), us.id]))

  const testRows = await readSheet(wb, 'Tests V&V')
  const testScenarios: TestScenario[] = testRows.map((r) => {
    const userStoryId = storyIdByCode.get((r['User Story'] ?? '').trim().toLowerCase())
    return {
      id: newId('test'),
      code: r['Code'] ?? '',
      title: r['Titre'] ?? '',
      specificationId: specIdByCode.get((r['Spécification'] ?? '').trim().toLowerCase()) ?? '',
      ...(userStoryId ? { userStoryId } : {}),
      preconditions: r['Préconditions'] || undefined,
      steps: parseSteps(r['Étapes'] ?? ''),
      acceptanceCriteria: splitLines(r["Critères d'acceptation"] ?? ''),
      status: coerce(r['Statut'] ?? '', ['draft', 'approved', 'deprecated'], 'draft'),
    }
  })

  return {
    project: { ...base, actors, phases, activities, interactions },
    specifications,
    testScenarios,
    userStories,
    versions,
  }
}
