import type { Product } from '../../api/types'
import { revealedNeeds, specFromNeed } from './conops'

// Étape 6 — Exiger et essayer : les besoins révélés par les scénarios
// (étape 3) deviennent des exigences. « Créer la SSS » ajoute un besoin
// partie prenante en brouillon, lié à son scénario — donc tracé jusqu'aux
// User Stories, aux tests et au tag Robot Framework scenario:.
export function RevealedNeeds({ product, onChange, readOnly }: { product: Product; onChange: (p: Product) => void; readOnly: boolean }) {
  const needs = revealedNeeds(product)
  const missing = needs.filter((n) => !n.spec)
  return (
    <section className="actor-mission-section revealed-needs">
      <h3>Besoins révélés par les scénarios</h3>
      {needs.length === 0 ? (
        <p className="placeholder">Aucun besoin révélé : renseignez-les dans la fiche de chaque scénario (étape 3).</p>
      ) : (
        <>
          <p className="conops-hint">
            Chaque besoin révélé devient une exigence (SSS) liée à son scénario. Elle naît en brouillon, avec le texte du besoin : reformulez-la au
            format « Le système doit… » dans la liste ci-dessous.
          </p>
          <table className="conops-table revealed-needs-table">
            <thead>
              <tr>
                <th>Scénario</th>
                <th>Besoin révélé</th>
                <th>Exigence</th>
              </tr>
            </thead>
            <tbody>
              {needs.map(({ scenario, need, spec }) => (
                <tr key={need.id} data-need={need.id}>
                  <td>
                    <strong>{scenario.code}</strong> {scenario.title?.trim() || '(sans titre)'}
                  </td>
                  <td>{need.text}</td>
                  <td>
                    {spec ? (
                      <span className="conops-chip" title={spec.text}>
                        {spec.code}
                      </span>
                    ) : readOnly ? (
                      <span className="conops-missing">à créer</span>
                    ) : (
                      <button type="button" onClick={() => onChange(specFromNeed(product, scenario.id, need.id))}>
                        Créer la SSS
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!readOnly && missing.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(missing.reduce((p, n) => specFromNeed(p, n.scenario.id, n.need.id), product))}
            >
              Créer les {missing.length} SSS manquantes
            </button>
          )}
        </>
      )}
    </section>
  )
}
