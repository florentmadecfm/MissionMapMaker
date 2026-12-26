import type { ReactNode } from 'react'
import type { JourneyStep } from '../products/journey'
import { Term } from './Glossary'

// « À quoi sert cette étape ? » (lot C de l'audit : chaque étape ne
// tenait qu'en une question, sans dire ce qu'on y produit ni montrer un
// exemple). Replié par défaut : l'aide est là quand on la cherche, elle ne
// prend pas la place du travail. Exemples tirés du cas « appels
// d'urgence 112 » (exemple chargeable depuis Options).
interface Help {
  purpose: ReactNode
  produce: ReactNode
  example: ReactNode
}

const HELP: Record<JourneyStep, Help> = {
  cadrer: {
    purpose: (
      <>
        Poser le problème du point de vue de l’<Term>Exploitant</Term>, sans solution technique, et dire ce que le concept tient pour vrai (
        <Term name="Hypothèse">hypothèses</Term>) ou s’interdit (exclusions, limitations).
      </>
    ),
    produce: (
      <>
        Le §1 du document : problème, exclusions, <Term name="Hypothèse">hypothèses</Term> qualifiées (risque, vérification), et la stratégie
        produit — vision, <Term name="Version du produit">versions</Term>, <Term name="Mesure d’efficacité">mesures d’efficacité</Term>.
      </>
    ),
    example: (
      <>
        112 : « L’appelant est transféré jusqu’à trois fois et répète son adresse à chaque fois. » Hypothèse : « la localisation du téléphone est
        disponible pour 9 appels mobiles sur 10 » — à vérifier auprès des opérateurs.
      </>
    ),
  },
  cartographier: {
    purpose: (
      <>
        Décrire chaque <Term>Mission</Term> telle qu’elle se déroule aujourd’hui (<Term>Actuel</Term>, avec ses{' '}
        <Term name="Irritant">irritants</Term>) puis avec le produit (<Term>Cible</Term>).
      </>
    ),
    produce: (
      <>
        Une <Term>Carte</Term> par mission et par état : <Term name="Persona">personas</Term> en couloirs, <Term name="Phase">phases</Term> en
        colonnes, <Term name="Activité">activités</Term> et <Term name="Interaction">interactions</Term>. Le §2 (Actuel) et le §5 (Cible) du
        document en sont tirés.
      </>
    ),
    example: (
      <>
        Actuel : l’opérateur demande l’adresse oralement puis transfère l’appel. Cible : la <Term>Version du produit</Term> V2 localise
        l’appelant automatiquement ; l’intervention sur place reste <Term>Hors produit</Term>.
      </>
    ),
  },
  scenariser: {
    purpose: (
      <>
        Raconter ce qui peut se passer sur la Cible : 5 à 10 <Term name="Scénario opérationnel">scénarios</Term> fréquents, critiques ou hors
        norme, répartis par <Term name="Famille de scénario">famille</Term>.
      </>
    ),
    produce: (
      <>
        Une fiche par scénario (déclencheur, étapes, <Term>Point de décision</Term>, résultat, critère de succès) et ses{' '}
        <Term name="Besoin révélé">besoins révélés</Term> ; la <Term>Grille de couverture</Term> montre ce qui manque.
      </>
    ),
    example: <>112, famille « charge » : 100 appels en 10 minutes pour un même incendie visible de loin — qui décide de regrouper les appels ?</>,
  },
  eprouver: {
    purpose: (
      <>
        Attaquer le concept avant de l’écrire : la <Term>Revue contradictoire</Term> cherche ce qui peut mal tourner, chaque objection se tranche.
      </>
    ),
    produce: (
      <>
        Des objections tranchées (retenue, risque accepté, écartée avec sa raison) ; une objection retenue devient souvent un nouveau scénario.
      </>
    ),
    example: <>« Si la localisation tombe en panne, l’opérateur unique devient un goulot » → scénario de panne ajouté.</>,
  },
  rediger: {
    purpose: (
      <>
        Relire le <Term>CONOPS</Term> assemblé depuis tout ce qui précède, compléter ce qui manque, puis le faire valider par l’
        <Term>Exploitant</Term>.
      </>
    ),
    produce: (
      <>
        Le document (Word, ou PDF par impression), les bonnes pratiques tenues, et une <Term>Version figée</Term> à chaque validation.
      </>
    ),
    example: <>« Prêt à valider » : toutes les bonnes pratiques tenues ; sinon, la liste de ce qui reste, étape par étape.</>,
  },
  exiger: {
    purpose: (
      <>
        Passer du concept à ce qu’il faut construire et vérifier, sans perdre le fil (<Term>Traçabilité</Term>).
      </>
    ),
    produce: (
      <>
        Des <Term name="SSS">exigences (SSS)</Term> tracées aux activités Cible, des <Term name="User Story">User Stories</Term> et des tests{' '}
        <Term>V&V</Term>, exportables en Excel et vers Robot Framework.
      </>
    ),
    example: <>Besoin révélé « localiser sans demander l’adresse » → SSS-001 → US-001 → test TC-001 « position reçue en moins de 5 s ».</>,
  },
}

export function StepHelp({ step }: { step: JourneyStep }) {
  const h = HELP[step]
  return (
    <details className="step-help">
      <summary>À quoi sert cette étape ?</summary>
      <dl>
        <dt>Pourquoi</dt>
        <dd>{h.purpose}</dd>
        <dt>Ce que vous produisez</dt>
        <dd>{h.produce}</dd>
        <dt>Exemple</dt>
        <dd>{h.example}</dd>
      </dl>
    </details>
  )
}
