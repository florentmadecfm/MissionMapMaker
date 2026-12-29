import { useState } from 'react'
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea'
import { INTERVIEW_QUESTIONS, answeredCount, interviewBrief, interviewReady, loadInterview, saveInterview, type InterviewAnswers } from './interview'

// Lot G5 : mener l'entretien avec l'exploitant — dix questions, ses
// réponses notées au fil de l'eau (gardées dans le navigateur), puis l'IA
// prépare le CONOPS à partir du compte rendu.
export function InterviewPanel({ productId, onSubmit }: { productId: string; onSubmit: (brief: string) => void }) {
  const [state, setState] = useState(() => loadInterview(productId))
  const update = (next: { answers: InterviewAnswers; interviewee: string }) => {
    setState(next)
    saveInterview(productId, next)
  }
  const answered = answeredCount(state.answers)
  return (
    <div className="ai-interview" role="region" aria-label="Entretien avec l’exploitant">
      <p className="conops-hint">
        Posez ces questions à l’exploitant (ou à son représentant), notez ses réponses avec ses mots : l’IA en tire ensuite le cadrage, les
        missions et le reste. Les réponses sont gardées dans ce navigateur : l’entretien peut se mener en plusieurs fois.
      </p>
      <label className="ai-interview-who">
        <span>Personne interrogée</span>
        <input
          aria-label="Personne interrogée"
          placeholder="Ex. chef de salle, centre de traitement de l’alerte"
          value={state.interviewee}
          onChange={(e) => update({ ...state, interviewee: e.target.value })}
        />
      </label>
      <ol className="ai-interview-questions">
        {INTERVIEW_QUESTIONS.map((q) => (
          <li key={q.id} data-question={q.id}>
            <strong>{q.question}</strong>
            <span className="conops-hint"> {q.hint}</span>
            <AutoGrowTextarea
              aria-label={q.question}
              value={state.answers[q.id] ?? ''}
              onChange={(e) => update({ ...state, answers: { ...state.answers, [q.id]: e.target.value } })}
            />
          </li>
        ))}
      </ol>
      <div className="ai-brief-actions">
        <span className="conops-hint">
          {answered} / {INTERVIEW_QUESTIONS.length} réponses
          {!interviewReady(state.answers) && ' — la mission racontée (question 2) et deux autres réponses suffisent pour commencer'}
        </span>
        <button type="button" className="btn-primary" disabled={!interviewReady(state.answers)} onClick={() => onSubmit(interviewBrief(state.answers, state.interviewee))}>
          ✨ Préparer le CONOPS à partir de l’entretien
        </button>
      </div>
    </div>
  )
}
