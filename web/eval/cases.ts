// Lot H6 de l'audit « mission CONOPS » : briefs de référence pour mesurer
// la qualité de l'IA sur le parcours complet (du brief au CONOPS), avec un
// vrai fournisseur. Trois domaines, trois formes : un compte rendu
// d'atelier chiffré, une note d'exploitation critique, un cahier des
// charges court. `expectedActors` : les rôles qu'un lecteur attentif tire
// du brief (racines de mots) — pour mesurer ce que l'IA retrouve.
export interface EvalCase {
  id: string
  title: string
  brief: string
  expectedActors: string[]
}

export const EVAL_CASES: EvalCase[] = [
  {
    id: 'restaurant',
    title: 'Commande à table (restaurant)',
    expectedActors: ['client', 'serveur', 'cuisinier'],
    brief: `Compte rendu de l'atelier du 12 mars avec le gérant et le chef de salle de la brasserie.

Aujourd'hui, aux heures de pointe (12 h – 13 h 30), un client attend en moyenne 12 minutes avant qu'un serveur ne prenne sa commande. Le serveur note la commande sur un carnet, la relit à voix haute, puis la porte en cuisine où le cuisinier la recopie sur le tableau des bons. Environ 8 % des commandes arrivent fausses en cuisine (plat oublié, cuisson erronée), surtout quand la salle est pleine (40 tables).

Pour l'addition, le client la demande au serveur, qui l'imprime au comptoir ; le client paie ensuite au comptoir, où une file se forme après 13 h.

Le gérant veut que le client puisse commander depuis sa table avec un QR code, que la cuisine reçoive la commande directement sur un écran, et que le paiement se fasse à table. Il ne veut pas d'application à installer. Le serveur doit garder la main pour les clients qui ne veulent pas commander seuls. Budget limité : pas de nouveau matériel en salle hormis les QR codes.`,
  },
  {
    id: 'urgence-112',
    title: 'Prise d’appel d’urgence (centre 112)',
    expectedActors: ['appelant', 'opérateur', 'régulateur', 'secours'],
    brief: `Note d'exploitation — centre de traitement de l'alerte.

Les appels d'urgence arrivent aujourd'hui sur trois numéros (15, 17, 18). L'opérateur de prise d'appel décroche (délai moyen de décroché : 25 secondes aux heures chargées), qualifie l'appel avec le questionnaire de son service, puis transfère l'appelant au service compétent quand l'appel ne relève pas du sien : l'appelant doit alors tout répéter. Un appel sur cinq est transféré au moins une fois. La localisation est demandée oralement à l'appelant, souvent en panique, et elle est fausse dans environ 10 % des cas.

Le régulateur engage les moyens de secours une fois la qualification terminée ; la mise en alerte des moyens prend en moyenne 4 minutes après le décroché.

Le projet de plateforme 112 vise une file d'appels unique pour tous les numéros, un questionnaire commun, la localisation automatique de l'appelant et un transfert sans répétition. La plateforme doit rester disponible 24 h/24 ; en cas de panne, le centre bascule sur le centre de secours voisin. Les données de localisation sont soumises au RGPD.`,
  },
  {
    id: 'livraison',
    title: 'Tournée de livraison de colis',
    expectedActors: ['livreur', 'destinataire', 'expédi', 'planificateur'],
    brief: `Cahier des charges (extrait) — livraison du dernier kilomètre.

Contexte : 30 livreurs, 2 500 colis par jour. Le planificateur prépare les tournées la veille sur un tableur à partir des colis reçus de l'expéditeur. Le matin, chaque livreur récupère sa feuille de route imprimée et charge son véhicule.

Problèmes : 9 % des livraisons échouent à la première présentation (destinataire absent), ce qui coûte une seconde tournée. Le destinataire n'est prévenu qu'au moment où le livreur sonne. Les changements de dernière minute (colis ajouté, adresse corrigée) ne parviennent pas au livreur en tournée.

Attendus : le destinataire est informé du créneau de passage la veille et peut choisir un autre créneau ou un point relais ; le livreur reçoit les changements en tournée ; l'expéditeur suit l'état de ses colis. Hors périmètre : la facturation et la gestion des retours.`,
  },
]
