import { describe, expect, it } from 'vitest'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import { extractPositionedItems, reconstructPageText } from './pdfLayout'

// Passe « code mort et couverture » : la remise en ordre du texte d'un PDF
// (import d'un brief, G3) n'avait aucun test.
const item = (str: string, x: number, y: number, width = str.length * 5, height = 10) => ({ str, transform: [1, 0, 0, 1, x, y], width, height, dir: 'ltr', fontName: 'f', hasEOL: false })
const page = (...items: object[]) => ({ items, styles: {} }) as unknown as TextContent

describe('pdfLayout', () => {
  it('garde la position des fragments de texte, ignore les fragments vides', () => {
    expect(extractPositionedItems(page(item('Bonjour', 10, 700), item('', 0, 0), { type: 'beginMarkedContent' }))).toEqual([{ str: 'Bonjour', x: 10, y: 700, width: 35, height: 10 }])
  })

  it('remet les lignes dans l’ordre de lecture (haut → bas, gauche → droite)', () => {
    const text = reconstructPageText(page(item('monde', 60, 700), item('Seconde', 10, 680), item('Bonjour', 10, 700)))
    expect(text).toBe('Bonjour monde\nSeconde')
  })

  it('reconnaît un tableau (3 lignes ou plus à 2 cellules) et le met en Markdown', () => {
    const rows = [
      ['Phase', 'Durée'],
      ['Décroché', '25 s'],
      ['Localisation', '60 s'],
    ]
    const items = rows.flatMap(([a, b], i) => [item(a, 10, 700 - i * 20), item(b, 200, 700 - i * 20)])
    expect(reconstructPageText(page(...items))).toBe(['| Phase | Durée |', '| --- | --- |', '| Décroché | 25 s |', '| Localisation | 60 s |'].join('\n'))
  })

  it('deux lignes à 2 cellules seulement restent du texte (pas de faux tableau)', () => {
    const items = [item('Gauche', 10, 700), item('Droite', 200, 700), item('Bas', 10, 680), item('Côté', 200, 680)]
    expect(reconstructPageText(page(...items))).toBe('Gauche  Droite\nBas  Côté')
  })
})
