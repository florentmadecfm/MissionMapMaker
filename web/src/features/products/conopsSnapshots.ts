import type { ConopsSnapshot, Product, ProductConops } from '../../api/types'
import { versionLabel } from './productVersions'
import type { ConopsDocument } from './conopsDocument'

// --- Versions validées (Annexe C) ---

// Contexte saisi tel qu'il est figé : sans les versions figées elles-mêmes.
export function snapshotContext(conops: ProductConops): Omit<ProductConops, 'snapshots'> {
  const { snapshots: _snapshots, ...context } = conops
  void _snapshots
  return context
}

export function freezeConops(product: Product, doc: ConopsDocument, versionId: string, now = new Date()): ConopsSnapshot {
  const version = product.versions.find((v) => v.id === versionId)
  return {
    id: `cnp_${crypto.randomUUID().slice(0, 8)}`,
    ...(version ? { versionId: version.id, versionName: versionLabel(version) } : {}),
    validatedBy: product.conops.validatedBy?.trim(),
    validatedAt: product.conops.validatedAt,
    frozenAt: now.toISOString(),
    document: doc,
    context: snapshotContext(product.conops),
  }
}

// Empreinte indépendante de l'ordre des clés et des champs vides (le
// serveur omet les chaînes vides, le navigateur les garde) : sert à dire
// si le CONOPS a changé depuis sa dernière version validée.
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined && v !== '')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, stable(v)]),
    )
  }
  return value
}

export function conopsFingerprint(doc: unknown, context: Omit<ProductConops, 'snapshots'>): string {
  const sections = (doc as Partial<ConopsDocument> | null)?.sections ?? []
  return JSON.stringify(stable({ sections, context: snapshotContext({ ...context, snapshots: [] }) }))
}

export const snapshotLabel = (s: ConopsSnapshot) =>
  `${s.versionName ?? 'Sans version'} — validé par ${s.validatedBy || '?'}${s.validatedAt ? ` le ${new Date(s.validatedAt).toLocaleDateString('fr-FR')}` : ''}, figé le ${new Date(s.frozenAt).toLocaleDateString('fr-FR')}`
