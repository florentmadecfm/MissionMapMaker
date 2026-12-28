import { beforeEach, describe, expect, it } from 'vitest'
import { INTERVIEW_QUESTIONS, answeredCount, interviewBrief, interviewReady, loadInterview, saveInterview } from './interview'

// Lot G5 : l'entretien avec l'exploitant compose un compte rendu, lu par
// l'IA comme un brief.
describe('entretien avec l’exploitant', () => {
  beforeEach(() => localStorage.clear())

  it('dix questions, chacune avec sa consigne, identifiants uniques', () => {
    expect(INTERVIEW_QUESTIONS).toHaveLength(10)
    expect(new Set(INTERVIEW_QUESTIONS.map((q) => q.id)).size).toBe(10)
    expect(INTERVIEW_QUESTIONS.every((q) => q.question.includes('?') && q.hint.length > 0)).toBe(true)
  })

  it('prêt dès que la mission est racontée et deux autres réponses données', () => {
    expect(interviewReady({ role: 'Chef de salle', irritants: 'Transferts', success: 'Moins de 2 min' })).toBe(false)
    expect(interviewReady({ mission: 'On décroche puis on transfère.', irritants: '   ' })).toBe(false)
    const ready = { mission: 'On décroche puis on transfère.', irritants: '3 transferts sur 10', role: 'Chef de salle' }
    expect([answeredCount(ready), interviewReady(ready)]).toEqual([3, true])
  })

  it('compose le compte rendu : questions posées et réponses, dans l’ordre de l’entretien, sans les questions vides', () => {
    const brief = interviewBrief({ irritants: ' 3 transferts sur 10 ', mission: 'On décroche puis on transfère.', success: '' }, 'chef de salle')
    expect(brief).toBe(
      [
        'Compte rendu d’entretien avec l’exploitant (chef de salle).',
        '### Quelle mission voulez-vous améliorer ? Racontez-la de bout en bout, telle qu’elle se passe aujourd’hui.\nOn décroche puis on transfère.',
        '### Qu’est-ce qui coince aujourd’hui ?\n3 transferts sur 10',
      ].join('\n\n'),
    )
  })

  it('garde les réponses par produit, dans le navigateur', () => {
    saveInterview('p1', { answers: { mission: 'Racontée' }, interviewee: 'Alex' })
    expect(loadInterview('p1')).toEqual({ answers: { mission: 'Racontée' }, interviewee: 'Alex' })
    expect(loadInterview('p2')).toEqual({ answers: {}, interviewee: '' })
    localStorage.setItem('mmm-interview-p3', '{pas du json')
    expect(loadInterview('p3')).toEqual({ answers: {}, interviewee: '' })
  })
})
