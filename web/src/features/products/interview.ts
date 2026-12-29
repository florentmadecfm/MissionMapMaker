// Lot G5 de l'audit « simplifier, automatiser, favoriser l'IA » : le
// CONOPS se fait en atelier avec l'exploitant plutôt qu'en rédaction
// solitaire. Dix questions à lui poser, dans l'ordre d'un entretien ; ses
// réponses composent un compte rendu, lu par l'IA comme un brief (G3).

export interface InterviewQuestion {
  id: string
  question: string
  // Ce que la réponse doit contenir, pour l'animateur.
  hint: string
}

export const INTERVIEW_QUESTIONS: InterviewQuestion[] = [
  { id: 'role', question: 'Quel est votre rôle dans l’opération ?', hint: 'Fonction, équipe, ce dont vous êtes responsable au quotidien.' },
  {
    id: 'mission',
    question: 'Quelle mission voulez-vous améliorer ? Racontez-la de bout en bout, telle qu’elle se passe aujourd’hui.',
    hint: 'Du déclenchement à la fin : les étapes dans l’ordre, ce que chacun fait et transmet à qui.',
  },
  { id: 'actors', question: 'Qui intervient, et que fait chacun ?', hint: 'Les rôles (pas les personnes), y compris les systèmes et les services extérieurs.' },
  { id: 'irritants', question: 'Qu’est-ce qui coince aujourd’hui ?', hint: 'Attentes, ressaisies, erreurs, transferts — avec des chiffres quand vous en avez.' },
  { id: 'exceptions', question: 'Que se passe-t-il quand cela se passe mal ?', hint: 'Panne, pic d’activité, cas hors norme, maintenance : qui fait quoi alors.' },
  {
    id: 'change',
    question: 'Qu’est-ce que le futur produit devrait changer pour vous ? Et que ne doit-il surtout pas faire ?',
    hint: 'Ce qui doit disparaître, ce qui doit devenir possible ; les limites à ne pas franchir.',
  },
  { id: 'constraints', question: 'Quelles contraintes s’imposent ?', hint: 'Réglementation, sécurité, horaires, lieux, budget, délais, compétences disponibles.' },
  { id: 'success', question: 'Comment saura-t-on que c’est réussi ?', hint: 'Des mesures chiffrées : délais, taux, volumes — aujourd’hui et visés.' },
  { id: 'priorities', question: 'Qu’est-ce qui doit changer d’abord ?', hint: 'Ce qui apporte le plus, le plus vite — et ce qui peut attendre.' },
  { id: 'assumptions', question: 'Que tenez-vous pour acquis, et qu’il faudrait vérifier ?', hint: 'Ce qu’on suppose des utilisateurs, des systèmes, de l’organisation.' },
]

export type InterviewAnswers = Record<string, string>

export const answeredCount = (answers: InterviewAnswers) => INTERVIEW_QUESTIONS.filter((q) => answers[q.id]?.trim()).length

// Assez pour un premier jet : la mission racontée, et deux autres réponses.
export const interviewReady = (answers: InterviewAnswers) => Boolean(answers.mission?.trim()) && answeredCount(answers) >= 3

// Le compte rendu envoyé à l'IA : chaque question posée, suivie de la
// réponse ; les questions sans réponse sont omises.
export function interviewBrief(answers: InterviewAnswers, interviewee?: string): string {
  const parts = INTERVIEW_QUESTIONS.filter((q) => answers[q.id]?.trim()).map((q) => `### ${q.question}\n${answers[q.id].trim()}`)
  const who = interviewee?.trim() ? ` (${interviewee.trim()})` : ''
  return [`Compte rendu d’entretien avec l’exploitant${who}.`, ...parts].join('\n\n')
}

// Les réponses sont gardées dans le navigateur, produit par produit :
// un entretien se mène en plusieurs fois.
const KEY = (productId: string) => `mmm-interview-${productId}`

export function loadInterview(productId: string): { answers: InterviewAnswers; interviewee: string } {
  try {
    const raw = localStorage.getItem(KEY(productId))
    const parsed = raw ? (JSON.parse(raw) as { answers?: InterviewAnswers; interviewee?: string }) : {}
    return { answers: parsed.answers ?? {}, interviewee: parsed.interviewee ?? '' }
  } catch {
    return { answers: {}, interviewee: '' }
  }
}

export function saveInterview(productId: string, value: { answers: InterviewAnswers; interviewee: string }): void {
  try {
    localStorage.setItem(KEY(productId), JSON.stringify(value))
  } catch {
    // Stockage indisponible : l'entretien vaut pour cette page.
  }
}
