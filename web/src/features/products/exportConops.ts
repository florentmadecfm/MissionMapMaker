import type { Paragraph as DocxParagraph, Table as DocxTable } from 'docx'
import type { Product, ProductConops, Project } from '../../api/types'
import { DECISION_LABEL, scenarioKindLabel, snapshotLabel, type ConopsBlock, type ConopsDocument } from './conops'
import { versionState } from './productVersions'
import { charterColor, charterHeaderText, DEFAULT_FONT, DEFAULT_TITLE_COLOR, loadCharter, type ExportCharter } from './exportCharter'
import { DECISION_LABEL_REVIEW, reviewOf, ROLE_LABEL, STATUS_LABEL } from './conopsReview'
import { AI_PENDING_MARK, aiPendingInDocument, condensedBlocks } from './conopsText'
import { nb } from './conopsShared'
import { RISK_HEADERS, riskRows } from './conopsRisks'

type Docx = typeof import('docx')

// Carte d'une mission prête à insérer : image PNG (data URI) et sa taille
// en pixels, indexée par mapKey(missionId, variant).

// Sans point final, pour composer une phrase.
const bareText = (t: string) => t.trim().replace(/[.;]+$/, '')
export interface MissionMapImage {
  data: string
  width: number
  height: number
}
export const mapKey = (missionId: string, variant: 'current' | 'target') => `${missionId}:${variant}`
// Parcours d'un scénario opérationnel sur la carte Cible de sa mission.
const scenarioMapKey = (scenarioId: string) => `scenario:${scenarioId}`

// Largeur utile d'une page A4 portrait (marges de 2,54 cm) en pixels à 96 ppp.
const PAGE_WIDTH_PX = 600
const MAX_IMAGE_HEIGHT_PX = 760

// Export Word (.docx) du CONOPS : même modèle que l'onglet (conops.ts),
// les champs saisis rendus en texte, ce qui manque signalé « À compléter »
// plutôt qu'omis — un exploitant ou un ingénieur qui relit voit les
// trous. Le format Word se relit, s'annote et se fait valider, ce qu'un
// export de l'outil n'aurait pas permis tel quel.

function lines(docx: Docx, text: string, opts: { italics?: boolean; color?: string } = {}): DocxParagraph[] {
  return text.split('\n').map((line) => new docx.Paragraph({ children: [new docx.TextRun({ text: line, ...opts })] }))
}

function table(docx: Docx, headers: string[], rows: string[][]): DocxTable {
  const cell = (text: string, header = false) =>
    new docx.TableCell({
      children: text.split('\n').map((line) => new docx.Paragraph({ children: [new docx.TextRun({ text: line, bold: header })] })),
      ...(header ? { shading: { fill: 'EEF2F7', type: docx.ShadingType.CLEAR, color: 'auto' } } : {}),
    })
  return new docx.Table({
    width: { size: 100, type: docx.WidthType.PERCENTAGE },
    rows: [
      new docx.TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h) => cell(h, true)) }),
      // Lot K3 : une ligne ne se coupe plus entre deux pages (« aux heures |
      // de pointe » dans le Word du 112).
      ...rows.map((r) => new docx.TableRow({ cantSplit: true, children: r.map((c) => cell(c)) })),
    ],
  })
}

const missing = (docx: Docx, text: string) => lines(docx, `À compléter — ${text}`, { italics: true, color: 'B45309' })

// Image pleine largeur de page, hauteur bornée (une carte très haute
// reste lisible sur une seule page), légende centrée en dessous.
function imageWithCaption(docx: Docx, image: MissionMapImage, caption: string): DocxParagraph[] {
  const scale = Math.min(PAGE_WIDTH_PX / image.width, MAX_IMAGE_HEIGHT_PX / image.height, 1)
  return [
    new docx.Paragraph({
      alignment: docx.AlignmentType.CENTER,
      spacing: { before: 120, after: 60 },
      keepNext: true,
      children: [
        new docx.ImageRun({
          type: 'png',
          data: image.data,
          transformation: { width: Math.round(image.width * scale), height: Math.round(image.height * scale) },
          altText: { name: caption, title: caption, description: caption },
        }),
      ],
    }),
    new docx.Paragraph({
      alignment: docx.AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new docx.TextRun({ text: caption, italics: true, color: '64748B', size: 18 })],
    }),
  ]
}

function aiPendingNotice(docx: Docx, doc: ConopsDocument, conops: ProductConops) {
  const p = aiPendingInDocument(doc, conops)
  if (p.total === 0) return []
  const parts = [
    p.fields > 0 ? nb(p.fields, 'champ') : '',
    p.hypotheses > 0 ? nb(p.hypotheses, 'hypothèse') : '',
    p.targets > 0 ? nb(p.targets, 'Cible de mission', 'Cibles de missions') : '',
    p.scenarios > 0 ? nb(p.scenarios, 'scénario') : '',
  ].filter(Boolean)
  return [
    new docx.Paragraph({
      spacing: { before: 120, after: 120 },
      children: [
        new docx.TextRun({
          text: `À relire : ${nb(p.total, 'proposition de l’IA n’a', 'propositions de l’IA n’ont')} pas encore été relue${p.total > 1 ? 's' : ''} (${parts.join(', ')}). Elles sont signalées dans le texte par « ${AI_PENDING_MARK} ».`,
          bold: true,
          color: '6D28D9',
        }),
      ],
    }),
  ]
}

// Lot H2 : le texte proposé par l'IA et pas encore relu est signalé dans
// le Word, là où il apparaît — l'exploitant sait ce que personne n'a relu.
function aiMark(docx: Docx, conops: ProductConops, key: string) {
  return (conops.aiPending ?? []).includes(key) ? [new docx.TextRun({ text: `  ${AI_PENDING_MARK}`, italics: true, color: '6D28D9', highlight: 'yellow' })] : []
}

function block(docx: Docx, b: ConopsBlock, conops: ProductConops, images: Map<string, MissionMapImage>, mapsNote: string): (DocxParagraph | DocxTable)[] {
  switch (b.kind) {
    case 'heading':
      return [new docx.Paragraph({ text: b.text, heading: b.level === 3 ? docx.HeadingLevel.HEADING_3 : docx.HeadingLevel.HEADING_2 })]
    case 'lead':
      return [new docx.Paragraph({ children: [new docx.TextRun({ text: b.text, bold: true })], spacing: { before: 160, after: 60 }, keepNext: true })]
    case 'paragraph':
      return lines(docx, b.text)
    case 'list':
      // Pas de puces dans le document : chaque élément est un paragraphe.
      return b.items.map((item) => new docx.Paragraph({ text: item, spacing: { after: 80 } }))
    case 'table':
      return [table(docx, b.headers, b.rows), new docx.Paragraph({ text: '', spacing: { after: 120 } })]
    case 'mapOrTable': {
      // Dans le Word, la carte puis le tableau : le lecteur a les deux.
      const image = images.get(mapKey(b.missionId, b.variant))
      return [
        ...(b.variant === 'target' && (conops.aiPending ?? []).includes(`target:${b.missionId}`) ? [new docx.Paragraph({ children: aiMark(docx, conops, `target:${b.missionId}`) })] : []),
        ...(image ? imageWithCaption(docx, image, b.caption) : []),
        ...(b.rows.length > 0 ? [table(docx, b.headers, b.rows), new docx.Paragraph({ text: '', spacing: { after: 120 } })] : []),
      ]
    }
    case 'missionMap': {
      const image = images.get(mapKey(b.missionId, b.variant))
      if (!image) return [new docx.Paragraph({ children: [new docx.TextRun({ text: `${b.caption} : ${mapsNote}`, italics: true, color: '64748B' })] })]
      return imageWithCaption(docx, image, b.caption)
    }
    case 'missing':
      return missing(docx, b.text)
    case 'alert':
      return [new docx.Paragraph({ spacing: { before: 80, after: 120 }, children: [new docx.TextRun({ text: `⚠ ${b.text}`, bold: true, color: 'B5342B' })] })]
    case 'field': {
      const value = conops[b.field]?.trim()
      if (!value) return missing(docx, b.label)
      return [
        // Lot K3 : le libellé reste avec son texte (il finissait seul en bas de page).
        new docx.Paragraph({ keepNext: true, children: [new docx.TextRun({ text: `${b.label} : `, bold: true }), ...aiMark(docx, conops, `field:${b.field}`)] }),
        ...lines(docx, b.inputType === 'date' ? new Date(value).toLocaleDateString('fr-FR') : value),
      ]
    }
    case 'listField': {
      const items = (conops[b.field] ?? []).filter((x) => x.trim())
      if (items.length === 0) return missing(docx, b.label)
      // Numérotées (H1, H2… / R1, R2… / Réf. 1…) plutôt qu'à puces : on
      // peut s'y référer en revue. Glossaire : « Terme : définition », le
      // terme en gras.
      const title = new docx.Paragraph({ keepNext: true, children: [new docx.TextRun({ text: b.label, bold: true }), ...aiMark(docx, conops, `field:${b.field}`)], spacing: { before: 160 } })
      if (b.field === 'glossary')
        return [
          title,
          ...items.map((item) => {
            const at = item.indexOf(':')
            const term = at > 0 ? item.slice(0, at).trim() : item.trim()
            const definition = at > 0 ? item.slice(at + 1).trim() : ''
            return new docx.Paragraph({
              spacing: { after: 60 },
              children: [new docx.TextRun({ text: term, bold: true }), ...(definition ? [new docx.TextRun({ text: ` : ${definition}` })] : [])],
            })
          }),
        ]
      // « risks » : version figée d'avant le lot K5 (une ligne par risque).
      const prefix = b.field === 'assumptions' ? 'H' : (b.field as string) === 'risks' ? 'R' : 'Réf. '
      return [
        title,
        ...items.map(
          (item, i) =>
            new docx.Paragraph({
              spacing: { after: 60 },
              children: [new docx.TextRun({ text: `${prefix}${i + 1} — `, bold: true }), new docx.TextRun({ text: item.trim() })],
            }),
        ),
      ]
    }
    case 'risks': {
      // Lot K5 : le registre des risques, en tableau (risque, conséquence,
      // parade) ; une case « ? » dit ce qui reste à qualifier.
      const rows = riskRows(conops)
      if (rows.length === 0) return missing(docx, b.label)
      return [
        new docx.Paragraph({ keepNext: true, children: [new docx.TextRun({ text: b.label, bold: true }), ...aiMark(docx, conops, 'field:risks')], spacing: { before: 160 } }),
        table(docx, RISK_HEADERS, rows),
        new docx.Paragraph({ text: '', spacing: { after: 120 } }),
      ]
    }
    case 'decisions':
      return conops.decisions.length > 0
        ? [
            table(
              docx,
              ['Date', 'Sujet', 'Décision', 'Raison'],
              conops.decisions.map((d) => [d.date ? new Date(d.date).toLocaleDateString('fr-FR') : '—', d.subject || '—', d.decision || '—', d.reason || '—']),
            ),
          ]
        : missing(docx, 'aucune décision tracée')
    case 'review': {
      // Lot E1 : qui a relu, avec quel avis.
      const review = reviewOf(conops)
      const named = review.reviewers.filter((r) => r.name?.trim())
      if (named.length === 0) return missing(docx, 'relecteurs à nommer (exploitant, maîtrise d’ouvrage, maîtrise d’œuvre)')
      return [
        new docx.Paragraph({ children: [new docx.TextRun({ text: `Circuit de relecture : ${STATUS_LABEL[review.status ?? 'draft']}`, bold: true })] }),
        table(
          docx,
          ['Rôle', 'Relecteur', 'Avis', 'Date', 'Commentaire'],
          named.map((r) => [ROLE_LABEL[r.role], r.name!.trim(), DECISION_LABEL_REVIEW[r.decision ?? 'pending'], r.at ?? '—', r.comment ?? '—']),
        ),
      ]
    }
    case 'snapshots':
      return (conops.snapshots ?? []).length > 0
        ? [
            new docx.Paragraph({ children: [new docx.TextRun({ text: 'Versions validées', bold: true })] }),
            ...conops.snapshots.map((s) => new docx.Paragraph({ text: snapshotLabel(s), spacing: { after: 60 } })),
          ]
        : []
    case 'scenarios':
      // Récit par scénario : en-tête, déclencheur, étapes numérotées avec
      // le partage de la décision, résultat, puis la traçabilité SSS/tests.
      return b.items.flatMap((v) => {
        const label = (text: string, value: string) =>
          value
            ? new docx.Paragraph({ children: [new docx.TextRun({ text: `${text} : `, bold: true }), new docx.TextRun({ text: value })] })
            : missing(docx, text.toLowerCase())[0]
        const path = images.get(scenarioMapKey(v.id))
        return [
          new docx.Paragraph({
            text: `${v.code} — ${v.title} (${scenarioKindLabel(v.kind)}${v.missionName ? `, mission ${v.missionName}` : ''})`,
            heading: docx.HeadingLevel.HEADING_2,
          }),
          ...((conops.aiPending ?? []).includes(`scenario:${v.id}`) ? [new docx.Paragraph({ children: aiMark(docx, conops, `scenario:${v.id}`) })] : []),
          // Champs ajoutés au lot 3 : absents des versions figées avant lui.
          ...(v.rationale ? [label('Pourquoi ce scénario', v.rationale)] : []),
          ...((v.hypotheses ?? []).length > 0 ? [label('Scénario de rechange de', v.hypotheses.join(', '))] : []),
          label('Déclencheur', v.trigger),
          // Parcours du scénario sur la carte Cible (étapes numérotées).
          ...(path ? imageWithCaption(docx, path, `Parcours de ${v.code} sur la carte Cible de la mission${v.missionName ? ` « ${v.missionName} »` : ''}`) : []),
          ...(v.steps.length > 0
            ? v.steps.map(
                (st, i) =>
                  new docx.Paragraph({
                    children: [
                      new docx.TextRun({ text: `${i + 1}. ${st.actor} : `, bold: true }),
                      new docx.TextRun({ text: st.action || '…' }),
                      ...(st.decision ? [new docx.TextRun({ text: ` — ${DECISION_LABEL[st.decision]}`, italics: true, color: '64748B' })] : []),
                    ],
                  }),
              )
            : missing(docx, 'aucune étape')),
          ...(v.decisionPoint !== undefined ? [label('Point de décision', v.decisionPoint)] : []),
          label('Résultat attendu', v.outcome),
          ...(v.successCriterion !== undefined ? [label('Critère de succès', v.successCriterion)] : []),
          ...((v.needs ?? []).length > 0 ? [label('Besoins révélés', `${v.needs.map(bareText).join(' ; ')}.`)] : []),
          // Lot F : les exigences et tests liés ne sont plus répétés ici
          // (« Exigences : aucune ; tests : aucun » sous chaque scénario) —
          // ils sont en annexe F, « Traçabilité des scénarios ».
        ]
      })
  }
}

// Mise en page : titres espacés (une ligne blanche avant chaque section,
// un retour avant chaque sous-chapitre), page de garde séparée, texte
// aéré — demande utilisateur sur la lisibilité du Word.
// Lot D : police et couleur des titres suivent la charte de l'organisation.
export function documentStyles(docx: Docx, charter: ExportCharter = {}) {
  const font = charter.font?.trim() || DEFAULT_FONT
  const color = charterColor(charter.color) ?? DEFAULT_TITLE_COLOR
  return {
    default: {
      // lineRule explicite : sans lui, LibreOffice lit l'interligne comme
      // « exact » et écrase les images insérées à la hauteur d'une ligne.
      document: { run: { font, size: 22 }, paragraph: { spacing: { after: 100, line: 276, lineRule: docx.LineRuleType.AUTO } } },
      title: { run: { font, size: 48, bold: true, color }, paragraph: { spacing: { after: 240 } } },
      heading1: {
        run: { font, size: 32, bold: true, color },
        paragraph: {
          spacing: { before: 600, after: 120 },
          keepNext: true,
          border: { bottom: { style: docx.BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
        },
      },
      heading2: { run: { font, size: 26, bold: true, color }, paragraph: { spacing: { before: 360, after: 100 }, keepNext: true } },
      heading3: { run: { font, size: 23, bold: true, color: '556A7E' }, paragraph: { spacing: { before: 280, after: 80 }, keepNext: true } },
    },
  }
}

// mapsNote : ce qui est écrit à la place d'une carte absente (version
// figée, capture impossible).
// Signet d'une section (lettres, chiffres, souligné ; commence par une lettre).
const anchorOf = (id: string) => `section_${id.replace(/[^A-Za-z0-9_]/g, '_')}`
const sectionTitle = (s: { number: string; title: string }) => `${/^[A-Z]$/.test(s.number) ? `Annexe ${s.number}` : s.number}. ${s.title}`

export function buildConopsDocx(
  docx: Docx,
  doc: ConopsDocument,
  conops: ProductConops,
  today = new Date(),
  images: Map<string, MissionMapImage> = new Map(),
  mapsNote = 'carte non disponible dans cet export',
  charter: ExportCharter = {},
) {
  // Page de garde à la charte : logo puis nom de l'organisation.
  const cover: DocxParagraph[] = []
  if (charter.logo) {
    const scale = Math.min(220 / charter.logo.width, 90 / charter.logo.height, 1)
    cover.push(
      new docx.Paragraph({
        spacing: { before: 1200 },
        children: [
          new docx.ImageRun({
            type: charter.logo.type,
            data: charter.logo.data,
            transformation: { width: Math.round(charter.logo.width * scale), height: Math.round(charter.logo.height * scale) },
            altText: { name: 'Logo', title: 'Logo', description: charter.organisation ?? 'Logo' },
          }),
        ],
      }),
    )
  }
  if (charter.organisation?.trim())
    cover.push(new docx.Paragraph({ spacing: { before: charter.logo ? 240 : 1200 }, children: [new docx.TextRun({ text: charter.organisation.trim(), bold: true, size: 28 })] }))
  const children: (DocxParagraph | DocxTable)[] = [
    ...cover,
    new docx.Paragraph({ text: doc.title, heading: docx.HeadingLevel.TITLE, spacing: { before: cover.length > 0 ? 1200 : 2400 } }),
    new docx.Paragraph({ children: [new docx.TextRun({ text: doc.level, italics: true })], spacing: { after: 360 } }),
    new docx.Paragraph({ text: `Missions couvertes : ${doc.missionNames.join(', ') || 'aucune'}` }),
    new docx.Paragraph({
      text:
        conops.validatedBy?.trim() && conops.validatedAt
          ? `Validé par ${conops.validatedBy.trim()} le ${new Date(conops.validatedAt).toLocaleDateString('fr-FR')}`
          : 'Statut : brouillon, non validé par l’exploitant',
    }),
    ...aiPendingNotice(docx, doc, conops),
    ...(charter.classification?.trim() ? [new docx.Paragraph({ children: [new docx.TextRun({ text: charter.classification.trim(), bold: true })] })] : []),
    new docx.Paragraph({ text: `Généré par Pulse.ConOps le ${today.toLocaleDateString('fr-FR')}` }),
    // Lot K3 (2e audit qualité : 17 pages sans sommaire) : sur sa page, un
    // titre par section, cliquable. Sans numéros de page : un champ de
    // renvoi ne s'affiche qu'après une mise à jour manuelle dans Word.
    new docx.Paragraph({ text: 'Sommaire', heading: docx.HeadingLevel.HEADING_1, pageBreakBefore: true }),
    ...doc.sections.map(
      (section) =>
        new docx.Paragraph({
          spacing: { after: 60 },
          children: [new docx.InternalHyperlink({ anchor: anchorOf(section.id), children: [new docx.TextRun({ text: sectionTitle(section), color: '1D4ED8' })] })],
        }),
    ),
  ]
  doc.sections.forEach((section, i) => {
    children.push(
      new docx.Paragraph({
        heading: docx.HeadingLevel.HEADING_1,
        // Sommaire seul sur sa page.
        pageBreakBefore: i === 0,
        children: [new docx.Bookmark({ id: anchorOf(section.id), children: [new docx.TextRun(`${section.number}. ${section.title}`)] })],
      }),
    )
    children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: section.purpose, italics: true, color: '64748B' })], spacing: { after: 200 } }))
    for (const b of condensedBlocks(section.blocks, conops)) children.push(...block(docx, b, conops, images, mapsNote))
  })
  // En-tête (organisation — mention de diffusion) et pied de page
  // (mention, numéro de page) sur chaque page.
  const headerText = charterHeaderText(charter)
  const small = { size: 16, color: '64748B' }
  return new docx.Document({
    creator: 'Pulse.ConOps',
    title: doc.title,
    description: doc.level,
    styles: documentStyles(docx, charter),
    sections: [
      {
        headers: headerText
          ? { default: new docx.Header({ children: [new docx.Paragraph({ alignment: docx.AlignmentType.RIGHT, children: [new docx.TextRun({ text: headerText, ...small })] })] }) }
          : undefined,
        footers: {
          default: new docx.Footer({
            children: [
              new docx.Paragraph({
                alignment: docx.AlignmentType.CENTER,
                children: [
                  ...(charter.classification?.trim() ? [new docx.TextRun({ text: `${charter.classification.trim()} — `, ...small })] : []),
                  new docx.TextRun({ children: ['Page ', docx.PageNumber.CURRENT, ' / ', docx.PageNumber.TOTAL_PAGES], ...small }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  })
}

// Carte du produit : la Cible sans ses activités « Hors produit » (ni les
// échanges qui y mènent, ni les acteurs qui n'y gardent aucune activité)
// — le document ne présente que le produit (demande utilisateur).
function productOnly(working: Project, product: Product): Project {
  const kept = working.activities.filter((a) => versionState(a, product.versions).kind !== 'out')
  const ids = new Set(kept.map((a) => a.id))
  const busyActors = new Set(working.activities.map((a) => a.actorId))
  const keptActors = new Set(kept.map((a) => a.actorId))
  return {
    ...working,
    activities: kept,
    interactions: working.interactions.filter((i) => ids.has(i.fromActivityId) && ids.has(i.toActivityId)),
    actors: working.actors.filter((a) => !busyActors.has(a.id) || keptActors.has(a.id)),
  }
}

// Cartes des missions : chaque variante citée par le document est rendue
// hors écran (même rendu que l'export PNG du diagramme, étiquettes de
// version comprises) à une résolution adaptée à une page Word.
async function renderMissionMaps(doc: ConopsDocument, product: Product, missions: Project[]): Promise<Map<string, MissionMapImage>> {
  const wanted = new Map<string, { missionId: string; variant: 'current' | 'target' }>()
  for (const section of doc.sections)
    for (const b of section.blocks)
      if (b.kind === 'missionMap' || b.kind === 'mapOrTable') wanted.set(mapKey(b.missionId, b.variant), { missionId: b.missionId, variant: b.variant })
  // Parcours de chaque scénario qui a au moins une étape sur la carte.
  const wantedScenarios: string[] = []
  for (const section of doc.sections)
    for (const b of section.blocks)
      if (b.kind === 'scenarios') for (const v of b.items) if (v.steps.some((st) => st.activityName)) wantedScenarios.push(v.id)
  const images = new Map<string, MissionMapImage>()
  if (wanted.size === 0 && wantedScenarios.length === 0) return images
  const [{ exportOffscreenProjectToPng }, { toWorkingProject }] = await Promise.all([
    import('../process-diagram/pngExport'),
    import('../project-shell/activeVariant'),
  ])
  const render = async (key: string, run: () => Promise<string>) => {
    try {
      const data = await run()
      const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
        img.onerror = () => reject(new Error('image illisible'))
        img.src = data
      })
      images.set(key, { data, ...size })
    } catch {
      // Une carte qui ne se rend pas n'empêche pas l'export : le document
      // le signale à sa place (mapsNote), ou s'en passe (parcours).
    }
  }
  for (const [key, { missionId, variant }] of wanted) {
    const mission = missions.find((m) => m.id === missionId)
    if (mission)
      await render(key, () =>
        exportOffscreenProjectToPng(
          variant === 'target' ? productOnly(toWorkingProject(mission, 'target'), product) : toWorkingProject(mission, variant),
          product,
          2400,
        ),
      )
  }
  for (const id of wantedScenarios) {
    const scenario = product.conops.scenarios.find((sc) => sc.id === id)
    const mission = missions.find((m) => m.id === scenario?.missionId && m.target)
    if (scenario && mission)
      await render(scenarioMapKey(id), () => exportOffscreenProjectToPng(productOnly(toWorkingProject(mission, 'target'), product), product, 2400, scenario))
  }
  return images
}

// source : produit et missions dont on rend les cartes ; absent pour une
// version figée, dont les missions ont pu changer depuis.
// suffix : « V1 - validation du 2026-12-21 » pour l'export d'une version
// figée — sans accent : la partie ajoutée par l'outil reste ASCII (un
// Chromium headless ignore un nom de téléchargement non ASCII).
export async function exportConopsToWord(
  doc: ConopsDocument,
  conops: ProductConops,
  suffix = '',
  source?: { product: Product; missions: Project[] },
  charter: ExportCharter = loadCharter(),
): Promise<void> {
  // docx importé à la demande (comme exceljs) : ne pèse pas sur le
  // chargement de l'application.
  const docx = await import('docx')
  const images = source ? await renderMissionMaps(doc, source.product, source.missions) : new Map<string, MissionMapImage>()
  const note = source ? 'carte non disponible (rendu impossible)' : 'carte non conservée dans une version figée — voir la mission'
  const blob = await docx.Packer.toBlob(buildConopsDocx(docx, doc, conops, new Date(), images, note, charter))
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = `CONOPS - ${doc.productName}${suffix ? ` - ${suffix}` : ''}.docx`.replace(/[/\\?%*:|"<>]/g, '_')
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
