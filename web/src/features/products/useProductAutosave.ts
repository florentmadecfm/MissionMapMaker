import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Product } from '../../api/types'
import { rebaseOnGeneration, useSpecGeneration } from './specGeneration'

// Même délai que l'éditeur de mission et l'écran Produits.
const AUTOSAVE_DEBOUNCE_MS = 900

// Brouillon d'un produit édité hors de l'écran Produits (onglet
// "Spécifications et VV" d'une mission), sauvegardé automatiquement après
// un court délai d'inactivité — même mécanisme que ProductsScreen.tsx
// (dirtyRef/savingRef/draftRef) : une frappe ne déclenche pas une requête,
// une modification arrivée pendant un envoi est reprise juste après, et le
// brouillon ne se resynchronise sur `product` (rafraîchi par le shell
// après chaque sauvegarde, génération ou import) que s'il n'a rien
// d'inenvoyé. `enabled` à false (visite guidée, produit de démonstration
// jamais persisté) : modifications locales seulement, jamais envoyées.
export function useProductAutosave(product: Product | null, onSaved: () => void, enabled = true) {
  const [draft, setDraft] = useState<Product | null>(product)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const lastIdRef = useRef(product?.id ?? null)
  useEffect(() => {
    const idChanged = lastIdRef.current !== (product?.id ?? null)
    if (idChanged) {
      lastIdRef.current = product?.id ?? null
      dirtyRef.current = false
      setSaveError(null)
    }
    if (idChanged || (!dirtyRef.current && !savingRef.current)) setDraft(product)
  }, [product])

  async function runSave() {
    const current = draftRef.current
    if (!enabledRef.current || !current || !dirtyRef.current || savingRef.current) return
    savingRef.current = true
    dirtyRef.current = false
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await api.saveProduct(current)
      // Réponse du serveur appliquée seulement si rien n'a bougé pendant
      // l'envoi (même règle que ProjectShell.runSave).
      setDraft((prev) => (prev === current ? saved : prev))
      onSavedRef.current()
    } catch (e) {
      // Pas de nouvelle tentative automatique (un refus de validation se
      // répéterait à l'identique) : la prochaine modification réessaie.
      setSaveError(String(e))
      dirtyRef.current = true
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!dirtyRef.current) return
    const timer = window.setTimeout(() => void runSave(), AUTOSAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
    // Ne doit se déclencher que sur un changement du brouillon.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  // Quitter l'onglet moins d'une seconde après une frappe ne doit pas la
  // perdre : envoi immédiat de ce qui reste au démontage.
  useEffect(
    () => () => {
      const current = draftRef.current
      if (enabledRef.current && current && dirtyRef.current && !savingRef.current) {
        dirtyRef.current = false
        api.saveProduct(current).then(() => onSavedRef.current(), () => undefined)
      }
    },
    [],
  )

  // Génération terminée sur ce produit (lancée d'ici ou d'ailleurs) : si
  // le brouillon a des modifications non encore enregistrées (ou en cours
  // d'envoi), elles sont rebasées sur le résultat — puis enregistrées avec
  // lui — plutôt que de l'écraser au prochain enregistrement. Sans
  // modification en attente, la relecture de `product` suffit.
  const { subscribe } = useSpecGeneration()
  useEffect(
    () =>
      subscribe((event) => {
        const current = draftRef.current
        if (!current || current.id !== event.productId) return
        if (!dirtyRef.current && !savingRef.current) return
        dirtyRef.current = true
        setDraft((d) => (d && d.id === event.productId ? rebaseOnGeneration(d, event.before, event.after) : d))
      }),
    [subscribe],
  )

  function update(next: Product) {
    dirtyRef.current = true
    setDraft(next)
  }

  return { draft, draftRef, update, saving, saveError }
}
