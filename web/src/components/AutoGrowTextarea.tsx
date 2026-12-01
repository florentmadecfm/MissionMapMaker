import { type TextareaHTMLAttributes, useLayoutEffect, useRef } from 'react'

// Zone de texte dont la hauteur suit son contenu : le texte entier reste
// visible, sans barre de défilement interne ni poignée de redimensionnement
// (demande utilisateur : la description d'une SSS doit être lisible en
// entier). Recalculée à chaque changement de valeur ET de largeur (le
// retour à la ligne dépend de la largeur disponible).
export function AutoGrowTextarea({ style, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = 'auto'
      // offsetHeight - clientHeight : épaisseur des bordures (box-sizing:
      // border-box), que scrollHeight n'inclut pas.
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    let lastWidth = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth
        fit()
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [props.value])

  return <textarea ref={ref} rows={1} {...props} style={{ ...style, overflow: 'hidden', resize: 'none' }} />
}
