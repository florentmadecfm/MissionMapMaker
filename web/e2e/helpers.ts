import type { Page } from '@playwright/test'

// Base URL de l'API — le webServer de playwright.config.ts écoute sur ce
// port avec des données isolées (MMM_DATA_DIR, un dossier temporaire OS
// par run) : ces appels directs ne touchent jamais /data (données
// réelles) ni n'entrent en conflit avec un autre run.
export const API_BASE = 'http://localhost:8080/api'

// Nom unique par appel — chaque test nettoie ses propres données en fin
// de run (voir chaque spec), mais un suffixe aléatoire évite toute
// collision si un nettoyage précédent a échoué.
export function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} : ${await res.text()}`)
  return res.json() as Promise<T>
}

export async function apiCreateProject(name: string): Promise<any> {
  const res = await fetch(`${API_BASE}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  return json(res)
}

export async function apiSaveProject(project: any): Promise<any> {
  const res = await fetch(`${API_BASE}/projects/${project.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  })
  return json(res)
}

export async function apiGetProject(id: string): Promise<any> {
  return json(await fetch(`${API_BASE}/projects/${id}`))
}

export async function apiDeleteProject(id: string): Promise<void> {
  await fetch(`${API_BASE}/projects/${id}`, { method: 'DELETE' })
}

export async function apiCreateProduct(name: string): Promise<any> {
  const res = await fetch(`${API_BASE}/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  return json(res)
}

export async function apiSaveProduct(product: any): Promise<any> {
  const res = await fetch(`${API_BASE}/products/${product.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(product),
  })
  return json(res)
}

export async function apiGetProduct(id: string): Promise<any> {
  return json(await fetch(`${API_BASE}/products/${id}`))
}

export async function apiDeleteProduct(id: string): Promise<void> {
  await fetch(`${API_BASE}/products/${id}`, { method: 'DELETE' })
}

// Pré-seed le drapeau de visite guidée (voir WelcomeTour.tsx/
// ProjectShell.tsx) : sans lui, le premier chargement d'un navigateur
// frais ouvre la visite guidée par-dessus tout le reste et bloque le
// clic sur la vraie liste de missions (piège déjà rencontré pendant le
// développement de ce projet — voir ADR sur la visite guidée). À
// appeler avant page.goto.
export async function seedTourSeen(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mmm-welcome-tour-seen', '1'))
}

// Mode Express par défaut (audit « simplifier ») : les tests du parcours
// en 6 étapes l'ouvrent en mode Expert — sauf choix déjà fait par le test
// (un test du mode Express pose « express » avant d'appeler gotoHome).
export async function seedExpertMode(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!localStorage.getItem('mmm-journey-mode')) localStorage.setItem('mmm-journey-mode', 'expert')
  })
}

export async function gotoHome(page: Page): Promise<void> {
  await seedTourSeen(page)
  await seedExpertMode(page)
  await page.goto('/')
  await page.waitForSelector('.project-list button, .new-project input', { timeout: 10000 })
}

// Une mission sans produit s'ouvre dans l'écran Mission (.tabs-bar) ;
// une mission rattachée, dans le parcours de son produit (Cartographier,
// onglet de la mission : .journey-workspace).
export async function openMission(page: Page, name: string): Promise<void> {
  await gotoHome(page)
  await page.locator('.project-list button', { hasText: name }).click()
  await page.waitForSelector('.tabs-bar, .journey-workspace', { timeout: 10000 })
}

// Sous-onglet de la mission dans Cartographier : Carte, Édition, Personas.
export async function missionSubTab(page: Page, label: 'Carte' | 'Édition' | 'Personas'): Promise<void> {
  await page.locator('.journey-subnav [role="tab"]', { hasText: label }).click()
  await page.waitForSelector('.journey-workspace', { timeout: 10000 })
}

// Champ NOM de la dernière ligne d'une section de l'Édition (Personas,
// Phases, Activités) — le seul champ sans classe ni type : le dernier
// champ de la ligne est la durée (phase, activité), pas le nom.
export function nameInput(page: Page, section: 'Personas' | 'Phases' | 'Activités') {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: section, exact: true }) })
    .last()
    .locator('ul > li')
    .last()
    .locator('input:not([class]):not([type])')
    .first()
}

// Choisit un produit dans le menu burger de l'en-tête de l'écran Produits
// (« Changer de produit »), par nom exact ou par id.
export async function selectProduct(page: Page, product: { name?: string; id?: string }): Promise<void> {
  await page.locator('.products-menu-trigger').click()
  const list = page.locator('.products-menu-list')
  if (product.id) await list.locator(`button[data-product-id="${product.id}"]`).click()
  else await list.getByRole('button', { name: product.name, exact: true }).click()
}

// Ouvre le parcours d'un produit depuis la barre latérale (en-tête du
// groupe du produit, par nom exact ou par id), sur l'étape Cadrer — comme
// l'ancien bouton « Produits » de la barre latérale, retiré.
export async function openProduct(page: Page, product: { name?: string; id?: string }): Promise<void> {
  const title = product.id
    ? page.locator(`.project-list .project-group-title[data-product-id="${product.id}"]`)
    : page.locator('.project-list .project-group-title').filter({
        has: page.locator('.project-group-name', { hasText: new RegExp(`^${(product.name ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }),
      })
  await title.click()
  await page.locator('.journey-nav button', { hasText: 'Cadrer' }).click()
}
