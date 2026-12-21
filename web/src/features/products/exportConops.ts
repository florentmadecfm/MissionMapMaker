import type { Paragraph as DocxParagraph, Table as DocxTable } from 'docx'
import type { ProductConops } from '../../api/types'
import { DECISION_LABEL, SCENARIO_KIND_LABEL, snapshotLabel, type ConopsBlock, type ConopsDocument } from './conops'

type Docx = typeof import('docx')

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
      new docx.TableRow({ tableHeader: true, children: headers.map((h) => cell(h, true)) }),
      ...rows.map((r) => new docx.TableRow({ children: r.map((c) => cell(c)) })),
    ],
  })
}

const missing = (docx: Docx, text: string) => lines(docx, `À compléter — ${text}`, { italics: true, color: 'B45309' })

function block(docx: Docx, b: ConopsBlock, conops: ProductConops): (DocxParagraph | DocxTable)[] {
  switch (b.kind) {
    case 'heading':
      return [new docx.Paragraph({ text: b.text, heading: docx.HeadingLevel.HEADING_2 })]
    case 'paragraph':
      return lines(docx, b.text)
    case 'list':
      return b.items.map((item) => new docx.Paragraph({ text: item, bullet: { level: 0 } }))
    case 'table':
      return [table(docx, b.headers, b.rows), new docx.Paragraph({ text: '' })]
    case 'missing':
      return missing(docx, b.text)
    case 'field': {
      const value = conops[b.field]?.trim()
      if (!value) return missing(docx, b.label)
      return [
        new docx.Paragraph({ children: [new docx.TextRun({ text: `${b.label} : `, bold: true })] }),
        ...lines(docx, b.inputType === 'date' ? new Date(value).toLocaleDateString('fr-FR') : value),
      ]
    }
    case 'listField': {
      const items = conops[b.field]
      if (items.length === 0) return missing(docx, b.label)
      return [
        new docx.Paragraph({ children: [new docx.TextRun({ text: b.label, bold: true })] }),
        ...items.map((item) => new docx.Paragraph({ text: item, bullet: { level: 0 } })),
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
    case 'snapshots':
      return (conops.snapshots ?? []).length > 0
        ? [
            new docx.Paragraph({ children: [new docx.TextRun({ text: 'Versions validées', bold: true })] }),
            ...conops.snapshots.map((s) => new docx.Paragraph({ text: snapshotLabel(s), bullet: { level: 0 } })),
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
        return [
          new docx.Paragraph({
            text: `${v.code} — ${v.title} (${SCENARIO_KIND_LABEL[v.kind]}${v.missionName ? `, mission ${v.missionName}` : ''})`,
            heading: docx.HeadingLevel.HEADING_2,
          }),
          label('Déclencheur', v.trigger),
          ...(v.steps.length > 0
            ? v.steps.map(
                (st, i) =>
                  new docx.Paragraph({
                    children: [
                      new docx.TextRun({ text: `${i + 1}. ${st.actor} : `, bold: true }),
                      new docx.TextRun({ text: st.action || '…' }),
                      new docx.TextRun({ text: ` — ${DECISION_LABEL[st.decision]}`, italics: true, color: '64748B' }),
                    ],
                  }),
              )
            : missing(docx, 'aucune étape')),
          label('Résultat attendu', v.outcome),
          new docx.Paragraph({
            children: [
              new docx.TextRun({
                text: `Exigences : ${v.specs.join(', ') || 'aucune'} ; tests : ${v.tests.join(', ') || 'aucun'}`,
                color: '64748B',
              }),
            ],
          }),
        ]
      })
  }
}

export function buildConopsDocx(docx: Docx, doc: ConopsDocument, conops: ProductConops, today = new Date()) {
  const children: (DocxParagraph | DocxTable)[] = [
    new docx.Paragraph({ text: doc.title, heading: docx.HeadingLevel.TITLE }),
    new docx.Paragraph({ children: [new docx.TextRun({ text: doc.level, italics: true })] }),
    new docx.Paragraph({ text: `Missions couvertes : ${doc.missionNames.join(', ') || 'aucune'}` }),
    new docx.Paragraph({
      text:
        conops.validatedBy?.trim() && conops.validatedAt
          ? `Validé par ${conops.validatedBy.trim()} le ${new Date(conops.validatedAt).toLocaleDateString('fr-FR')}`
          : 'Statut : brouillon, non validé par l’exploitant',
    }),
    new docx.Paragraph({ text: `Généré par Pulse.MissionMap le ${today.toLocaleDateString('fr-FR')}` }),
  ]
  for (const section of doc.sections) {
    children.push(new docx.Paragraph({ text: `${section.number}. ${section.title}`, heading: docx.HeadingLevel.HEADING_1 }))
    children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: section.purpose, italics: true, color: '64748B' })] }))
    for (const b of section.blocks) children.push(...block(docx, b, conops))
  }
  return new docx.Document({
    creator: 'Pulse.MissionMap',
    title: doc.title,
    description: doc.level,
    sections: [{ children }],
  })
}

// suffix : « V1 - validation du 2026-12-21 » pour l'export d'une version
// figée — sans accent : la partie ajoutée par l'outil reste ASCII (un
// Chromium headless ignore un nom de téléchargement non ASCII).
export async function exportConopsToWord(doc: ConopsDocument, conops: ProductConops, suffix = ''): Promise<void> {
  // docx importé à la demande (comme exceljs) : ne pèse pas sur le
  // chargement de l'application.
  const docx = await import('docx')
  const blob = await docx.Packer.toBlob(buildConopsDocx(docx, doc, conops))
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
