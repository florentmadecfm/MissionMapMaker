import type { Activity, Actor, ConopsScenario, Interaction, Phase, Product, Project, ProjectVariant } from '../../api/types'

// Second produit d'exemple (lot C de l'audit) : un cas classique de
// CONOPS, plus proche des usages réels que le restaurant de la visite
// guidée — un centre de traitement des appels d'urgence (112). Chargé à la
// demande (Options › « Charger l'exemple… »), ENREGISTRÉ comme un produit
// ordinaire : on peut l'explorer, le modifier, le supprimer.
// Les builders sont purs (testés) ; loadEmergencyExample les enregistre.

export const EXAMPLE_PRODUCT_NAME = 'Exemple — Centre d’appels d’urgence 112'
export const EXAMPLE_MISSION_NAME = 'Traiter un appel d’urgence'

const V1 = 'v1-prise-unifiee'
const V2 = 'v2-localisation'
const OUT = 'out-of-product'

const actor = (id: string, name: string, color: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  name,
  color,
  description: '',
  subLanes: 0,
  backstage: false,
  about: '',
  bio: '',
  goals: [],
  painPoints: [],
  ...extra,
})

const ACTORS: Actor[] = [
  actor('a-appelant', 'Appelant', '#dc2626', {
    about: 'Témoin ou victime, souvent stressé, parfois sans savoir où il se trouve.',
    goals: [{ id: 'g-appelant', text: 'Être secouru vite sans avoir à se répéter' }],
  }),
  actor('a-operateur', 'Opérateur de prise d’appel', '#2563eb', {
    about: 'Décroche, qualifie l’urgence et crée la fiche d’intervention.',
    painPoints: [{ id: 'f-operateur', text: 'Ressaisir les mêmes informations à chaque transfert' }],
  }),
  actor('a-chef', 'Chef de salle', '#7c3aed', { about: 'Arbitre l’engagement des moyens et les priorités en période de pic.' }),
  actor('a-loc', 'Service de localisation', '#0891b2', { kind: 'system', about: 'Fournit la position du téléphone de l’appelant (AML).' }),
  actor('a-moyens', 'Moyens de secours', '#16a34a', { about: 'Équipes engagées sur le terrain (pompiers, SAMU, police).' }),
]

const PHASES: Phase[] = [
  { id: 'ph-decroche', name: 'Décroché', order: 0, subColumns: 0, icon: '📞', kpiLinks: ['k-decroche'], duration: '25 s', satisfactionScore: 2 },
  { id: 'ph-qualif', name: 'Qualification', order: 1, subColumns: 0, icon: '❓', kpiLinks: ['k-transferts'], duration: '90 s' },
  { id: 'ph-loc', name: 'Localisation', order: 2, subColumns: 0, icon: '📍', kpiLinks: [], duration: '60 s', satisfactionScore: 1 },
  { id: 'ph-engagement', name: 'Engagement des moyens', order: 3, subColumns: 0, icon: '🚒', kpiLinks: ['k-alerte'], duration: '2 min' },
]

const activity = (id: string, name: string, actorId: string, phaseId: string, order: number, extra: Partial<Activity> = {}): Activity => ({
  id,
  name,
  actorId,
  phaseId,
  order,
  column: 0,
  subRow: 0,
  offsetX: 0,
  offsetY: 0,
  description: '',
  userStories: [],
  traceLinks: [],
  painPoints: [],
  kpiLinks: [],
  ...extra,
})

const interaction = (id: string, from: string, to: string, information: string, condition?: string): Interaction =>
  ({ id, fromActivityId: from, toActivityId: to, information, ...(condition ? { condition } : {}) }) as Interaction

// Mission complète : Actuel (transferts, adresse demandée oralement) et
// Cible (prise d'appel unifiée en V1, localisation automatique en V2).
export function emergencyMission(): Pick<Project, 'actors' | 'phases' | 'activities' | 'interactions' | 'target'> {
  const current = [
    activity('c-appeler', 'Composer le 18, 15 ou 17', 'a-appelant', 'ph-decroche', 0),
    activity('c-decrocher', 'Décrocher', 'a-operateur', 'ph-decroche', 1, {
      painPoints: [{ id: 'pp-attente', text: 'Attente de 25 s en moyenne avant décroché aux heures de pointe' }],
    }),
    activity('c-qualifier', 'Qualifier l’urgence (questions libres)', 'a-operateur', 'ph-qualif', 0),
    activity('c-transferer', 'Transférer au service compétent', 'a-operateur', 'ph-qualif', 1, {
      painPoints: [{ id: 'pp-transfert', text: '3 appels sur 10 transférés plus d’une fois ; l’appelant se répète' }],
    }),
    activity('c-adresse', 'Demander l’adresse oralement', 'a-operateur', 'ph-loc', 0, {
      painPoints: [{ id: 'pp-adresse', text: 'Adresse imprécise ou inconnue de l’appelant' }],
    }),
    activity('c-engager', 'Engager les moyens', 'a-chef', 'ph-engagement', 0),
    activity('c-partir', 'Partir en intervention', 'a-moyens', 'ph-engagement', 1),
  ]
  const target = [
    activity('t-appeler', 'Composer le 112', 'a-appelant', 'ph-decroche', 0, { productVersionId: OUT }),
    activity('t-decrocher', 'Décrocher (file d’appels unique)', 'a-operateur', 'ph-decroche', 1, { productVersionId: V1 }),
    activity('t-qualifier', 'Qualifier avec le questionnaire commun', 'a-operateur', 'ph-qualif', 0, { productVersionId: V1 }),
    // Lot K1 : la position vient du service AML des opérateurs de téléphonie,
    // un système externe — hors produit, il est un système voisin (§4).
    activity('t-localiser', 'Localiser le téléphone automatiquement', 'a-loc', 'ph-loc', 0, { productVersionId: OUT }),
    activity('t-confirmer', 'Confirmer la position avec l’appelant', 'a-operateur', 'ph-loc', 1, { productVersionId: V2 }),
    activity('t-fiche', 'Partager la fiche sans ressaisie', 'a-operateur', 'ph-engagement', 0, { productVersionId: V1 }),
    activity('t-engager', 'Engager les moyens depuis la fiche', 'a-chef', 'ph-engagement', 1, { productVersionId: V1 }),
    activity('t-partir', 'Partir en intervention', 'a-moyens', 'ph-engagement', 2, { productVersionId: OUT }),
  ]
  const targetVariant: ProjectVariant = {
    label: 'Cible',
    actors: ACTORS,
    phases: PHASES.map((p) => ({ ...p, duration: undefined, satisfactionScore: undefined })),
    activities: target,
    interactions: [
      interaction('ti-1', 't-appeler', 't-decrocher', 'Appel'),
      interaction('ti-2', 't-decrocher', 't-qualifier', 'Appel décroché'),
      interaction('ti-3', 't-qualifier', 't-localiser', 'Demande de position'),
      interaction('ti-4', 't-localiser', 't-confirmer', 'Position (précision en mètres)'),
      interaction('ti-5', 't-localiser', 't-confirmer', 'Position indisponible', 'localisation en panne'),
      interaction('ti-6', 't-confirmer', 't-fiche', 'Adresse confirmée'),
      interaction('ti-7', 't-fiche', 't-engager', 'Fiche d’intervention'),
      interaction('ti-8', 't-engager', 't-partir', 'Ordre de départ'),
    ],
  }
  return {
    actors: ACTORS,
    phases: PHASES,
    activities: current,
    interactions: [
      interaction('ci-1', 'c-appeler', 'c-decrocher', 'Appel'),
      interaction('ci-2', 'c-qualifier', 'c-transferer', 'Motif de l’appel'),
      interaction('ci-3', 'c-adresse', 'c-engager', 'Adresse (orale)'),
      interaction('ci-4', 'c-engager', 'c-partir', 'Ordre de départ'),
    ],
    target: targetVariant,
  }
}

const step = (id: string, activityId: string, extra: Partial<ConopsScenario['steps'][number]> = {}) => ({ id, activityId, ...extra })

function scenarios(missionId: string): ConopsScenario[] {
  return [
    {
      id: 'scn-nominal',
      code: 'SCN-001',
      title: 'Un témoin signale un accident sur une route départementale',
      kind: 'nominal',
      missionId,
      rationale: 'Le cas le plus fréquent : un appel mobile, une adresse approximative.',
      trigger: 'Un témoin appelle le 112 depuis le bord de la route.',
      steps: [
        step('s1-1', 't-decrocher'),
        step('s1-2', 't-qualifier'),
        step('s1-3', 't-localiser', { decision: 'system' }),
        step('s1-4', 't-confirmer', { decision: 'shared' }),
        step('s1-5', 't-fiche'),
        step('s1-6', 't-engager', { decision: 'human' }),
      ],
      decisionPoint: { who: 'Chef de salle', what: 'des moyens à engager et de leur priorité', when: 'à la réception de la fiche', information: 'gravité, position confirmée, moyens disponibles' },
      outcome: 'Les moyens partent avec la position exacte, sans que le témoin ait répété son récit.',
      successCriterion: 'Mise en alerte des moyens en moins de 2 minutes après le décroché.',
      needs: [{ id: 'need-loc', text: 'Obtenir la position du téléphone sans la demander à l’appelant', specificationId: 'sss-loc' }],
      specificationIds: ['sss-loc'],
    },
    {
      id: 'scn-charge',
      code: 'SCN-002',
      title: 'Afflux d’appels pour un incendie visible de loin',
      kind: 'load',
      missionId,
      rationale: 'Les pics saturent la file d’appels et masquent les autres urgences.',
      trigger: '100 appels en 10 minutes pour le même incendie.',
      steps: [
        step('s2-1', 't-decrocher'),
        step('s2-2', 't-qualifier', { action: 'Reconnaît un appel déjà traité et le rattache à la fiche existante' }),
        // Lot K1 : le décideur agit à une étape de son scénario.
        step('s2-3', 't-engager', { action: 'Regroupe les appels sur l’événement et garde des opérateurs pour les autres urgences', decision: 'human' }),
      ],
      decisionPoint: { who: 'Chef de salle', what: 'de regrouper les appels sur l’événement', when: 'au 5e appel pour un même lieu', information: 'appels regroupés par position' },
      outcome: 'Les appels redondants sont rattachés ; les autres urgences restent décrochées à temps.',
      successCriterion: 'Délai de décroché des autres appels inférieur à 15 s pendant le pic.',
      needs: [{ id: 'need-regroup', text: 'Regrouper les appels qui portent sur le même événement', specificationId: 'sss-regroup' }],
      specificationIds: ['sss-regroup'],
    },
    {
      id: 'scn-panne',
      code: 'SCN-003',
      title: 'Le service de localisation ne répond plus',
      kind: 'failure',
      missionId,
      rationale: 'Mode dégradé : la V2 ne doit pas rendre l’opérateur dépendant de la localisation.',
      trigger: 'La position n’arrive pas dans les 5 secondes.',
      steps: [step('s3-1', 't-qualifier'), step('s3-2', 't-confirmer', { action: 'Demande l’adresse oralement, comme aujourd’hui' })],
      decisionPoint: { who: 'Opérateur de prise d’appel', what: 'de demander l’adresse oralement', when: 'après 5 s sans position', information: 'alerte « localisation indisponible »' },
      outcome: 'L’appel est traité comme avant la V2, sans délai supplémentaire.',
      successCriterion: 'Aucun appel bloqué en attente de position.',
      needs: [],
      specificationIds: ['sss-loc'],
    },
    {
      id: 'scn-silence',
      code: 'SCN-005',
      title: 'Un appel silencieux : l’appelant ne peut pas parler',
      kind: 'exception',
      missionId,
      rationale: 'Une victime d’agression ou de malaise ne peut pas répondre : son appel ne doit pas passer pour un appel abusif.',
      trigger: 'Un appel arrive et personne ne répond aux questions de l’opérateur.',
      steps: [
        step('s5-1', 't-decrocher'),
        step('s5-2', 't-localiser', { decision: 'system' }),
        step('s5-3', 't-engager', { decision: 'human' }),
      ],
      decisionPoint: { who: 'Chef de salle', what: 's’il faut envoyer une équipe ou rappeler', when: 'après 30 s sans réponse de l’appelant', information: 'position du téléphone et bruits entendus pendant l’appel' },
      outcome: 'Une équipe part vérifier à la position, ou l’opérateur rappelle le numéro et consigne la réponse sur la fiche.',
      successCriterion: 'Aucun appel silencieux clos sans rappel ni vérification sur place.',
      needs: [],
      specificationIds: ['sss-loc'],
    },
    {
      id: 'scn-maj',
      code: 'SCN-006',
      title: 'Mise à jour du questionnaire commun',
      kind: 'maintenance',
      missionId,
      rationale: 'Le questionnaire commun évolue avec les pratiques des trois services ; sa mise à jour ne doit pas arrêter la salle.',
      trigger: 'Les trois services valident une nouvelle version du questionnaire commun.',
      steps: [
        step('s6-0', 't-engager', { action: 'Fixe la bascule sur la nouvelle version à la relève', decision: 'human' }),
        step('s6-1', 't-qualifier', { action: 'Qualifie avec la nouvelle version ; l’ancienne reste consultable' }),
      ],
      decisionPoint: { who: 'Chef de salle', what: 'de basculer sur la nouvelle version', when: 'avant la relève suivante', information: 'version validée par les trois services' },
      outcome: 'La nouvelle version s’applique à la relève, sans interrompre la prise d’appel.',
      successCriterion: 'Aucun appel perdu pendant la bascule, faite en moins de 5 minutes.',
      needs: [{ id: 'need-version', text: 'Changer de version du questionnaire commun sans arrêter la prise d’appel', specificationId: 'sss-version' }],
      specificationIds: ['sss-version'],
    },
    {
      id: 'scn-langue',
      code: 'SCN-004',
      title: 'L’appelant ne parle pas français',
      kind: 'exception',
      missionId,
      trigger: 'Un touriste appelle et répond en anglais.',
      steps: [step('s4-1', 't-qualifier', { action: 'Bascule le questionnaire commun en anglais' })],
      outcome: 'La qualification se fait dans la langue de l’appelant.',
      needs: [],
      specificationIds: [],
      status: 'discarded',
      discardReason: 'Traité par le service d’interprétariat existant ; hors du périmètre de la V1 et de la V2.',
    },
  ]
}

// Produit complet, une fois la mission créée (les scénarios s'y rattachent).
export function emergencyProduct(base: Product, missionId: string): Product {
  return {
    ...base,
    name: EXAMPLE_PRODUCT_NAME,
    visionStatement:
      'Pour les centres de traitement des appels d’urgence qui veulent secourir plus vite, la plateforme 112 unifie la prise d’appel et localise l’appelant — contrairement aux numéros séparés, l’appelant ne se répète jamais.',
    differentiators: ['Une seule file d’appels pour tous les numéros d’urgence', 'Position de l’appelant sans la lui demander'],
    pillars: ['Rapidité de mise en alerte', 'Zéro ressaisie'],
    kpis: [
      {
        id: 'k-decroche',
        name: 'Délai de décroché',
        definition: 'Temps entre la première sonnerie et le décroché, en moyenne sur un mois.',
        unit: 's',
        baseline: '25',
        target: '10',
        pillar: 'Rapidité de mise en alerte',
        // Lot K5 : pour quand, avec quelle version.
        versionId: V1,
        horizon: '6 mois après la mise en service',
      },
      {
        id: 'k-alerte',
        name: 'Délai de mise en alerte des moyens',
        definition: 'Temps entre le décroché et l’ordre de départ des moyens.',
        unit: 'min',
        baseline: '4',
        target: '2',
        pillar: 'Rapidité de mise en alerte',
        versionId: V2,
        horizon: '6 mois après sa mise en service',
      },
      {
        id: 'k-transferts',
        name: 'Appels transférés plus d’une fois',
        definition: 'Part des appels qui changent au moins deux fois d’opérateur avant l’engagement des moyens.',
        unit: '%',
        baseline: '30',
        target: '5',
        pillar: 'Zéro ressaisie',
        versionId: V1,
        horizon: '3 mois après la mise en service',
      },
    ],
    // Lot I6 : chaque besoin révélé par un scénario a son exigence.
    specifications: [
      {
        id: 'sss-loc',
        code: 'SSS-001',
        type: 'StakeholderNeed',
        text: 'Obtenir la position du téléphone de l’appelant sans la lui demander.',
        rationale: 'Besoin révélé par le scénario SCN-001 « Un témoin signale un accident sur une route départementale » du CONOPS.',
        status: 'draft',
        priority: 'must',
      },
      {
        id: 'sss-regroup',
        code: 'SSS-002',
        type: 'StakeholderNeed',
        text: 'Regrouper les appels qui portent sur le même événement.',
        rationale: 'Besoin révélé par le scénario SCN-002 « Afflux d’appels pour un incendie visible de loin » du CONOPS.',
        status: 'draft',
        priority: 'must',
      },
      {
        id: 'sss-version',
        code: 'SSS-003',
        type: 'StakeholderNeed',
        text: 'Changer de version du questionnaire commun sans arrêter la prise d’appel.',
        rationale: 'Besoin révélé par le scénario SCN-006 « Mise à jour du questionnaire commun » du CONOPS.',
        status: 'draft',
        priority: 'should',
      },
    ],
    versions: [
      { id: V1, name: 'V1 — Prise d’appel unifiée' },
      { id: V2, name: 'V2 — Localisation automatique' },
    ],
    conops: {
      ...base.conops,
      problem:
        'Les appels d’urgence arrivent sur plusieurs numéros (15, 17, 18) : l’appelant est transféré jusqu’à trois fois, répète son récit et son adresse à chaque transfert, et la position est demandée oralement. En période de pic, le délai de décroché et de mise en alerte des moyens s’allonge.',
      exclusions: 'La régulation médicale (décision médicale) et la conduite des opérations sur le terrain après l’engagement.',
      limitations: 'Le numéro 112 doit rester joignable sans réseau de données ; données de localisation conservées au plus 24 h (RGPD).',
      places: 'Salle opérationnelle du centre de traitement de l’alerte, 24 h/24, 12 postes d’opérateur.',
      regulations: 'Directive européenne 2018/1972 (localisation AML), RGPD, doctrine nationale de traitement de l’alerte.',
      safety: 'Tout appel doit être décroché, même en cas de panne d’un composant : mode dégradé sans localisation.',
      hypotheses: [
        {
          id: 'h-aml',
          code: 'HYP-001',
          text: 'La localisation du téléphone est disponible pour 9 appels mobiles sur 10.',
          risk: 'Sans elle, la V2 n’apporte rien et l’opérateur perd du temps à l’attendre.',
          verification: 'Mesure sur un mois d’appels avec les opérateurs de téléphonie.',
          status: 'to_check',
          scenarioId: 'scn-panne',
        },
        {
          id: 'h-script',
          code: 'HYP-002',
          text: 'Les opérateurs des trois services acceptent un questionnaire commun.',
          risk: 'Chaque service garde ses questions : les transferts persistent.',
          verification: 'Atelier avec un opérateur de chaque service, puis essai sur une semaine.',
          status: 'verified',
        },
      ],
      challenges: [
        {
          id: 'obj-goulot',
          code: 'OBJ-001',
          title: 'La file unique devient un goulot pendant un pic',
          text: 'Avec une seule file, un afflux d’appels pour un même événement retarde toutes les autres urgences.',
          target: 'SCN-002',
          category: 'gap',
          status: 'retained',
          reason: 'Traité par le scénario SCN-002 : regroupement des appels sur un même événement.',
        },
      ],
      // Lot K5 : des risques qualifiés — conséquence et parade.
      risks: [
        {
          id: 'risk-numeros',
          code: 'RSQ-001',
          text: 'Résistance au changement des services habitués à leur propre numéro',
          effect: 'Les services gardent leurs numéros en parallèle : les appels se dispersent et la file unique ne voit plus toute la charge.',
          mitigation: 'Les anciens numéros renvoient vers la plateforme 112 ; chaque service désigne un référent associé aux essais.',
        },
        {
          id: 'risk-formation',
          code: 'RSQ-002',
          text: 'Opérateurs de prise d’appel insuffisamment formés au questionnement de tous les services',
          effect: 'Questions oubliées et transferts maintenus : le délai de mise en alerte ne baisse pas.',
          mitigation: 'Formation commune avant la mise en service, puis double écoute par un chef de salle pendant les trois premiers mois.',
        },
      ],
      scenarios: scenarios(missionId),
      // Lot I6 de l'audit qualité : l'exemple montré comme modèle passe
      // tous les contrôles, hors relecture et validation (qui restent à
      // faire par l'exploitant).
      changeReasons:
        'Trois appels sur dix sont transférés plus d’une fois et l’adresse est demandée oralement : la mise en alerte des moyens prend 4 minutes en moyenne. L’opérateur de prise d’appel ressaisit la fiche à chaque transfert, et l’appelant répète son récit.',
      changePriorities:
        'D’abord la file d’appels unique et le questionnaire commun (V1), qui suppriment les transferts ; ensuite la localisation automatique (V2), qui dépend de l’hypothèse HYP-001, encore à vérifier.',
      changesNotRetained: 'Un interprétariat intégré au questionnaire commun : le service d’interprétariat existant suffit (scénario SCN-004, écarté).',
      conceptOverview:
        'Tous les appels d’urgence arrivent sur une file unique. L’opérateur de prise d’appel décroche, qualifie l’urgence avec le questionnaire commun et partage une fiche d’intervention que personne ne ressaisit ; le chef de salle engage les moyens depuis cette fiche. En V2, le service de localisation fournit la position du téléphone, que l’opérateur confirme avec l’appelant ; si elle n’arrive pas, l’opérateur demande l’adresse comme aujourd’hui.',
      deployment:
        'V1 en pilote dans la salle opérationnelle pendant un mois, en double fonctionnement avec les numéros 15, 17 et 18, puis généralisation après accord du chef de salle. V2 activée une fois l’hypothèse HYP-001 vérifiée.',
      training:
        'Une journée par opérateur de prise d’appel sur le questionnaire commun et la fiche partagée, une demi-journée pour les chefs de salle sur l’engagement depuis la fiche ; exercices sur les scénarios SCN-001 à SCN-003 avant la mise en service.',
      maintenance:
        'Support de la plateforme 24 h/24, intervention en moins de 30 minutes sur une panne bloquante ; si le service de localisation ne répond plus, l’opérateur demande l’adresse oralement (SCN-003). Le questionnaire commun évolue par versions validées par les trois services (SCN-006).',
      retirement:
        'Fiches d’intervention archivées selon les durées légales, données de localisation effacées après 24 h. En cas d’arrêt de la plateforme, retour aux numéros 15, 17 et 18 avec leurs procédures actuelles.',
      organizationalImpacts:
        'Les opérateurs de prise d’appel des trois services travaillent sur une file unique avec un questionnaire commun ; le chef de salle arbitre les priorités pour tous les appels. Les procédures de transfert entre services disparaissent.',
      transitionImpacts:
        'Pendant le pilote, les numéros 15, 17 et 18 restent joignables et basculent vers la file unique ; les fiches en cours sont reprises à la bascule, et le retour aux numéros séparés reste possible pendant un mois.',
      advantages:
        'L’appelant ne répète plus son récit : les appels transférés plus d’une fois passent de 30 % à 5 %, la mise en alerte des moyens de 4 à 2 minutes. L’opérateur de prise d’appel ne ressaisit plus la fiche, et en V2 la position arrive sans être demandée.',
      disadvantages:
        'La file unique concentre les pics : pendant un afflux, le chef de salle doit regrouper les appels sur un même événement (SCN-002). La V2 dépend de la localisation (HYP-001) ; sans elle, rien ne change par rapport à aujourd’hui.',
      alternatives:
        'Garder les numéros 15, 17 et 18 avec une fiche partagée entre services : moins de changement pour les opérateurs, mais les transferts et la répétition du récit demeurent. Le concept retenu accepte de réorganiser la salle pour supprimer les transferts.',
      decisions: [
        {
          id: 'dec-file',
          date: '2026-03-12',
          subject: 'Une file pour le 15, le 17 et le 18',
          decision: 'File d’appels unique et questionnaire commun dès la V1',
          reason: 'Les transferts sont la première cause de délai : 3 appels sur 10.',
        },
        {
          id: 'dec-loc',
          date: '2026-04-02',
          subject: 'Localisation automatique',
          decision: 'Reportée en V2, avec repli sur l’adresse demandée oralement',
          reason: 'L’hypothèse HYP-001 n’est pas vérifiée : la V1 ne doit pas en dépendre.',
        },
      ],
      glossary: [
        'AML : Advanced Mobile Location, position du téléphone transmise automatiquement lors d’un appel d’urgence',
        'RGPD : règlement général sur la protection des données, règlement européen 2016/679',
        'SAMU : service d’aide médicale urgente, joint par le 15',
        'Centre de traitement de l’alerte : salle qui reçoit les appels d’urgence et engage les moyens de secours',
        'Fiche d’intervention : ce que l’opérateur sait de l’urgence (motif, position, gravité), partagée sans ressaisie',
      ],
      references: [
        'Directive (UE) 2018/1972 établissant le code des communications électroniques européen, article 109 (communications d’urgence)',
        'Règlement (UE) 2016/679, règlement général sur la protection des données',
        'ISO/IEC/IEEE 29148:2018, ingénierie des exigences',
        'IEEE 1362-1998, guide pour le concept d’opérations',
      ],
    },
  }
}

interface ExampleApi {
  createProduct: (name: string) => Promise<Product>
  saveProduct: (product: Product) => Promise<Product>
  createProject: (name: string) => Promise<Project>
  saveProject: (project: Project) => Promise<Project>
}

// Crée le produit et sa mission (enregistrés) ; renvoie l'id du produit.
export async function loadEmergencyExample(api: ExampleApi): Promise<string> {
  const product = await api.createProduct(EXAMPLE_PRODUCT_NAME)
  const mission = await api.createProject(EXAMPLE_MISSION_NAME)
  await api.saveProject({ ...mission, ...emergencyMission(), productId: product.id })
  await api.saveProduct(emergencyProduct(product, mission.id))
  return product.id
}
