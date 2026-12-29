import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import type { Product, Project, ProjectVariant } from '../src/api/types'
import { api } from '../src/api/client'
import { aiErrorMessage } from '../src/features/products/aiErrors'
import { applyBrief, mapBriefMissions, missionMapText, unplacedComments } from '../src/features/products/conopsBrief'
import { runAutopilot, targetLauncher, type AutopilotApi, type StageResult } from '../src/features/products/conopsAutopilot'
import { AI_CONCURRENCY, createLimiter } from '../src/features/products/pool'
import { withRoles } from '../src/features/products/conopsEssentials'
import { generateAndMerge } from '../src/features/nl-input/generateUpdate'
import { EVAL_CASES } from './cases'
import { reportMarkdown, scoreConops, type EvalRun } from './score'

// Lot H6 de l'audit « mission CONOPS » : le parcours complet, brief par
// brief, contre le serveur de l'application branché sur un VRAI
// fournisseur (Paramètres). Lancement : serveur démarré et configuré, puis
//   MMM_EVAL_BASE_URL=http://localhost:8080 npm run eval
// (MMM_EVAL_KEEP=1 garde les produits créés pour les ouvrir dans l'outil ;
// MMM_EVAL_ONLY=restaurant pour un seul brief). Le rapport s'écrit dans
// web/eval/results/. Sans MMM_EVAL_BASE_URL, rien ne tourne : chaque
// lancement coûte des appels au fournisseur.
const BASE = process.env.MMM_EVAL_BASE_URL
const runs: EvalRun[] = []
let meta = { provider: '?', model: '?', date: new Date().toISOString().slice(0, 16).replace('T', ' ') }

describe.skipIf(!BASE)('évaluation CONOPS (vrai fournisseur)', () => {
  it('le serveur a un fournisseur configuré', async () => {
    const settings = await api.getSettings()
    expect(settings.configured, 'configurez un fournisseur (Options › Paramètres) avant l’évaluation').toBe(true)
    meta = { ...meta, provider: settings.provider, model: settings.model }
  })

  for (const c of EVAL_CASES.filter((x) => !process.env.MMM_EVAL_ONLY || process.env.MMM_EVAL_ONLY.split(',').includes(x.id))) {
    it(c.title, async () => {
      const started = Date.now()
      let calls = 0
      const counted = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => (...a: A) => {
        calls++
        return fn(...a)
      }
      const created: Project[] = []
      let product: Product | null = null
      try {
        product = await api.createProduct(`Évaluation — ${c.title} — ${meta.date}`)
        const briefStarted = Date.now()
        const brief = await counted(api.readBrief)({ productName: product.name, brief: c.brief, existingMissions: [] })
        const briefMs = Date.now() - briefStarted
        product = applyBrief(product, brief, { kind: 'brief', text: c.brief })
        let current = product
        let missions: Project[] = []
        const autopilotApi: AutopilotApi = {
          proposeTarget: counted(api.proposeTarget),
          generateConopsScenarios: counted(api.generateConopsScenarios),
          reviewConops: counted(api.reviewConops),
          draftConopsFields: counted(api.draftConopsFields),
          proofreadConops: counted(api.proofreadConops),
          generateKpiSuggestions: counted(api.generateKpiSuggestions),
        }
        // Dernière version enregistrée de chaque mission : une Cible peut
        // arriver avant la fin des autres cartes.
        const latest = new Map<string, Project>()
        const saveTarget = async (id: string, target: ProjectVariant) => {
          const m = latest.get(id) ?? created.find((x) => x.id === id)!
          const saved = await api.saveProject({ ...m, target })
          latest.set(id, saved)
          missions = missions.map((x) => (x.id === id ? saved : x))
        }
        // Lot J1 : même enchaînement que l'application — la Cible d'une
        // mission part dès que sa carte est prête, plafond d'appels commun.
        const limit = createLimiter(AI_CONCURRENCY)
        const targets = targetLauncher({ api: autopilotApi, getProduct: () => current, setProduct: (p) => (current = p), saveTarget }, limit)
        const mapsStarted = Date.now()
        const maps = await mapBriefMissions(
          {
            generateMap: (m, text) =>
              limit(async () => {
                calls++
                return (await generateAndMerge(m, missionMapText(m.name, text, c.brief))).project
              }),
            createProject: (name) => api.createProject(name),
            saveProject: (p) => api.saveProject(p),
            errorMessage: aiErrorMessage,
            onMapped: (p) => {
              created.push(p)
              targets.start(p)
            },
          },
          brief.missions,
          [],
          product.id,
        )
        const mapsMs = Date.now() - mapsStarted
        current = { ...current, conops: { ...current.conops, comments: [...(current.conops.comments ?? []), ...unplacedComments(maps.unplaced)] } }
        missions = maps.created.map((p) => latest.get(p.id) ?? p)
        const stages: StageResult[] = []
        const results = await runAutopilot({
          api: autopilotApi,
          getProduct: () => current,
          setProduct: (p) => (current = p),
          missions,
          targetsInFlight: targets.inFlight,
          saveTarget,
          saveRoles: async (roles) => {
            for (const m of missions) {
              const next = withRoles(m, roles)
              if (next !== m) {
                const saved = await api.saveProject(next)
                latest.set(m.id, saved)
                missions = missions.map((x) => (x.id === m.id ? saved : x))
              }
            }
          },
          onProgress: () => {},
        })
        stages.push(
          { stage: 'brief', status: 'done', detail: `${brief.missions.length} missions`, durationMs: briefMs },
          { stage: 'maps', status: maps.failed.length > 0 ? 'error' : 'done', detail: `${maps.created.length} cartes, ${maps.failed.length} échecs`, durationMs: mapsMs },
          ...results,
        )
        product = await api.saveProduct(current)
        runs.push({ id: c.id, title: c.title, score: scoreConops({ product, missions, brief: c.brief, expectedActors: c.expectedActors, stages }), llmCalls: calls, durationMs: Date.now() - started })
      } catch (e) {
        runs.push({ id: c.id, title: c.title, error: aiErrorMessage(e), llmCalls: calls, durationMs: Date.now() - started })
      } finally {
        if (!process.env.MMM_EVAL_KEEP) {
          for (const m of created) await api.deleteProject(m.id).catch(() => {})
          if (product) await api.deleteProduct(product.id).catch(() => {})
        }
      }
    })
  }

  afterAll(() => {
    if (runs.length === 0) return
    const report = reportMarkdown(runs, meta)
    const dir = join(fileURLToPath(new URL('.', import.meta.url)), 'results')
    mkdirSync(dir, { recursive: true })
    const name = `${meta.date.replace(/[: ]/g, '-')}-${meta.provider}-${meta.model}`.replace(/[^\w.-]/g, '_')
    writeFileSync(join(dir, `${name}.md`), report)
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ meta, runs }, null, 2))
    console.log(report)
  })
})
