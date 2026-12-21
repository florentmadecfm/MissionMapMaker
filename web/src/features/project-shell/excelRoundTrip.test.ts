import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import type { Activity, Product, Project } from '../../api/types'
import { OUT_OF_PRODUCT, versionColor, versionTint } from '../products/productVersions'
import { buildProjectWorkbook } from './exportExcel'
import { importProjectFromExcel } from './importExcel'

// Colonne « Version » de la feuille Activités (vue CONOPS) : exportée par
// NOM, relue par nom à l'import — retrouve la version du produit, ou la
// crée si le produit ne l'a pas (aucune information du classeur perdue).

const activity = (id: string, name: string, productVersionId?: string): Activity => ({
  id,
  name,
  actorId: 'a1',
  phaseId: 'p1',
  order: 0,
  column: 0,
  subRow: 0,
  offsetX: 0,
  offsetY: 0,
  description: '',
  userStories: [],
  traceLinks: [],
  painPoints: [],
  kpiLinks: [],
  ...(productVersionId ? { productVersionId } : {}),
})

const project = {
  id: 'm1',
  name: 'Salle',
  createdAt: '',
  updatedAt: '',
  actors: [{ id: 'a1', name: 'Client', color: '#4f46e5', description: '', subLanes: 0, about: '', bio: '', goals: [], painPoints: [] }],
  phases: [{ id: 'p1', name: 'Commande', order: 0, subColumns: 0, icon: '', kpiLinks: [] }],
  activities: [activity('x1', 'Scanner', 'ver_v1'), activity('x2', 'Accueillir', OUT_OF_PRODUCT), activity('x3', 'Noter')],
  interactions: [],
} as unknown as Project

const product = (versions: Product['versions']) =>
  ({ id: 'prod', name: 'Resto', differentiators: [], pillars: [], kpis: [], specifications: [], userStories: [], testScenarios: [], versions }) as unknown as Product

async function roundTrip(exportProduct: Product, importProduct: Product) {
  const buffer = await buildProjectWorkbook(ExcelJS, project, exportProduct, []).xlsx.writeBuffer()
  const file = { arrayBuffer: async () => buffer } as unknown as File
  return importProjectFromExcel(file, project, importProduct)
}

describe('Excel : colonne Version des activités', () => {
  it('retrouve la version du produit par son nom, garde « Hors produit » et « non précisée »', async () => {
    const versions = [{ id: 'ver_v1', name: 'V1' }]
    const result = await roundTrip(product(versions), product(versions))
    expect(result.project.activities.map((a) => a.productVersionId)).toEqual(['ver_v1', OUT_OF_PRODUCT, undefined])
    expect(result.versions).toEqual(versions)
  })

  it('code couleur : cellule « Version » teintée de la couleur de la version (rien hors produit ou non précisée)', () => {
    const sheet = buildProjectWorkbook(ExcelJS, project, product([{ id: 'ver_v1', name: 'V1' }]), []).getWorksheet('Activités')!
    const fill = (row: number) => (sheet.getRow(row).getCell('version').fill as { fgColor?: { argb?: string } } | undefined)?.fgColor?.argb
    expect(sheet.getRow(2).getCell('version').value).toBe('V1')
    expect(fill(2)).toBe(`FF${versionTint(versionColor(0)).slice(1).toUpperCase()}`)
    expect(fill(3)).toBeUndefined()
    expect(fill(4)).toBeUndefined()
  })

  it('crée la version absente du produit (renommée ou supprimée depuis l’export)', async () => {
    const result = await roundTrip(product([{ id: 'ver_v1', name: 'V1' }]), product([{ id: 'ver_v2', name: 'V2' }]))
    const created = result.versions.find((v) => v.name === 'V1')!
    expect(created.id).toMatch(/^ver_/)
    expect(result.versions.map((v) => v.name)).toEqual(['V2', 'V1'])
    expect(result.project.activities[0].productVersionId).toBe(created.id)
  })
})
