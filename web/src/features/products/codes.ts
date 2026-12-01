// Prochain code libre d'une série (ex. "SSS-004", "US-012", "TC-007") : le
// plus grand numéro déjà attribué + 1, et non le nombre d'entrées + 1 —
// après la suppression d'une entrée au milieu de la série, compter
// réattribuerait un code déjà pris (deux "SSS-003"). Or le LLM ne connaît
// spécifications et User Stories que par leur code : un doublon rattacherait
// une User Story ou un test à la mauvaise entrée (premier code trouvé).
export function nextCode(prefix: string, existingCodes: string[]): string {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`)
  let max = 0
  for (const code of existingCodes) {
    const match = pattern.exec(code.trim())
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`
}
