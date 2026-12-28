import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import * as docx from 'docx'
import type { Product, Project } from '../../api/types'
import { normalizeProduct } from '../../api/client'
import { emergencyMission, emergencyProduct } from '../help/emergencyExample'
import { buildConops } from './conopsDocument'
import { conopsChecklist } from './conopsChecklist'
import { AI_PENDING_MARK, aiHoles, aiPendingInDocument, countAiHoles } from './conopsText'
import { queueGroups, reviewQueue } from './aiQueue'
import { buildConopsDocx } from './exportConops'

// Lot H2 de l'audit « mission CONOPS » : une relecture honnête — les trous
// laissés par l'IA bloquent « prêt à valider », la file se relit groupe par
// groupe, et le Word signale le texte de l'IA que personne n'a relu.
const base = { id: 'p', name: 'x', versions: [], specifications: [], userStories: [], testScenarios: [], kpis: [], differentiators: [], pillars: [], conops: { scenarios: [], hypotheses: [], snapshots: [] } } as unknown as Product
const mission = { id: 'm1', name: 'Traiter un appel', productId: 'p', ...emergencyMission() } as unknown as Project
const example = normalizeProduct(emergencyProduct(base, 'm1'))

// Lecture d'une archive .docx (zip) sans dépendance : le répertoire
// central donne chaque fichier, son décalage et sa taille compressée.
function unzipText(buffer: Buffer, name: string): string {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  let at = buffer.readUInt32LE(end + 16)
  for (let i = 0; i < buffer.readUInt16LE(end + 10); i++) {
    const method = buffer.readUInt16LE(at + 10)
    const size = buffer.readUInt32LE(at + 20)
    const nameLength = buffer.readUInt16LE(at + 28)
    const skip = nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
    const local = buffer.readUInt32LE(at + 42)
    if (buffer.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
      const data = buffer.subarray(start, start + size)
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8')
    }
    at += 46 + skip
  }
  throw new Error(`${name} absent de l’archive`)
}

describe('trous laissés par l’IA', () => {
  it('repère « [à chiffrer] », « [à préciser] », « (à vérifier) », pas le texte ordinaire ni « [À compléter] » (champ vide)', () => {
    expect(countAiHoles('Délai [à chiffrer] min, acteur [ À PRÉCISER ], arrêté 2025 (à vérifier), formation : [À compléter].')).toBe(3)
    expect(countAiHoles('Le périmètre reste à préciser avec l’exploitant (voir §2).')).toBe(0)
  })

  it('bloquent « prêt à valider » : contrôle essentiel, sections citées', () => {
    const holed = { ...example, conops: { ...example.conops, problem: 'Le décroché prend [à chiffrer] secondes.', references: ['Arrêté du 1er mars 2025 (à vérifier)'] } }
    const doc = buildConops(holed, [mission], { document: true })
    const found = aiHoles(doc, holed.conops)
    expect(found.map((h) => h.count)).toEqual([1, 1])
    const check = conopsChecklist(holed, [mission], doc).find((c) => c.id === 'aiHoles')!
    expect(check.ok).toBe(false)
    expect(check.hint).toBe(`À remplacer par la vraie valeur, ou à retirer : ${found.map((h) => `§${h.number} (1)`).join(', ')}.`)
    expect(conopsChecklist(example, [mission], buildConops(example, [mission], { document: true })).find((c) => c.id === 'aiHoles')!.ok).toBe(true)
  })
})

describe('propositions de l’IA à relire', () => {
  const scenario = example.conops.scenarios[0]
  const hypothesis = example.conops.hypotheses[0]
  const pending = {
    ...example,
    conops: {
      ...example.conops,
      aiPending: ['field:problem', 'field:training', `scenario:${scenario.id}`, 'scenario:disparu', `hypothesis:${hypothesis.id}`, 'target:m1', 'target:disparue'],
    },
  }

  it('dans le document : seules les propositions présentes comptent', () => {
    const doc = buildConops(pending, [mission], { document: true })
    // « training » est vide : rien à relire ; les clés obsolètes ne comptent pas.
    expect(aiPendingInDocument(doc, { ...pending.conops, training: '' })).toEqual({ fields: 1, scenarios: 1, hypotheses: 1, targets: 1, total: 4 })
  })

  it('la file se relit par groupes, dans l’ordre du document', () => {
    const groups = queueGroups(reviewQueue(pending, [mission]))
    const labels = groups.map((g) => g.label)
    expect(labels[0]).toMatch(/^§1 /)
    // « Formation » (§7, remplie dans l'exemple) vient après les scénarios.
    expect(labels.slice(1)).toEqual(['Hypothèses', 'Cibles des missions', 'Scénarios opérationnels', '§7 Soutien'])
    expect(groups.find((g) => g.label === 'Cibles des missions')!.items[0].preview).toMatch(/^\d+ activités, \d+ échanges : /)
  })

  it('le Word les annonce en tête et les signale là où elles apparaissent', async () => {
    const conops = { ...pending.conops, training: '' }
    const doc = buildConops({ ...pending, conops }, [mission], { document: true })
    const xml = unzipText(await docx.Packer.toBuffer(buildConopsDocx(docx, doc, conops)), 'word/document.xml')
    expect(xml).toContain('À relire : 4 propositions de l’IA n’ont pas encore été relues (1 champ, 1 hypothèse, 1 Cible de mission, 1 scénario).')
    // Problème à résoudre, Cible de la mission, scénario (l'hypothèse est dans un tableau : annoncée en tête).
    expect(xml.split(AI_PENDING_MARK).length - 1).toBe(3 + 1)
    const reviewed = unzipText(await docx.Packer.toBuffer(buildConopsDocx(docx, buildConops(example, [mission], { document: true }), example.conops)), 'word/document.xml')
    expect(reviewed).not.toContain(AI_PENDING_MARK)
    expect(reviewed).not.toContain('À relire :')
  })
})
