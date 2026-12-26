import { describe, expect, it } from 'vitest'
import type { Product, ProductConops, Project } from '../../api/types'
import { emergencyMission, emergencyProduct, EXAMPLE_MISSION_NAME } from '../help/emergencyExample'
import { buildConops, type ConopsBlock, type ConopsDocument } from './conops'

// Lot F de l'audit (« le livrable se lit comme un export de base de
// données », et aucun test ne lisait le texte produit) : le CONOPS de
// l'exemple 112, en mode document (celui du Word), est comparé à un texte
// de référence RELU (__snapshots__/conops-112.txt). Toute modification du
// texte produit apparaît en différence, à relire avant de l'accepter
// (vitest -u).

const base = {
  id: 'p112',
  name: 'x',
  createdAt: '',
  updatedAt: '',
  differentiators: [],
  pillars: [],
  kpis: [],
  specifications: [],
  testScenarios: [],
  userStories: [],
  pendingImpactReviewMissionIds: [],
  pendingScopeReviewMissionIds: [],
  versions: [],
  conops: { assumptions: [], hypotheses: [], challenges: [], risks: [], decisions: [], scenarios: [], snapshots: [] },
} as unknown as Product
const mission = { id: 'm112', name: EXAMPLE_MISSION_NAME, createdAt: '', updatedAt: '', productId: 'p112', ...emergencyMission() } as Project
const product = emergencyProduct(base, mission.id)
const doc = buildConops(product, [mission], { document: true })

// Texte lisible d'un bloc, tel qu'il sort dans le Word (champs saisis
// compris) — les cartes et l'éditeur de relecture sont résumés.
function blockLines(b: ConopsBlock, c: ProductConops): string[] {
  switch (b.kind) {
    case 'heading':
      return [`## ${b.text}`]
    case 'lead':
    case 'paragraph':
    case 'alert':
      return [b.text]
    case 'missing':
      return [`[À compléter] ${b.text}`]
    case 'list':
      return b.items.map((x) => `- ${x}`)
    case 'table':
      return [b.headers.join(' | '), ...b.rows.map((r) => r.join(' | ').replace(/\n/g, ' / '))]
    case 'mapOrTable':
      return [`[Carte] ${b.caption}`, b.headers.join(' | '), ...b.rows.map((r) => r.join(' | '))]
    case 'field':
      return [`${b.label} : ${c[b.field]?.trim() || '[À compléter]'}`]
    case 'listField':
      return [`${b.label} :`, ...((c[b.field] ?? []).length > 0 ? (c[b.field] ?? []).map((x) => `- ${x}`) : ['[À compléter]'])]
    case 'scenarios':
      return b.items.flatMap((v) => [
        `### ${v.code} — ${v.title}`,
        ...v.steps.map((st, i) => `${i + 1}. ${st.actor} : ${st.action}`),
        `Résultat : ${v.outcome}`,
      ])
    default:
      return [`[${b.kind}]`]
  }
}

function plain(d: ConopsDocument, c: ProductConops): string {
  return d.sections.flatMap((s) => [`# ${s.number}. ${s.title}`, ...s.blocks.flatMap((b) => blockLines(b, c)), '']).join('\n')
}

describe('le CONOPS de l’exemple 112, tel que l’exploitant le lit', () => {
  it('correspond au texte de référence relu', async () => {
    await expect(plain(doc, product.conops)).toMatchFileSnapshot('./__snapshots__/conops-112.txt')
  })

  it('présente l’appelant et les moyens de secours, acteurs de l’opération', () => {
    const actors = doc.sections.find((s) => s.id === 'actors')!
    const others = actors.blocks.filter((b) => b.kind === 'table')[1]
    expect(others && others.kind === 'table' && others.rows.map((r) => r[0])).toEqual(['Appelant', 'Moyens de secours'])
  })

  it('ne répète pas une activité dans le paragraphe d’un acteur', () => {
    const paragraphs = doc.sections.find((s) => s.id === 'actors')!.blocks.filter((b) => b.kind === 'paragraph')
    for (const p of paragraphs) {
      if (p.kind !== 'paragraph') continue
      const quoted = p.text.match(/« [^»]+ »/g) ?? []
      expect(new Set(quoted).size).toBe(quoted.length)
    }
  })

  it('ne répète pas « Exigences : aucune ; tests : aucun » sous les scénarios', () => {
    expect(plain(doc, product.conops)).not.toContain('Exigences : aucune')
  })
})
