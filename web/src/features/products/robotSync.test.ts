import { describe, expect, it } from 'vitest'
import type { RobotSyncReport } from '../../api/types'
import { describeRobotSync } from './robotSync'

const base: RobotSyncReport = {
  dir: '/home/qa/robot/pulse',
  createdDir: false,
  created: null,
  updated: null,
  unchanged: null,
  deleted: null,
  skipped: null,
  resource: 'resources/resto.resource',
  keywordsAdded: null,
  keywordsTotal: 0,
  emptySpecs: null,
}

describe('describeRobotSync', () => {
  it('résume un premier envoi', () => {
    const { summary, details } = describeRobotSync({
      ...base,
      createdDir: true,
      created: ['__init__.robot', 'SSS-001.robot'],
      keywordsAdded: ['Valider', 'Vérifier que le ticket sort'],
      keywordsTotal: 2,
    })
    expect(summary).toBe(
      'Envoyé dans /home/qa/robot/pulse (dossier créé) : 2 suites créées ; 2 nouveaux mots-clés à implémenter ajoutés à resources/resto.resource — 2 mots-clés utilisés par les tests.',
    )
    expect(details).toEqual(['À implémenter : Valider ; Vérifier que le ticket sort.'])
  })

  it('signale ce qui demande une action, sans nouveau mot-clé', () => {
    const { summary, details } = describeRobotSync({
      ...base,
      updated: ['SSS-001.robot'],
      unchanged: ['__init__.robot'],
      deleted: ['SSS-002.robot'],
      skipped: [{ path: 'SSS-003.robot', reason: 'fichier sans la mention' }],
      emptySpecs: ['SSS-004'],
      keywordsTotal: 1,
    })
    expect(summary).toBe(
      'Envoyé dans /home/qa/robot/pulse : 1 mise à jour, 1 inchangée, 1 obsolète supprimée ; aucun nouveau mot-clé (resources/resto.resource inchangé) — 1 mot-clé utilisé par les tests.',
    )
    expect(details).toEqual(['SSS-003.robot non modifié : fichier sans la mention.', 'Sans test ni scénario, donc sans suite : SSS-004.'])
  })

  it('abrège une longue liste de mots-clés', () => {
    const { details } = describeRobotSync({ ...base, keywordsAdded: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], keywordsTotal: 7 })
    expect(details).toEqual(['À implémenter : a ; b ; c ; d ; e (et 2 autres).'])
  })
})
