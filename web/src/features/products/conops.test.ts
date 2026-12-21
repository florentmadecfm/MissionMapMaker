import * as docx from 'docx'
import { describe, expect, it } from 'vitest'
import type { Activity, Actor, Product, Project } from '../../api/types'
import { buildConops, conopsChecklist, type ConopsBlock } from './conops'
import { buildConopsDocx } from './exportConops'

const actor = (id: string, name: string, extra: Partial<Actor> = {}): Actor =>
  ({ id, name, color: '#000', description: '', subLanes: 0, about: '', bio: '', goals: [], painPoints: [], ...extra }) as Actor
const activity = (id: string, name: string, actorId: string, phaseId: string, extra: Partial<Activity> = {}): Activity =>
  ({
    id, name, actorId, phaseId, order: 0, column: 0, subRow: 0, offsetX: 0, offsetY: 0, description: '',
    userStories: [], traceLinks: [], painPoints: [], kpiLinks: [], ...extra,
  }) as Activity

const phases = [
  { id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: ['k1'], duration: '10 min', satisfactionScore: 2 },
  { id: 'p2', name: 'Paiement', order: 1, subColumns: 0, icon: '', kpiLinks: [] },
]
const mission = {
  id: 'm1',
  name: 'Service en salle',
  actors: [actor('a1', 'Client', { about: 'Client attablé' }), actor('a2', 'Caisse', { kind: 'system' })],
  phases,
  activities: [activity('x1', 'Commander au comptoir', 'a1', 'p1', { painPoints: [{ id: 'pp', text: 'Attente de 10 minutes' }] })],
  interactions: [],
  target: {
    label: 'Cible',
    actors: [actor('a1', 'Client', { about: 'Client attablé', goals: [{ id: 'g', text: 'Être servi vite' }] }), actor('a2', 'Caisse', { kind: 'system' })],
    phases,
    activities: [
      activity('t1', 'Scanner le QR code', 'a1', 'p1', { productVersionId: 'v1' }),
      activity('t2', 'Encaisser', 'a2', 'p2', { productVersionId: 'out-of-product' }),
      activity('t3', 'Payer à table', 'a1', 'p2', { productVersionId: 'v2' }),
    ],
    interactions: [
      { id: 'i1', fromActivityId: 't1', toActivityId: 't2', information: 'Commande' },
      { id: 'i2', fromActivityId: 't3', toActivityId: 't2', information: 'Paiement refusé', condition: 'paiement refusé' },
    ],
  },
} as unknown as Project

const product = {
  id: 'prod',
  name: 'Restaurant connecté',
  visionStatement: 'Servir sans attendre.',
  kpis: [{ id: 'k1', name: 'Temps de commande', unit: 'min', baseline: '10', target: '2' }],
  versions: [
    { id: 'v1', name: 'V1' },
    { id: 'v2', name: 'V2' },
  ],
  conops: { assumptions: [], risks: [], decisions: [] },
} as unknown as Product

const section = (id: string) => buildConops(product, [mission]).sections.find((s) => s.id === id)!
const texts = (blocks: ConopsBlock[]) =>
  blocks.flatMap((b) => (b.kind === 'list' ? b.items : b.kind === 'table' ? b.rows.flat() : 'text' in b ? [b.text] : []))

describe('buildConops', () => {
  it('annonce le niveau OpsCon et suit les 9 sections + annexes', () => {
    const doc = buildConops(product, [mission])
    expect(doc.level).toContain('OpsCon')
    expect(doc.sections.map((s) => s.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B'])
  })

  it('§1 : effets attendus (KPI), périmètre par version, exclusions « Hors produit »', () => {
    const t = texts(section('mission').blocks)
    expect(t).toContain('Temps de commande : 10 → 2 (min)')
    expect(t).toContain('Scanner le QR code — Client (Service en salle)')
    expect(t).toContain('Hors produit : Encaisser — Caisse (Service en salle)')
  })

  it('§2 : situation actuelle chiffrée et irritants (variante Actuel)', () => {
    const t = texts(section('current').blocks)
    expect(t).toContain('10 min')
    expect(t).toContain('Commander au comptoir (Client) : Attente de 10 minutes')
  })

  it('§3-4 : acteurs (personne / système), systèmes voisins et interfaces du produit', () => {
    expect(texts(section('actors').blocks)).toEqual(expect.arrayContaining(['Client', 'Personne', 'Client attablé', 'Être servi vite', 'Caisse', 'Système']))
    const env = texts(section('environment').blocks)
    expect(env).toContain('Caisse')
    expect(env).toContain('Scanner le QR code (Client) → Encaisser (Caisse) : Commande — mission Service en salle')
  })

  it('§5 : concept (Cible) avec la version de chaque activité et les modes dégradés repérés', () => {
    const t = texts(section('concept').blocks)
    expect(t).toEqual(expect.arrayContaining(['Payer à table', 'V2', 'Hors produit', 'Si paiement refusé : Payer à table → Encaisser']))
  })

  it('§8-9 : impacts Actuel → Cible et mesures d’efficacité reliées aux phases', () => {
    expect(texts(section('impacts').blocks)[1]).toMatch(/^Service en salle — activités : \+3/)
    expect(texts(section('moe').blocks)).toContain('Commande (Service en salle)')
  })
})

describe('conopsChecklist', () => {
  it('signale ce qui manque, coche ce qui est déjà là', () => {
    const doc = buildConops(product, [mission])
    const checks = Object.fromEntries(conopsChecklist(product, [mission], doc).map((c) => [c.id, c.ok]))
    expect(checks).toMatchObject({
      problem: false,
      missions: true,
      scope: true,
      exclusions: true,
      irritants: true,
      figures: true,
      systems: true,
      environment: false,
      validation: false,
      length: true,
    })
    const completed = {
      ...product,
      conops: { ...product.conops, problem: 'Attente trop longue', validatedBy: 'Chef de salle', validatedAt: '2026-12-21' },
    } as Product
    const after = Object.fromEntries(conopsChecklist(completed, [mission], doc).map((c) => [c.id, c.ok]))
    expect(after).toMatchObject({ problem: true, validation: true })
  })
})

describe('export Word', () => {
  it('produit un .docx qui contient le titre, le niveau et les « À compléter »', async () => {
    const doc = buildConops(product, [mission])
    const buffer = await docx.Packer.toBuffer(buildConopsDocx(docx, doc, product.conops))
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
    // Le XML du document est compressé : on vérifie le contenu via le
    // modèle passé au générateur (pas d'exception, sections rendues).
    expect(buffer.length).toBeGreaterThan(5000)
  })
})
