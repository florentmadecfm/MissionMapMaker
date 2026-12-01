// Puce d'un élément de traçabilité (SSS, User Story, test V&V), même code
// couleur partout : mission map (fiche d'activité, vue par persona) comme
// vue produit. Cliquable quand `onOpen` est fourni — ouvre l'élément là
// où il s'édite (sous-onglet de "Spécification et VV" du produit), sinon
// simple étiquette.
interface Props {
  kind: 'spec' | 'story' | 'test'
  code: string
  // Texte complet (exigence, titre…) en info-bulle.
  title?: string
  onOpen?: () => void
  // Verbe de l'info-bulle quand la puce est cliquable.
  actionLabel?: string
}

const CLASS_BY_KIND = { spec: 'spec-chip', story: 'us-chip', test: 'test-chip' } as const

export function TraceChip({ kind, code, title, onOpen, actionLabel = 'Ouvrir dans le produit' }: Props) {
  const className = CLASS_BY_KIND[kind]
  if (!onOpen) {
    return (
      <span className={className} title={title}>
        {code}
      </span>
    )
  }
  return (
    <button
      type="button"
      className={`${className} chip-link`}
      title={title ? `${title}\n— ${actionLabel}` : actionLabel}
      onClick={onOpen}
    >
      {code}
    </button>
  )
}
