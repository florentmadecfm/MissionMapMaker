import { useState } from 'react'
import { api } from '../../api/client'
import type { Product, RobotSyncReport } from '../../api/types'
import { describeRobotSync } from './robotSync'

interface Props {
  // Produit TEL QU'AFFICHÉ (brouillon) : envoyé tel quel au serveur, qui
  // génère à partir de lui plutôt que de la version stockée.
  product: Product
  // Écran Produits : le dossier se règle ici (sauvegarde automatique du
  // produit). Absent (onglet de mission) : dossier en lecture seule.
  onChangeDir?: (dir: string) => void
  // Onglet de mission : l'archive est restreinte à ce que trace sa Cible ;
  // l'envoi reste celui de TOUT le produit (le dossier est celui du
  // produit, ses suites obsolètes n'y sont nettoyées que sur le périmètre
  // complet).
  missionScope?: { specIds: string[]; missionName: string }
  // Visite guidée (produit de démonstration jamais enregistré).
  disabled?: boolean
}

// Les erreurs Go commencent par une minuscule (convention) : affichées
// comme une phrase.
function sentence(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e)
  return message.charAt(0).toUpperCase() + message.slice(1)
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Export des tests au format Robot Framework (demande utilisateur : « il
// faut pouvoir exporter les tests au format Robot Framework et avoir un
// connecteur pour les importer directement dans le bon projet Robot
// Framework ») : archive zip, et connecteur « dossier local » qui écrit dans
// le projet Robot Framework du produit — une suite .robot par SSS (tests
// V&V en mots-clés + scénarios Gherkin des User Stories en BDD français),
// une ressource de mots-clés à implémenter jamais écrasée.
export function RobotFrameworkExport({ product, onChangeDir, missionScope, disabled = false }: Props) {
  const [busy, setBusy] = useState<'zip' | 'sync' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<RobotSyncReport | null>(null)
  const dir = product.robotFrameworkDir ?? ''
  const hasTests = product.testScenarios.length > 0 || product.userStories.some((us) => us.scenarios.length > 0)
  const scopedEmpty = missionScope !== undefined && missionScope.specIds.length === 0

  async function exportZip() {
    setBusy('zip')
    setError(null)
    try {
      const { blob, filename } = await api.exportRobotFramework(product, missionScope)
      download(blob, filename)
    } catch (e) {
      setError(sentence(e))
    } finally {
      setBusy(null)
    }
  }

  async function sync() {
    setBusy('sync')
    setError(null)
    setReport(null)
    try {
      setReport(await api.syncRobotFramework(product))
    } catch (e) {
      setError(sentence(e))
    } finally {
      setBusy(null)
    }
  }

  const described = report ? describeRobotSync(report) : null
  return (
    <section className="robot-export" aria-label="Tests Robot Framework">
      <div className="robot-export-row">
        <h4>Tests Robot Framework</h4>
        <div className="robot-export-actions">
          <button type="button" onClick={() => void exportZip()} disabled={disabled || busy !== null || !hasTests || scopedEmpty}>
            {busy === 'zip' ? 'Export…' : 'Exporter les tests (Robot Framework)'}
          </button>
          <button
            type="button"
            onClick={() => void sync()}
            disabled={disabled || busy !== null || dir.trim() === '' || !hasTests}
            title={
              dir.trim() === ''
                ? 'Indiquez d’abord le dossier du projet Robot Framework du produit (Produits › Spécification et VV).'
                : missionScope
                  ? `Envoie les tests de tout le produit « ${product.name} » dans ${dir}.`
                  : `Envoie les tests dans ${dir}.`
            }
          >
            {busy === 'sync' ? 'Envoi…' : 'Envoyer vers le projet Robot Framework'}
          </button>
        </div>
      </div>
      {onChangeDir ? (
        <label className="robot-export-dir">
          <span>Dossier du projet Robot Framework</span>
          <input
            type="text"
            value={dir}
            placeholder="/home/moi/projets/tests-robot/pulse"
            spellCheck={false}
            disabled={disabled}
            onChange={(e) => {
              setReport(null)
              onChangeDir(e.target.value)
            }}
          />
        </label>
      ) : (
        <p className="robot-export-dir-readonly">
          {dir ? (
            <>
              L’archive contient les tests de cette mission ; l’envoi, ceux de tout le produit, dans <code>{dir}</code>.
            </>
          ) : (
            'L’archive contient les tests de cette mission. Pour l’envoi direct, indiquez le dossier du projet Robot Framework dans Produits › Spécification et VV.'
          )}
        </p>
      )}
      {onChangeDir && missionScope && (
        <p className="robot-export-hint" data-scope="mission">
          Périmètre « {missionScope.missionName} » : l’archive contient les tests de cette mission ; l’envoi, ceux de tout le produit
          {dir ? (
            <>
              , dans <code>{dir}</code>
            </>
          ) : null}
          .
        </p>
      )}
      {onChangeDir && (
        <p className="robot-export-hint">
          Dossier sur la machine qui exécute Pulse.MissionMap. Une suite <code>.robot</code> par SSS y est réécrite à chaque envoi ;
          les mots-clés à implémenter sont ajoutés à la ressource sans jamais modifier ceux que votre équipe a déjà implémentés.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {described && (
        <div className="robot-sync-report" role="status">
          <p>{described.summary}</p>
          {described.details.length > 0 && (
            <ul>
              {described.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
