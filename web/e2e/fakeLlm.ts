import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { API_BASE } from './helpers.js'

// Faux fournisseur LLM au format de l'API Mistral (POST chat/completions
// avec function calling, voir internal/llm/mistral.go) : le serveur de
// l'app y est branché via son URL de base configurable (Paramètres →
// fournisseur Mistral → URL de base). Permet de tester de bout en bout un
// flux de génération dans la vraie UI — réponses déterministes, aucun coût,
// aucune clé réelle — là où la suite ne couvrait jusqu'ici que la
// dégradation "non configuré" (voir generation-not-configured.spec.ts).
// `handler` reçoit le nom de l'outil demandé, le contenu utilisateur décodé
// (JSON pour toutes les générations sauf extract_process, texte libre) et
// renvoie les arguments de l'appel d'outil.
export interface FakeLlm {
  url: string
  // Outils appelés, dans l'ordre — pour vérifier qu'une génération a (ou
  // n'a pas) été déclenchée.
  calls: string[]
  close: () => Promise<void>
}

export type FakeLlmHandler = (toolName: string, input: any, rawUserContent: string) => unknown

// delayMs : latence simulée de chaque réponse (le temps de changer
// d'onglet pendant une génération, par exemple).
export async function startFakeLlm(handler: FakeLlmHandler, { delayMs = 0 }: { delayMs?: number } = {}): Promise<FakeLlm> {
  const calls: string[] = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', async () => {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
      try {
        const parsed = JSON.parse(body)
        const toolName: string = parsed.tools?.[0]?.function?.name ?? ''
        const userContent: string = parsed.messages?.find((m: { role: string }) => m.role === 'user')?.content ?? ''
        let input: any = null
        try {
          input = JSON.parse(userContent)
        } catch {
          // extract_process : texte libre, pas du JSON.
        }
        calls.push(toolName)
        const args = handler(toolName, input, userContent)
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify({
            choices: [{ message: { tool_calls: [{ function: { name: toolName, arguments: JSON.stringify(args) } }] } }],
          }),
        )
      } catch (e) {
        res.statusCode = 400
        res.end(JSON.stringify({ message: String(e) }))
      }
    })
  })
  // Connexions gardées ouvertes plus longtemps que l'intervalle entre deux
  // appels du serveur de l'app : Node les ferme par défaut après 5 s
  // d'inactivité, et le client Go pouvait réutiliser une connexion à
  // l'instant où elle se fermait.
  server.keepAliveTimeout = 60_000
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1/chat/completions`,
    calls,
    // Fermeture franche : une connexion encore ouverte ne retient pas la
    // fin du test.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

// Branche le serveur de l'app sur le faux fournisseur. À TOUJOURS
// accompagner d'apiClearLlm() dans un `finally` : la configuration est
// globale au serveur partagé par toute la suite, et les autres tests
// supposent qu'aucune clé n'est configurée.
export async function apiConfigureLlm(baseUrl: string): Promise<void> {
  const res = await fetch(`${API_BASE}/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'mistral', apiKey: 'cle-factice-e2e', baseUrl }),
  })
  if (!res.ok) throw new Error(`configuration du faux LLM : ${res.status} ${await res.text()}`)
}

export async function apiClearLlm(): Promise<void> {
  await fetch(`${API_BASE}/settings`, { method: 'DELETE' })
}
