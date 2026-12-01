import { AutoGrowTextarea } from './AutoGrowTextarea'

// Zone de texte éditant une LISTE (une entrée par ligne) : étapes Gherkin,
// critères d'acceptation. Les lignes vides sont conservées pendant la
// frappe — sinon la touche Entrée, qui crée justement une ligne vide,
// serait aussitôt annulée — puis retirées à la sortie du champ.
interface Props {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  className?: string
  'aria-label'?: string
}

export function LinesTextarea({ value, onChange, placeholder, className, 'aria-label': ariaLabel }: Props) {
  const text = value.join('\n')
  return (
    <AutoGrowTextarea
      className={className}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={text}
      onChange={(e) => onChange(e.target.value.split('\n'))}
      onBlur={() => {
        const cleaned = value.map((line) => line.trim()).filter(Boolean)
        if (cleaned.length !== value.length || cleaned.some((line, i) => line !== value[i])) onChange(cleaned)
      }}
    />
  )
}
