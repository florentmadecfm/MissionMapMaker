import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ConopsSource, Product, Project } from '../../api/types'
import type { ConopsCheck } from './conopsChecklist'
import type { AutopilotStage, StageResult } from './conopsAutopilot'
import { reviewCounts, reviewQueue, type QueueItem } from './aiQueue'
import { AiQueuePanel, BriefPanel, ReviewCountLinks, StageProgress } from './AiAssistantBar'
import { ActorRoles, ApprovalCircuit, ChallengeTriage, CoverageGaps, DecisionMakers, HolesToFill, KpiFigures, OpenComments } from './ExpressVerify'
import { CHECK_STEP, conopsReadiness, stepDef, type JourneyStep } from './journey'

// Mode Express (audit « simplifier, automatiser, favoriser l'IA ») : trois
// écrans au lieu de six étapes — Décrire (le brief, les missions, « tout
// préparer »), Vérifier (ce que l'IA a proposé, ce qui manque encore pour
// valider), Exporter (le document). Le parcours en 6 étapes reste le mode
// Expert, à un clic, pour tout ce qui se règle à la main.

export type ExpressTab = 'decrire' | 'verifier' | 'exporter'

// Lot H3 : les essentiels qui se règlent dans cet écran, et où.
const HERE: Record<string, string> = {
  review: 'express-review',
  moe: 'express-moe',
  actors: 'express-roles',
  decisionMakers: 'express-deciders',
  coverage: 'express-coverage',
  aiReviewed: 'express-queue',
  aiHoles: 'express-holes',
  comments: 'express-comments',
  reviewApproved: 'express-approval',
}

const TABS: { id: ExpressTab; label: string }[] = [
  { id: 'decrire', label: '1. Décrire' },
  { id: 'verifier', label: '2. Vérifier' },
  { id: 'exporter', label: '3. Exporter' },
]

export function ExpressJourney({
  product,
  missions,
  onChange,
  readOnly,
  checks,
  autopilot,
  onPrepareAll,
  onStartFromBrief,
  onRetryStage,
  onTreatChallenge,
  onRejectTarget,
  onSetRole,
  onRejectRole,
  onGoExpert,
  onSwitchToExpert,
  exporter,
}: {
  product: Product
  missions: Project[] | null
  onChange: (p: Product) => void
  readOnly: boolean
  checks: ConopsCheck[]
  autopilot: { running: boolean; results: StageResult[] } | null
  onPrepareAll: () => void
  onStartFromBrief: (text: string, kind?: ConopsSource['kind']) => void
  onRetryStage: (stage: AutopilotStage) => void
  // Lot I2 : objection traitée par un scénario, dont l'IA rédige la fiche.
  onTreatChallenge: (challengeId: string) => void
  onRejectTarget: (missionId: string) => Promise<void>
  // Lot H3 : rôle d'un acteur écrit (ou corrigé) sur ses missions ; rôle proposé rejeté.
  onSetRole: (key: string, text: string) => Promise<void>
  onRejectRole: (key: string) => Promise<void>
  // Ouvre une étape du mode Expert (pour cette session), sur un élément.
  onGoExpert: (step: JourneyStep, item?: QueueItem) => void
  onSwitchToExpert: () => void
  exporter: ReactNode
}) {
  // Onglet d'ouverture : « Vérifier » pour un produit qui a déjà des
  // missions, « Décrire » sinon — choisi une fois les missions chargées,
  // sauf si l'utilisateur a déjà choisi.
  const [tab, setTabState] = useState<ExpressTab>(() => ((missions ?? []).length > 0 ? 'verifier' : 'decrire'))
  const chosen = useRef(missions !== null)
  const setTab = (next: ExpressTab) => {
    chosen.current = true
    setTabState(next)
  }
  useEffect(() => {
    if (chosen.current || missions === null) return
    chosen.current = true
    if (missions.length > 0) setTabState('verifier')
  }, [missions])
  const queue = missions ? reviewQueue(product, missions) : []
  const counts = reviewCounts(product)
  const readiness = conopsReadiness(checks)
  const missing = checks.filter((c) => (c.level ?? 'essential') === 'essential' && !c.ok && c.id !== 'validation')

  return (
    <div className="express">
      <div className="express-head">
        <div className="journey-subnav" role="tablist" aria-label="Mode express">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
              {t.id === 'verifier' && queue.length + missing.length > 0 && <span className="express-count"> ({queue.length + missing.length})</span>}
            </button>
          ))}
        </div>
        <button type="button" className="conops-edit-link" onClick={onSwitchToExpert} title="Le parcours complet en 6 étapes, pour tout régler à la main">
          Mode expert (6 étapes)
        </button>
      </div>

      {tab === 'decrire' && (
        <section className="express-step" data-express="decrire">
          <p className="conops-hint">
            Décrivez le besoin : l’IA prépare le CONOPS (cadrage, cartes, Cible, scénarios, revue, document) et vous vérifiez à l’étape 2. Rien
            n’est validé sans vous.
          </p>
          {!readOnly && <BriefPanel productId={product.id} onSubmit={onStartFromBrief} />}
          {missions && missions.length > 0 && (
            <div className="express-missions">
              <h4>Missions du produit</h4>
              <ul>
                {missions.map((m) => (
                  <li key={m.id}>
                    <strong>{m.name}</strong> — {m.activities.length} activité{m.activities.length > 1 ? 's' : ''} aujourd’hui,{' '}
                    {m.target ? `Cible : ${m.target.activities.length} activité${m.target.activities.length > 1 ? 's' : ''}` : 'pas encore de Cible'}
                    <button type="button" className="conops-edit-link" onClick={() => onGoExpert('cartographier')}>
                      Voir la carte
                    </button>
                  </li>
                ))}
              </ul>
              {!readOnly && (
                <button type="button" className="ai-action" disabled={autopilot?.running} onClick={onPrepareAll}>
                  {autopilot?.running ? 'L’IA prépare le CONOPS…' : '✨ Tout préparer par l’IA'}
                </button>
              )}
            </div>
          )}
          {autopilot && <StageProgress results={autopilot.results} onRetry={readOnly || autopilot.running ? undefined : onRetryStage} />}
          {autopilot && !autopilot.running && autopilot.results.length > 0 && (
            <button type="button" className="btn-primary" onClick={() => setTab('verifier')}>
              Vérifier ce que l’IA a préparé →
            </button>
          )}
        </section>
      )}

      {tab === 'verifier' && (
        <section className="express-step" data-express="verifier">
          {readiness.ready ? (
            <p className="conops-ready" role="status">
              ✓ L’essentiel est en place : relisez le document (onglet « Exporter »), puis faites-le valider par l’exploitant ci-dessous.
            </p>
          ) : (
            <div className="conops-not-ready" role="status">
              <strong>Pour pouvoir le faire valider</strong>
              <ul className="express-missing">
                {missing.map((c) => (
                  <li key={c.id} data-check={c.id}>
                    {c.label}
                    {HERE[c.id] ? (
                      <button type="button" className="conops-edit-link" onClick={() => document.getElementById(HERE[c.id])?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                        Régler ci-dessous
                      </button>
                    ) : (
                      <button type="button" className="conops-edit-link" onClick={() => onGoExpert(CHECK_STEP[c.id] ?? 'rediger')}>
                        Régler — étape {stepDef(CHECK_STEP[c.id] ?? 'rediger').number}, {stepDef(CHECK_STEP[c.id] ?? 'rediger').label}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h4 id="express-queue">Proposé par l’IA, à relire</h4>
          {missions ? (
            <AiQueuePanel
              product={product}
              missions={missions}
              onChange={onChange}
              readOnly={readOnly}
              onGoTo={(item) => onGoExpert(item.step, item)}
              onRejectTarget={onRejectTarget}
              onSaveRole={onSetRole}
              onRejectRole={onRejectRole}
            />
          ) : (
            <p className="placeholder">Chargement des missions…</p>
          )}
          <ChallengeTriage product={product} onChange={onChange} readOnly={readOnly} onTreatByScenario={autopilot?.running ? undefined : onTreatChallenge} />
          {missions && (
            <CoverageGaps
              product={product}
              missions={missions}
              readOnly={readOnly}
              running={Boolean(autopilot?.running)}
              onPropose={() => onRetryStage('coverage')}
              onWrite={() => onGoExpert('scenariser')}
            />
          )}
          <KpiFigures product={product} onChange={onChange} readOnly={readOnly} />
          {missions && <ActorRoles product={product} missions={missions} readOnly={readOnly} onSetRole={onSetRole} />}
          {missions && <DecisionMakers product={product} missions={missions} onChange={onChange} readOnly={readOnly} />}
          {missions && <HolesToFill product={product} missions={missions} onChange={onChange} readOnly={readOnly} onSetRole={onSetRole} />}
          {missions && <OpenComments product={product} missions={missions} onChange={onChange} readOnly={readOnly} />}
          <ApprovalCircuit product={product} onChange={onChange} readOnly={readOnly} />
          <div className="ai-bar-actions">
            <ReviewCountLinks counts={counts} onGoTo={({ step }) => onGoExpert(step)} />
          </div>
        </section>
      )}

      {tab === 'exporter' && (
        <section className="express-step" data-express="exporter">
          {exporter}
        </section>
      )}
    </div>
  )
}
