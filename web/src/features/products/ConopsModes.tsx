import type { ConopsMode, Product } from '../../api/types'
import { isRetained, newModeId, suggestedModes } from './conops'

// Lot D de l'audit (IEEE 1362 §5.4) : les modes de fonctionnement du
// produit — normal, dégradé, maintenance… — chacun illustré par des
// scénarios. Saisis à l'étape 3 (là où vivent les scénarios), repris au §5
// du document. Avant ce lot, le document renvoyait seulement « aux
// scénarios » sans nommer les modes.
export function ConopsModes({ product, onChange, readOnly }: { product: Product; onChange: (p: Product) => void; readOnly: boolean }) {
  const modes = product.conops.modes ?? []
  const retained = product.conops.scenarios.filter(isRetained)
  const suggestions = suggestedModes(product.conops.scenarios, modes)
  const setModes = (next: ConopsMode[]) => onChange({ ...product, conops: { ...product.conops, modes: next } })
  const update = (id: string, patch: Partial<ConopsMode>) => setModes(modes.map((m) => (m.id === id ? { ...m, ...patch } : m)))
  const toggle = (mode: ConopsMode, scenarioId: string) =>
    update(mode.id, {
      scenarioIds: mode.scenarioIds.includes(scenarioId) ? mode.scenarioIds.filter((id) => id !== scenarioId) : [...mode.scenarioIds, scenarioId],
    })

  return (
    <section className="scenarios-block conops-modes" aria-label="Modes de fonctionnement">
      <h4>Modes de fonctionnement ({modes.length})</h4>
      <p className="conops-hint">
        Normal, dégradé, maintenance… : chaque mode dit comment le produit est employé dans cette situation, et s’illustre par des scénarios (§5 du
        document).
      </p>
      {!readOnly && (
        <div className="conops-scenarios-toolbar">
          {suggestions.length > 0 && (
            <button type="button" onClick={() => setModes([...modes, ...suggestions])}>
              Proposer depuis les familles des scénarios ({suggestions.map((m) => m.name).join(', ')})
            </button>
          )}
          <button type="button" onClick={() => setModes([...modes, { id: newModeId(), name: '', scenarioIds: [] }])}>
            + Mode
          </button>
        </div>
      )}
      {modes.map((mode) => (
        <div key={mode.id} className="conops-mode" data-mode={mode.name}>
          <div className="conops-mode-head">
            <input
              aria-label="Nom du mode"
              placeholder="Nom du mode (ex. Dégradé)"
              value={mode.name ?? ''}
              disabled={readOnly}
              onChange={(e) => update(mode.id, { name: e.target.value })}
            />
            <input
              aria-label={`Description du mode ${mode.name ?? ''}`.trim()}
              placeholder="Ce qui le caractérise, comment on y entre et on en sort"
              value={mode.description ?? ''}
              disabled={readOnly}
              onChange={(e) => update(mode.id, { description: e.target.value })}
            />
            {!readOnly && (
              <button type="button" className="danger" aria-label={`Supprimer le mode ${mode.name ?? ''}`.trim()} onClick={() => setModes(modes.filter((m) => m.id !== mode.id))}>
                ✕
              </button>
            )}
          </div>
          <div className="conops-mode-scenarios" role="group" aria-label={`Scénarios du mode ${mode.name ?? ''}`.trim()}>
            {retained.length === 0 && <span className="conops-hint">Aucun scénario retenu pour l’illustrer.</span>}
            {retained.map((sc) => (
              <button
                key={sc.id}
                type="button"
                className="conops-chip"
                aria-pressed={mode.scenarioIds.includes(sc.id)}
                disabled={readOnly}
                title={sc.title}
                onClick={() => toggle(mode, sc.id)}
              >
                {sc.code}
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
