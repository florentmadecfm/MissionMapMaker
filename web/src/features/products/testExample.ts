import type { Product } from '../../api/types'

// Aide de test (lot I6) : l'exemple 112 est désormais complet ; les tests
// qui portent sur un CONOPS encore en rédaction (premier jet par l'IA,
// contrôles en échec, sigles à définir) partent de sa version « non
// rédigée », sans les champs que l'équipe écrit elle-même.
const WRITTEN = [
  'changeReasons',
  'changePriorities',
  'changesNotRetained',
  'conceptOverview',
  'deployment',
  'training',
  'maintenance',
  'retirement',
  'organizationalImpacts',
  'transitionImpacts',
  'advantages',
  'disadvantages',
  'alternatives',
  'glossary',
  'references',
] as const

export const unwritten = (p: Product): Product => ({ ...p, conops: { ...p.conops, ...Object.fromEntries(WRITTEN.map((k) => [k, undefined])) } })
