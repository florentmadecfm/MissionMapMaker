import { useCallback, useEffect, useState } from 'react'
import type { SpecVVItemKind } from './traceability'

// La matrice de traçabilité a été retirée (demande utilisateur) : relier
// une activité se fait depuis la carte de la spécification.
export type SubTab = SpecVVItemKind

// Sous-onglets de "Spécification et VV" (produit) et de l'onglet de mission
// du même nom, et navigation par les puces SSS/User Story/test (liens
// croisés) : bascule sur le sous-onglet de l'élément, puis le fait défiler
// au centre et le met brièvement en surbrillance. L'effet s'exécute après
// le rendu du nouveau sous-onglet, donc l'élément (data-trace-id) existe
// déjà ; nonce : recliquer la même puce relance la surbrillance.
// forcedSubTab / forcedFocusId : sous-onglet et élément imposés de
// l'extérieur (visite guidée, puce cliquée dans la mission map).
export function useTraceFocus(forcedSubTab?: SubTab, forcedFocusId?: string) {
  const [subTab, setSubTab] = useState<SubTab>('specifications')
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)

  useEffect(() => {
    if (forcedSubTab) setSubTab(forcedSubTab)
  }, [forcedSubTab])

  const navigate = useCallback((tab: SpecVVItemKind, id: string) => {
    setSubTab(tab)
    setFocus({ id, nonce: Date.now() })
  }, [])

  useEffect(() => {
    if (forcedFocusId && forcedSubTab) navigate(forcedSubTab, forcedFocusId)
    // Une seule fois par élément demandé, pas à chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forcedFocusId])

  useEffect(() => {
    if (!focus) return
    const el = document.querySelector<HTMLElement>(`[data-trace-id="${CSS.escape(focus.id)}"]`)
    if (!el) return
    el.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    el.classList.add('focus-flash')
    const timer = window.setTimeout(() => el.classList.remove('focus-flash'), 1800)
    return () => {
      window.clearTimeout(timer)
      el.classList.remove('focus-flash')
    }
  }, [focus])

  return { subTab, setSubTab, navigate }
}
