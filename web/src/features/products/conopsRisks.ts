import type { ConopsRisk, ProductConops } from '../../api/types'
import { filled } from './conopsShared'

// Lot K5 du 2e audit qualité : « les risques sont une liste d'une ligne,
// sans conséquence ni parade ». Un risque qualifié dit ce qui peut
// arriver, ce que cela coûte s'il survient et la parade (prévention ou
// repli) — le registre de risques usuel, en tableau au §8.

type WithRisks = Pick<ProductConops, 'risks'>

// Risques énoncés (une ligne laissée blanche ne compte pas).
export const statedRisks = (c: WithRisks) => (c.risks ?? []).filter((r) => filled(r.text))

// Risques à qualifier : sans conséquence ou sans parade.
export const unqualifiedRisks = (c: WithRisks) => statedRisks(c).filter((r) => !filled(r.effect) || !filled(r.mitigation))

const codeOf = (n: number) => `RSQ-${String(n).padStart(3, '0')}`
function nextCode(taken: Set<string>): string {
  let n = 1
  while (taken.has(codeOf(n))) n++
  return codeOf(n)
}

export function newRisk(existing: ConopsRisk[], fields: Omit<Partial<ConopsRisk>, 'id' | 'code'> = {}): ConopsRisk {
  return { id: `risk_${crypto.randomUUID().slice(0, 8)}`, code: nextCode(new Set(existing.map((r) => r.code))), ...fields }
}

// --- Le tableau du §8 ---

export const RISK_HEADERS = ['Risque', 'Conséquence s’il survient', 'Parade']
export const riskRows = (c: WithRisks) =>
  statedRisks(c).map((r) => [`${r.code} — ${r.text!.trim()}`, r.effect?.trim() || '?', r.mitigation?.trim() || '?'])

// --- Rédaction par l'IA : une ligne par risque ---
// La rédaction des champs passe des lignes de texte (conopsDraft.ts) : un
// risque s'y écrit « RSQ-001 — Refus du personnel — conséquence : fiches
// incomplètes — parade : saisie vocale », et se relit dans ses trois
// parties. Le code permet à l'IA de compléter un risque existant sans le
// dupliquer.

export const RISK_HINT =
  'Un risque par ligne : ce qui peut arriver, puis « — conséquence : » ce que cela coûte s’il survient, puis « — parade : » comment on le prévient ou on s’en remet (ex. Refus du personnel de saisir sur tablette — conséquence : fiches incomplètes — parade : saisie vocale et formation au démarrage).'

export function riskLine(r: ConopsRisk): string {
  return [`${r.code} — ${r.text?.trim() ?? ''}`, filled(r.effect) && `conséquence : ${r.effect!.trim()}`, filled(r.mitigation) && `parade : ${r.mitigation!.trim()}`]
    .filter(Boolean)
    .join(' — ')
}

const MARK = /(?:^|[\s—–;,.(-]+)(conséquences?|effets?|impact|parades?|mitigation|réponse)\s*:\s*/giu
const trimPart = (s: string) => s.replace(/^[\s—–;,.:-]+|[\s—–;,(-]+$/g, '').trim()
const EFFECT = /^(conséquence|effet|impact)/iu

export function parseRiskLine(line: string): { code?: string; text: string; effect?: string; mitigation?: string } {
  const codeMatch = /^\s*(RSQ-\d+)\s*[—–:-]?\s*/iu.exec(line)
  const rest = codeMatch ? line.slice(codeMatch[0].length) : line
  const marks = [...rest.matchAll(MARK)]
  const out: { code?: string; text: string; effect?: string; mitigation?: string } = {
    ...(codeMatch ? { code: codeMatch[1].toUpperCase() } : {}),
    text: trimPart(marks.length > 0 ? rest.slice(0, marks[0].index) : rest),
  }
  marks.forEach((m, i) => {
    const value = trimPart(rest.slice(m.index! + m[0].length, i + 1 < marks.length ? marks[i + 1].index : undefined))
    if (!value) return
    if (EFFECT.test(m[1])) out.effect ??= value
    else out.mitigation ??= value
  })
  return out
}

const key = (s?: string) => (s ?? '').trim().toLocaleLowerCase('fr').replace(/[.;\s]+$/, '')

// Applique des lignes rédigées par l'IA : un risque reconnu (même code, ou
// même texte) voit ses parties vides complétées — jamais ce que
// l'utilisateur a écrit remplacé ; un risque nouveau est ajouté. Aucun
// risque existant n'est retiré.
export function mergeRiskDrafts(existing: ConopsRisk[], lines: string[]): ConopsRisk[] {
  const out = existing.map((r) => ({ ...r }))
  for (const line of lines) {
    const p = parseRiskLine(line)
    if (!p.text && !p.code) continue
    const same = out.find((r) => (p.code && r.code === p.code) || (p.text && key(r.text) === key(p.text)))
    if (same) {
      if (!filled(same.text) && p.text) same.text = p.text
      if (!filled(same.effect) && p.effect) same.effect = p.effect
      if (!filled(same.mitigation) && p.mitigation) same.mitigation = p.mitigation
      continue
    }
    if (!p.text) continue
    out.push(newRisk(out, { text: p.text, ...(p.effect ? { effect: p.effect } : {}), ...(p.mitigation ? { mitigation: p.mitigation } : {}) }))
  }
  return out
}
