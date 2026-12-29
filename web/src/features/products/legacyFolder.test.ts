import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import JSZip from 'jszip'
import { addedSummary, filesFromZip, isLegacyFile, missionsOf, NO_PRODUCT, readLegacyFolder, type LegacyFile } from './legacyFolder'

// Dossiers écrits par d'anciennes versions (internal/service/testdata/legacy).
const LEGACY = join(__dirname, '../../../../internal/service/testdata/legacy')

function folderFiles(name: string, prefix = 'data'): LegacyFile[] {
  const root = join(LEGACY, name)
  const out: LegacyFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else out.push({ path: `${prefix}/${relative(root, full)}`, text: async () => readFileSync(full, 'utf8') })
    }
  }
  walk(root)
  return out
}

describe('import d’une ancienne version : lecture du dossier data', () => {
  it('garde products.json et les project.json, ignore les sauvegardes', () => {
    expect(isLegacyFile('data/products.json')).toBe(true)
    expect(isLegacyFile('data/m1/project.json')).toBe(true)
    expect(isLegacyFile('data/m1/backups/project-2026.json')).toBe(false)
    expect(isLegacyFile('data/m1/backups/project.json')).toBe(false)
    expect(isLegacyFile('data/actor-profiles.json')).toBe(false)
  })

  it('avant la refonte : le produit et sa mission', async () => {
    const folder = await readLegacyFolder(folderFiles('1b616aa-avant-refonte'))
    expect(folder.products.map((p) => p.name)).toEqual(['Commande à table'])
    expect(folder.missions.map((m) => [m.name, m.activities, m.targetActivities])).toEqual([['Servir un client à table', 3, 2]])
    expect(missionsOf(folder, folder.products[0].id)).toHaveLength(1)
    expect(missionsOf(folder, NO_PRODUCT)).toHaveLength(0)
    expect(folder.projects).toHaveLength(1)
  })

  it('la plus ancienne version : pas de produit, la mission est « sans produit »', async () => {
    const folder = await readLegacyFolder(folderFiles('c4bb410-sans-produit'))
    expect(folder.productsJson).toBe('')
    expect(folder.products).toEqual([])
    expect(missionsOf(folder, NO_PRODUCT).map((m) => m.name)).toEqual(['Servir un client à table'])
  })

  it('une archive .zip du dossier se lit comme le dossier ; un fichier abîmé est signalé', async () => {
    const zip = new JSZip()
    for (const f of folderFiles('48b0e2b-premiers-produits')) zip.file(f.path, await f.text())
    zip.file('data/abime/project.json', '{ pas du JSON')
    zip.file('data/abime/backups/project.json', '{}')
    const folder = await readLegacyFolder(await filesFromZip(await zip.generateAsync({ type: 'arraybuffer' })))
    expect(folder.products.map((p) => p.name)).toEqual(['Commande à table'])
    expect(folder.missions).toHaveLength(1)
    expect(folder.unreadable).toEqual(['data/abime/project.json'])
  })

  it('résume ce que l’import a ajouté', () => {
    expect(addedSummary({ kpis: 1, specifications: 2, 'conops.scenarios': 1 }, ['visionStatement'])).toBe('1 mesure d’efficacité, 2 exigences, 1 scénario, 1 champ de texte')
    expect(addedSummary({}, [])).toBe('aucune information produit nouvelle')
  })
})
