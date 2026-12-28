// Glossaire de l'application (lot C de l'audit : le vocabulaire CONOPS est
// dense — OpsCon, Cible, SSS, V&V… — et n'était expliqué nulle part). Une
// seule source pour le panneau « Glossaire », les termes cliquables du
// parcours (<Term>) et l'annexe « Glossaire » du document (lot D).
// `step` : étape du parcours où la notion se travaille.

import type { JourneyStep } from '../products/journey'

export interface GlossaryEntry {
  term: string
  // Autres façons de l'écrire, pour retrouver l'entrée (<Term name="…">).
  aliases?: string[]
  definition: string
  // Lot F (audit : l'annexe D parlait de l'outil — « parcours en 6 étapes »,
  // « partagée par nom », « alimente le §2 ») : la définition telle que le
  // LECTEUR du document en a besoin, quand celle de l'aide parle de l'outil.
  doc?: string
  step?: JourneyStep
}

export const GLOSSARY: GlossaryEntry[] = [
  {
    term: 'CONOPS',
    aliases: ['concept d’emploi', 'concept d’opérations'],
    definition:
      'Concept d’opérations : document qui décrit, du point de vue de ceux qui l’utiliseront, comment un système sera employé — le problème, la situation actuelle, le concept proposé, les scénarios, les impacts. Il se valide avec l’exploitant avant d’écrire les exigences.',
  },
  {
    term: 'OpsCon',
    definition:
      'Concept opérationnel au sens de l’ISO/IEC/IEEE 29148 : le CONOPS d’UN système (ici, le produit), par opposition au ConOps de toute une organisation. C’est le niveau de cet outil.',
    doc: 'Concept opérationnel au sens de l’ISO/IEC/IEEE 29148 : le concept d’opérations d’UN système (ici, le produit), par opposition à celui de toute une organisation.',
  },
  {
    term: 'Produit',
    definition: 'Le système dont on écrit le CONOPS. Un produit = un CONOPS = un parcours en 6 étapes ; il sert une ou plusieurs missions.',
    doc: 'Le système dont ce document décrit l’emploi ; il sert une ou plusieurs missions.',
    step: 'cadrer',
  },
  {
    term: 'Mission',
    definition:
      'Une façon d’employer le produit, de bout en bout (ex. « traiter un appel d’urgence »). Chaque mission a sa carte : les personas en couloirs, les phases en colonnes, les activités au croisement.',
    doc: 'Une façon d’employer le produit, de bout en bout (ex. « traiter un appel d’urgence ») : qui y intervient, à quelles phases, pour faire quoi.',
    step: 'cartographier',
  },
  {
    term: 'Carte',
    aliases: ['mission map', 'diagramme'],
    definition: 'Représentation d’une mission : qui fait quoi (activités), à quelle phase, et ce qu’ils échangent (interactions). Elle existe en deux états : Actuel et Cible.',
    doc: 'Schéma d’une mission : qui fait quoi (activités), à quelle phase, et ce que les acteurs s’échangent. Le document la montre dans son état actuel (§2) et avec le produit (§5).',
    step: 'cartographier',
  },
  {
    term: 'Actuel',
    aliases: ['état actuel', 'situation actuelle'],
    definition: 'La mission telle qu’elle se déroule aujourd’hui, sans le produit — avec ses irritants. Elle alimente le §2 du document.',
    doc: 'La mission telle qu’elle se déroule aujourd’hui, sans le produit, avec ses irritants (§2).',
    step: 'cartographier',
  },
  {
    term: 'Cible',
    aliases: ['état cible', 'variante Cible'],
    definition:
      'La mission telle qu’elle se déroulera avec le produit. Créée par copie de l’Actuel puis modifiée ; les scénarios s’y déroulent et les exigences s’y rattachent.',
    doc: 'La mission telle qu’elle se déroulera avec le produit (§5) ; les scénarios opérationnels s’y déroulent.',
    step: 'cartographier',
  },
  {
    term: 'Persona',
    aliases: ['acteur'],
    definition:
      'Une personne (ou un système, si son type est « système ») qui joue un rôle dans la mission. Sa fiche (à propos, objectifs, frustrations) est partagée par nom entre toutes les missions.',
    doc: 'Un acteur de la mission : une personne, ou un système, qui y joue un rôle (§3).',
    step: 'cartographier',
  },
  {
    term: 'Phase',
    definition: 'Une étape de la mission (colonne de la carte), avec si besoin sa durée typique et la satisfaction observée.',
    doc: 'Une étape de la mission, avec si besoin sa durée typique et la satisfaction observée.',
    step: 'cartographier',
  },
  {
    term: 'Activité',
    definition: 'Ce qu’un persona fait à une phase donnée — l’entité pivot : les scénarios la parcourent et les exigences (SSS) s’y rattachent.',
    doc: 'Ce qu’un acteur fait à une phase donnée de la mission ; les scénarios s’y déroulent et les exigences s’y rattachent.',
    step: 'cartographier',
  },
  {
    term: 'Interaction',
    definition: 'Un échange entre deux activités (information, objet, déclencheur), éventuellement conditionnel (alternative).',
    step: 'cartographier',
  },
  {
    term: 'Irritant',
    aliases: ['point de friction'],
    definition: 'Ce qui gêne aujourd’hui (attente, ressaisie, erreur…), relevé sur l’Actuel : la raison d’être du changement.',
    step: 'cartographier',
  },
  {
    term: 'Version du produit',
    aliases: ['version'],
    definition: 'Une livraison du produit (V1, V2…). Chaque activité de la Cible dit à partir de quelle version le produit la prend en charge, ou si elle est « Hors produit ».',
    doc: 'Une livraison du produit (V1, V2…). Le document dit, pour chaque activité, à partir de quelle version le produit la prend en charge.',
    step: 'cartographier',
  },
  {
    term: 'Hors produit',
    definition: 'Activité de la Cible que le produit ne prend pas en charge (faite à la main ou par un autre système) : elle délimite le périmètre.',
    step: 'cartographier',
  },
  {
    term: 'Hypothèse',
    definition:
      'Ce que le concept tient pour vrai sans l’avoir prouvé, avec le risque s’il est faux, le moyen de le vérifier et, si possible, un scénario de rechange. Une hypothèse « tombée » remet le CONOPS en cause.',
    step: 'cadrer',
  },
  {
    term: 'Scénario opérationnel',
    aliases: ['scénario', 'SCN'],
    definition:
      'Un récit court et concret (SCN-001…) de ce qui se passe sur la Cible d’une mission : déclencheur, étapes, point de décision, résultat, critère de succès. 5 à 10 suffisent.',
    doc: 'Un récit court et concret (SCN-001…) de ce qui se passe avec le produit : déclencheur, étapes, point de décision, résultat, critère de succès (§6).',
    step: 'scenariser',
  },
  {
    term: 'Famille de scénario',
    aliases: ['famille'],
    definition: 'Nominal (cas courant), charge (pic d’activité), exception (cas hors norme), panne (mode dégradé), maintenance.',
    step: 'scenariser',
  },
  {
    term: 'Grille de couverture',
    aliases: ['couverture'],
    definition: 'Tableau mission × famille de scénario : chaque mission devrait avoir au moins un nominal et une exception ou une panne.',
    doc: 'Tableau mission × famille de scénario : chaque mission a au moins un scénario nominal et une exception ou une panne.',
    step: 'scenariser',
  },
  {
    term: 'Point de décision',
    definition: 'Le moment d’un scénario où quelqu’un tranche : qui décide, quand, avec quelle information. Il révèle le partage des décisions entre personnes et système.',
    step: 'scenariser',
  },
  {
    term: 'Besoin révélé',
    definition: 'Ce qu’un scénario fait apparaître comme nécessaire ; il devient une exigence (SSS) à l’étape 6.',
    doc: 'Ce qu’un scénario fait apparaître comme nécessaire ; il devient une exigence du produit (SSS).',
    step: 'scenariser',
  },
  {
    term: 'Revue contradictoire',
    aliases: ['équipe rouge', 'objection'],
    definition:
      'On attaque le concept pour le tester : chaque objection (OBJ-001…) se tranche — retenue (le concept change), acceptée comme risque, ou écartée avec sa raison.',
    step: 'eprouver',
  },
  {
    term: 'Option écartée',
    definition: 'Un scénario ou une alternative envisagés puis abandonnés, gardés avec la raison : on sait pourquoi on n’a pas fait autrement (annexe B).',
    step: 'scenariser',
  },
  {
    term: 'Exploitant',
    definition: 'Celui qui emploiera le produit au quotidien (ou son représentant). C’est lui qui valide le CONOPS.',
    step: 'rediger',
  },
  {
    term: 'MOA',
    aliases: ['maîtrise d’ouvrage'],
    definition: 'Maîtrise d’ouvrage : celui qui exprime le besoin et porte le projet.',
  },
  {
    term: 'Maîtrise d’œuvre',
    aliases: ['MOE (maîtrise d’œuvre)'],
    definition: 'Celui qui conçoit et réalise le produit. À ne pas confondre avec les « mesures d’efficacité » (MOE en anglais).',
  },
  {
    term: 'Mesure d’efficacité',
    aliases: ['MOE', 'KPI'],
    definition: 'Indicateur (KPI) qui dit si le produit atteint son but, avec une valeur de départ et une cible (§9 du document).',
    step: 'cadrer',
  },
  {
    term: 'SSS',
    aliases: ['exigence', 'spécification'],
    definition: 'Spécification système (System/Subsystem Specification) : une exigence du produit, typée selon INCOSE, tracée vers les activités Cible qui la justifient.',
    step: 'exiger',
  },
  {
    term: 'User Story',
    aliases: ['Gherkin'],
    definition: 'Récit « En tant que… je veux… afin de… », avec des scénarios Gherkin (Étant donné / Quand / Alors) et des critères d’acceptation, dérivé d’une SSS.',
    step: 'exiger',
  },
  {
    term: 'V&V',
    aliases: ['test', 'vérification et validation'],
    definition: 'Vérification (le produit est-il conforme à ses exigences ?) et validation (répond-il au besoin ?) : les scénarios de test de l’étape 6, exportables vers Robot Framework.',
    doc: 'Vérification (le produit est-il conforme à ses exigences ?) et validation (répond-il au besoin ?), par des scénarios de test.',
    step: 'exiger',
  },
  {
    term: 'Traçabilité',
    definition: 'Le fil qui relie un scénario, une activité Cible, une SSS, une User Story et un test : on sait pourquoi chaque exigence existe et comment elle est vérifiée.',
    step: 'exiger',
  },
  {
    term: 'Version figée',
    aliases: ['version validée'],
    definition: 'Copie du CONOPS prise à sa validation par l’exploitant, pour une version du produit ; l’outil signale ensuite ce qui a changé depuis.',
    doc: 'Copie du document prise à sa validation par l’exploitant, pour une version du produit ; elle sert de référence pour voir ce qui a changé depuis.',
    step: 'rediger',
  },
]

const normalize = (s: string) => s.toLocaleLowerCase('fr').replace(/[’']/g, "'").trim()

// Entrée par son terme ou un de ses alias (casse et apostrophes ignorées).
export function findTerm(name: string): GlossaryEntry | undefined {
  const n = normalize(name)
  return GLOSSARY.find((e) => normalize(e.term) === n || (e.aliases ?? []).some((a) => normalize(a) === n))
}

// Entrées dont le terme, un alias ou la définition contient le texte.
export function searchGlossary(query: string): GlossaryEntry[] {
  const q = normalize(query)
  if (!q) return GLOSSARY
  return GLOSSARY.filter((e) => [e.term, ...(e.aliases ?? []), e.definition].some((s) => normalize(s).includes(q)))
}
