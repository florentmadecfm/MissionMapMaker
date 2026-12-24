import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { stepDef } from '../products/journey'
import { findTerm, searchGlossary } from './glossary'

// Ouvre le panneau du glossaire, sur un terme si donné.
const GlossaryContext = createContext<((term?: string) => void) | null>(null)

export function GlossaryProvider({ open, children }: { open: (term?: string) => void; children: ReactNode }) {
  return <GlossaryContext.Provider value={open}>{children}</GlossaryContext.Provider>
}

export const useOpenGlossary = () => useContext(GlossaryContext)

// Terme du vocabulaire CONOPS dans un texte : souligné en pointillé, sa
// définition au survol ; un clic ouvre le glossaire sur lui. `name` quand
// le texte affiché n'est pas le terme lui-même (« la Cible » → Cible).
export function Term({ name, children }: { name?: string; children: string }) {
  const open = useOpenGlossary()
  const entry = findTerm(name ?? children)
  if (!entry) return <>{children}</>
  if (!open) {
    return (
      <span className="glossary-term" title={entry.definition}>
        {children}
      </span>
    )
  }
  return (
    <button type="button" className="glossary-term" title={entry.definition} onClick={() => open(entry.term)}>
      {children}
    </button>
  )
}

// Panneau « Glossaire » : toutes les notions, filtrables, chacune avec
// l'étape du parcours où elle se travaille.
export function GlossaryPanel({ focus, onClose }: { focus?: string; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const list = searchGlossary(query)
  const focusRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: 'center' })
  }, [focus])
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal glossary-modal" role="dialog" aria-label="Glossaire" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Glossaire</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>
        <input
          className="glossary-search"
          type="search"
          aria-label="Chercher dans le glossaire"
          placeholder="Chercher un terme (Cible, SSS, scénario…)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <dl className="glossary-list">
          {list.length === 0 && <p className="placeholder">Aucun terme ne correspond à « {query} ».</p>}
          {list.map((e) => (
            <div
              key={e.term}
              className={`glossary-entry${e.term === focus ? ' focused' : ''}`}
              data-term={e.term}
              ref={e.term === focus ? (el) => void (focusRef.current = el) : undefined}
            >
              <dt>
                {e.term}
                {e.aliases && e.aliases.length > 0 && <span className="glossary-aliases"> — aussi : {e.aliases.join(', ')}</span>}
              </dt>
              <dd>
                {e.definition}
                {e.step && <span className="glossary-step"> Étape {stepDef(e.step).number}, {stepDef(e.step).label}.</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
