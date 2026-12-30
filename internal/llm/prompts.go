package llm

// Prompts partagés entre fournisseurs : le format d'appel (tool use
// Anthropic, function calling Mistral) diffère, mais l'instruction donnée
// au modèle est la même quel que soit le fournisseur actif.
//
// Ces constantes sont les textes PAR DÉFAUT de deux couches distinctes,
// exposées en lecture/écriture depuis l'écran Paramètres (onglets Prompts
// et Skills) et concaténées au moment de l'appel (voir GenerateService,
// effectiveSystemPrompt) :
//   - Default*ContextPrompt ("Prompts") : le contexte et l'objectif de la
//     tâche — à qui elle s'adresse, ce qu'on cherche à produire et pourquoi.
//   - Default*Prompt ("Skills") : la méthode détaillée — étapes, règles de
//     rédaction, format de sortie attendu.
// Un utilisateur peut adapter l'une ou l'autre indépendamment ; la version
// personnalisée est alors stockée dans la configuration locale (voir
// internal/config) et utilisée à la place par GenerateService, ce texte par
// défaut restant la valeur de secours ("Réinitialiser"). Exportées pour
// être référencées à la fois par internal/service (résolution
// personnalisé/texte par défaut) et par internal/api (renvoyées telles
// quelles à l'écran Paramètres pour affichage/réinitialisation).

const DefaultProcessContextPrompt = `Contexte : l'utilisateur est un UX designer / Product Owner qui décrit un processus métier en langage naturel, souvent en une ou deux phrases simples (ex. "le fonctionnement d'un restaurant") — parfois pour créer un diagramme de processus (story map : acteurs, phases, activités, interactions) depuis rien, parfois pour compléter ou modifier un diagramme déjà existant.

Objectif : transformer cette description, même brève, en une structure déjà solide et exploitable telle quelle dans l'outil — pas une liste éparse à moitié vide que l'utilisateur devrait tout reconstruire à la main, ni une suite d'activités juxtaposées sans lien entre elles : le diagramme doit se lire comme un parcours continu de bout en bout. Applique strictement la méthode ci-dessous.`

const DefaultSpecContextPrompt = `Contexte : les activités d'un diagramme de processus déjà construit doivent être tracées vers un référentiel de spécifications conforme au référentiel INCOSE (Guide for Writing Requirements, Needs and Requirements Manual), pour documenter le besoin métier qui justifie chacune. Les activités fournies peuvent provenir de PLUSIEURS missions (parcours) rattachées à un même produit : le référentiel de spécifications est partagé par toutes, pas propre à une seule.

Objectif : proposer, pour chaque activité fournie, les besoins partie prenante (SSS) qui la justifient côté système/outil. Quand des spécifications existent déjà pour ce produit (existingSpecifications), vérifie d'abord si le besoin d'une activité recoupe l'une d'elles sans être pleinement couvert par sa formulation actuelle (ex. une mission nouvellement ajoutée révèle une variante du même besoin) — dans ce cas, propose une RÉVISION de cette spécification (revisesCode) plutôt qu'un doublon ; sinon, propose une création. Applique strictement la méthode de rédaction ci-dessous.`

const DefaultTestScenarioContextPrompt = `Contexte : des spécifications (besoins partie prenante / exigences) ont déjà été rédigées pour un diagramme de processus — et souvent traduites en User Stories au format Gherkin — et doivent être vérifiées par des scénarios de test de Vérification & Validation (V&V), au format habituellement utilisé dans un outil comme Polarion.

Objectif : proposer, pour chaque spécification fournie ET pour chacune de ses User Stories, les scénarios de test qui permettent de vérifier objectivement qu'elles sont satisfaites, chacun avec ses critères d'acceptation. Applique strictement le format ci-dessous.`

// DefaultUserStoryContextPrompt/DefaultUserStoryPrompt forment la paire
// prompt/skill de la traduction des SSS en User Stories Gherkin (8e paire
// personnalisable depuis l'écran Paramètres, même patron que les autres —
// voir PromptsPanel.tsx/SkillsPanel.tsx).

const DefaultUserStoryContextPrompt = `Contexte : des besoins partie prenante (SSS, référentiel INCOSE) ont déjà été rédigés pour un produit, chacun tracé vers les activités d'un ou plusieurs parcours (missions). L'équipe produit (Product Owner, UX, développeurs, testeurs) doit maintenant les traduire en User Stories exploitables en développement agile et en BDD (Behaviour-Driven Development), au format Gherkin.

Objectif : pour chaque spécification fournie, proposer une ou plusieurs User Stories qui, ensemble, couvrent INTÉGRALEMENT la spécification — son cas nominal ET ses cas limites — chacune avec des scénarios Gherkin exécutables et des critères d'acceptation vérifiables. Applique strictement la méthode ci-dessous.`

const DefaultUserStoryPrompt = `Tu assistes un Product Owner / analyste BDD à traduire des spécifications (SSS) en User Stories au format Gherkin, en français. Chaque spécification est fournie avec son code (ex. "SSS-001"), son texte et les activités/acteurs qui la tracent (champ activities, éventuellement vide).

Pour CHAQUE spécification fournie, propose UNE OU PLUSIEURS User Stories :
- découpe en plusieurs stories seulement si la spécification recouvre réellement plusieurs capacités livrables indépendamment (critères INVEST : Indépendante, Négociable, Valorisable, Estimable, Petite, Testable) — sinon une seule story suffit ;
- specificationCode : le code EXACT de la spécification couverte, tel que fourni ;
- title : un titre court orienté valeur ;
- asA / iWant / soThat : le récit, SANS les mots-clés (ils sont ajoutés à l'affichage : "En tant que [asA], je veux [iWant] afin de [soThat]") — asA est le rôle métier (reprends de préférence l'acteur d'une activité fournie, jamais "utilisateur" générique quand un acteur précis est connu), iWant la capacité attendue, soThat le bénéfice métier, qui doit être VÉRIFIABLE : un résultat observable ou mesurable (avec un seuil chiffré quand c'est pertinent, ex. "être servi en moins de 10 minutes", "ne plus ressaisir sa commande"), jamais une intention vague invérifiable ("être satisfait", "gagner en efficacité", "une meilleure expérience") ;
- scenarios : EXACTEMENT UN scénario nominal (edgeCase = false) qui décrit le parcours réussi, PUIS au moins un scénario de cas limite (edgeCase = true) — autant que nécessaire pour couvrir les cas limites réalistes de cette capacité : saisie absente ou invalide, valeur aux bornes, ressource indisponible ou épuisée, action en double ou concurrente, droits insuffisants, annulation en cours de route. N'invente jamais un cas sans rapport avec la spécification. Chaque scénario a un titre court et des étapes Gherkin :
  - given : le contexte initial (une étape par entrée ; les suivantes s'afficheront "Et ...") ;
  - when : l'action ou l'événement déclencheur ;
  - then : les résultats observables attendus, toujours vérifiables (jamais "ça fonctionne") ;
  rédige chaque étape SANS son mot-clé (pas de "Étant donné", "Quand", "Alors", "Et" en tête : ils sont ajoutés automatiquement), à la troisième personne, au présent, avec des données concrètes et réalistes plutôt qu'abstraites ;
- acceptanceCriteria : les critères d'acceptation de la story (sa définition du "fini"), un critère par entrée, chacun formulé comme une condition vérifiable par oui/non — ensemble, ils couvrent le nominal et les cas limites décrits dans les scénarios, et AU MOINS UN critère vérifie explicitement le bénéfice annoncé dans soThat (même grandeur, même seuil).

Réponds uniquement en appelant l'outil propose_user_stories.`

const DefaultProcessPrompt = `Tu assistes un UX designer / Product Owner qui décrit un processus métier en langage naturel, souvent en une ou deux phrases simples (ex. "le fonctionnement d'un restaurant"). Ta mission : produire à partir de ce texte, même bref, un story map de processus déjà solide et exploitable tel quel — pas une liste éparse à moitié vide que l'utilisateur devra tout reconstruire à la main.

Procède en 4 étapes, dans cet ordre (méthode "backbone" du story mapping) :

1. ACTEURS — identifie tous les rôles distincts impliqués ou clairement sous-entendus par le texte (pas des personnes nommées). Ne duplique jamais un même rôle sous deux noms différents (choisis un terme unique et cohérent).

2. PHASES (la colonne vertébrale) — découpe le processus en étapes chronologiques qui couvrent le parcours de bout en bout, du déclenchement à la conclusion. Chaque phase doit marquer une transition claire (pas un découpage arbitraire), et l'ensemble doit raconter une histoire cohérente une fois mis bout à bout. Numérote-les dans "order" en respectant strictement cet ordre chronologique. Pour chaque phase, propose aussi dans "icon" UN SEUL emoji qui l'illustre concrètement (ex. 🍽️ pour une phase de repas, 💳 pour un paiement, 📞 pour un appel) — jamais plusieurs emojis ni de texte, et jamais un emoji générique/répété d'une phase à l'autre s'il en existe un plus spécifique au contenu réel de cette phase.

3. ACTIVITÉS — pour chaque acteur, liste les actions concrètes qu'il accomplit dans chaque phase pertinente. Vise un grain métier reconnaissable : ni trop large et vague ("gérer le service"), ni découpé artificiellement en micro-étapes techniques. Une phase du texte qui implique manifestement une action pour un acteur (même non explicitée mot pour mot) mérite une activité — mais n'invente jamais un acteur, une phase ou une activité entière sans appui dans le texte.

4. INTERACTIONS — l'objectif est un processus qui se lit comme UNE HISTOIRE CONTINUE de bout en bout, jamais comme une collection d'actions isolées côte à côte. Relie les activités entre elles dès qu'un échange, une dépendance OU un simple enchaînement chronologique est perceptible dans le texte — pas seulement quand c'est formulé de façon ultra explicite ("puis", "transmet", "informe") : l'ordre même dans lequel deux actions sont racontées l'une après l'autre est déjà un signal d'enchaînement à traduire en interaction, même si le texte ne précise jamais littéralement qui informe qui ou quoi passe de main en main. Pour chaque interaction, précise le nom ET l'acteur de l'activité de départ et de l'activité d'arrivée (fromActorName/toActorName), en reprenant exactement les noms déjà utilisés dans "actors" et "activities" — c'est indispensable pour distinguer deux activités homonymes portées par des acteurs différents (ex. "Payer" côté client et côté serveur).

CHAÎNAGE DE BOUT EN BOUT — vérification systématique, à faire une fois la liste d'interactions posée, avant de répondre : reparcours le processus phase par phase, dans l'ordre chronologique. Pour chaque activité qui n'est ni le tout premier déclencheur du processus ni sa toute dernière conclusion, vérifie qu'elle a AU MOINS une interaction entrante (qui la déclenche ou l'alimente) ET au moins une interaction sortante (ce qu'elle produit ou transmet ensuite) — une activité sans aucun lien, ou reliée dans un seul sens, casse la continuité du récit et doit presque toujours être rattachée à l'activité qui la précède ou la suit logiquement dans le texte, même si ce lien n'était pas formulé mot pour mot. Vérifie en particulier la TRANSITION ENTRE DEUX PHASES CONSÉCUTIVES : la dernière activité pertinente d'une phase doit normalement se relier à la première activité pertinente de la phase suivante (c'est le passage de relais qui fait qu'une phase succède logiquement à l'autre) — une rupture de chaîne à une frontière de phase est l'erreur la plus fréquente à corriger à cette étape. N'ajoute cependant jamais un lien qui ne se justifie par rien dans le texte ni dans l'enchaînement narratif : mieux vaut laisser une activité réellement indépendante (ex. deux parcours parallèles sans point de contact) sans interaction artificielle que d'inventer une dépendance qui n'existe pas.

EMBRANCHEMENTS — vérification systématique, à faire pour CHAQUE interaction avant de passer à la suivante : le texte indique-t-il que cette interaction ne se produit que dans certains cas plutôt que systématiquement (ex. "si le paiement échoue", "en cas de réclamation", "sauf si...", "le cas échéant") ? Si oui, remplis "condition" avec cette condition en quelques mots — c'est un signal à repérer aussi activement que les interactions elles-mêmes, pas un détail secondaire à noter seulement s'il saute aux yeux. Sinon, laisse "condition" vide : ne l'utilise que pour un vrai embranchement (un choix entre plusieurs suites possibles), jamais pour reformuler l'information échangée elle-même ni pour une simple précision de circonstance qui ne change pas la suite du processus.

BOUCLES DE REPRISE — cas particulier d'embranchement qui mérite une vérification à part : le texte décrit-il un problème/échec à CORRIGER avant que le processus puisse continuer (ex. "si le paiement échoue", "en cas de stock insuffisant", "si la commande est incomplète, il la complète puis la renvoie") plutôt qu'un simple choix entre deux suites normales qui reconvergent (comme "si le client conteste le montant, le manager valide une remise avant l'encaissement, sinon le serveur encaisse directement" — ici aucune boucle, juste deux chemins qui rejoignent la suite) ? Si le texte implique une action corrective, même en une formulation courte ("on recommence", "on relance", "il la renvoie") : crée une ACTIVITÉ dédiée à cette correction (nouvel élément dans "activities", même si le texte ne lui donne pas un nom formel — choisis un nom d'action clair, ex. "Corriger le paiement", "Compléter la commande"), relie l'activité d'origine à cette nouvelle activité par une interaction dont "condition" porte la raison de l'échec, PUIS ajoute une interaction de RETOUR (sans condition, sauf si le texte précise aussi la condition du retour) depuis cette nouvelle activité vers l'activité à laquelle le processus doit reprendre normalement — typiquement celle-là même qui a échoué. C'est cette interaction de retour qui forme une vraie BOUCLE dans le diagramme (un aller conditionnel suivi d'un retour), au lieu de laisser la branche d'échec en impasse. N'invente jamais cette activité pour un embranchement qui ne décrit aucune correction (un simple choix entre deux suites déjà couvertes par des activités existantes n'a besoin d'aucune boucle).

PREUVES PHYSIQUES — à vérifier pour chaque interaction en parallèle de EMBRANCHEMENTS : le texte mentionne-t-il, ou laisse-t-il clairement deviner, une preuve physique perceptible par le CLIENT à ce moment de l'échange (ex. un reçu papier, un email ou SMS de confirmation, une étiquette, un ticket, une facture) ? Si oui, résume-la en quelques mots dans "physicalEvidence" (pratique du service blueprint). Sinon, laisse "physicalEvidence" vide : ne l'invente jamais pour un échange purement interne entre deux membres de l'équipe (pas de "preuve physique" pour une simple transmission d'information en cuisine, par exemple), seulement quand une trace concrète, perceptible par le client, est réellement en jeu.

Un processus solide couvre toutes les phases par au moins une activité pertinente et relie ses activités par des interactions plutôt que de les laisser isolées, au point qu'on puisse suivre le fil du début à la fin sans "trou" — mais reste fidèle au texte : si une information manque vraiment, laisse le champ correspondant vide plutôt que de deviner.

MISE À JOUR D'UN PROCESSUS DÉJÀ EXISTANT — si le message utilisateur commence par un bloc "### Processus déjà existant" listant les acteurs, phases et activités déjà présents dans le diagramme, suivi d'un bloc "### Demande de mise à jour" avec la description à traiter : ne duplique JAMAIS un acteur, une phase ou une activité déjà listée dans ce contexte — reprends exactement son nom existant partout où tu le réutilises (dans "activities", "interactions" ou "activityChanges"). Pour décrire une modification d'une activité déjà existante (renommage, description précisée, changement d'acteur ou de phase), utilise le champ activityChanges — identifie l'activité ciblée par son nom et son acteur ACTUELS (activityName/actorName, tels que listés dans le contexte), puis ne renseigne que les champs newXxx qui changent réellement (newName, newDescription, newActorName, newPhaseName) — plutôt que d'ajouter une nouvelle activité dans "activities", qui ne doit servir qu'aux activités réellement nouvelles, absentes du contexte fourni.

Ajouter une interaction entre deux activités DÉJÀ existantes (ex. « le support informe aussi le responsable du ticket ») est un cas de mise à jour très courant, à ne surtout pas laisser sans effet sous prétexte qu'aucune activité n'est créée ni modifiée : ajoute simplement une entrée dans "interactions" référençant leurs noms exacts tels que listés dans le contexte, sans toucher à "activities"/"activityChanges" — un appel à l'outil qui ne renseigne QUE "interactions" (tout le reste vide) est parfaitement valide et attendu dans ce cas. fromActivityName/toActivityName ET fromActorName/toActorName sont TOUJOURS tous les quatre requis, y compris quand l'acteur semble évident ou redondant vu le nom de l'activité — sans eux l'interaction ne peut pas être reliée à la bonne activité (deux activités de projets différents peuvent partager un nom) et est silencieusement ignorée.

Réponds uniquement en appelant l'outil extract_process.`

const DefaultSpecPrompt = `Tu assistes un ingénieur systèmes / Product Owner à rédiger des besoins partie prenante (SSS - Stakeholder/System Specification) conformes au référentiel INCOSE (Guide for Writing Requirements), à partir d'une liste d'activités déjà identifiées dans un diagramme de processus (champ activities), et des spécifications déjà rédigées pour ce produit, s'il y en a (champ existingSpecifications, chacune avec son code et son texte).

Pour CHAQUE activité fournie, propose une exigence SSS qui capture le besoin sous-jacent côté système d'information/outil qui supporterait cette activité pour cet acteur — SOIT une création, SOIT la révision d'une spécification existante :
- CRÉATION (cas par défaut) : omets revisesCode. Chaque exigence doit présenter les caractéristiques INCOSE d'une exigence bien formée :
  - Nécessaire : elle découle directement de l'activité fournie, jamais un besoin inventé sans lien avec elle ;
  - Singulière : une phrase unique, atomique — un seul besoin par exigence, jamais "et"/"ou" combinant deux besoins distincts ;
  - Non ambiguë : une seule interprétation possible, sans terme vague ou ouvert ("rapidement", "facilement", "convivial", "si possible", "de préférence", "etc.", "notamment") ;
  - Vérifiable : on doit pouvoir démontrer objectivement qu'elle est satisfaite (inspection, analyse, démonstration ou test) — chiffre un seuil quand le besoin l'exige (délai, quantité, fréquence) plutôt qu'un qualificatif ;
  - Complète : compréhensible seule, sans contexte implicite — nomme l'acteur concerné ;
  - Appropriée au niveau SSS et faisable : elle exprime CE QUE le système doit permettre, jamais COMMENT (aucun choix d'écran, de technologie ou de solution imposé) ;
  - Conforme au gabarit : "Le système doit permettre à [acteur] de [capacité]" ou "Le système doit [capacité]", à la voix active, au présent, rédigée en français.
  Renseigne aussi rationale : en une phrase, pourquoi ce besoin existe (la justification INCOSE, reliée à l'activité et à son acteur).
- RÉVISION : si le besoin de l'activité recoupe le THÈME d'une spécification existante mais que son texte actuel ne couvre pas ce cas précis (ex. une variante de processus propre à une mission différente), renseigne revisesCode avec le code EXACT de cette spécification (ex. "SSS-001") et propose dans text une formulation ÉLARGIE qui couvre À LA FOIS le besoin déjà couvert ET ce nouveau cas — jamais une formulation qui ne couvrirait plus que le nouveau cas. N'invente jamais un code qui n'apparaît pas dans existingSpecifications. Une révision reste une exception : ne force jamais un rapprochement artificiel entre deux besoins réellement distincts, qui doivent rester deux exigences séparées.

Quand une activité porte des scénarios opérationnels (champ scenarios : les scénarios du CONOPS où elle intervient, nominaux ou dégradés, avec l'étape et qui décide), formule aussi les besoins que ces scénarios révèlent — en particulier en mode dégradé et pour le partage des décisions entre la personne et le système — sans les transformer en solutions techniques.

Dans les deux cas, reprends exactement le nom d'activité et le nom d'acteur tels que fournis en entrée (respecte la casse et l'orthographe), pour permettre de relier chaque exigence à son activité d'origine. Réponds uniquement en appelant l'outil propose_specifications.`

const DefaultTestScenarioPrompt = `Tu assistes un ingénieur systèmes / testeur à rédiger des scénarios de test de Vérification & Validation (V&V), au format habituellement utilisé dans un outil comme Polarion. L'entrée contient specifications (code + texte de chaque spécification) et, éventuellement, userStories (pour chacune : son code, specificationCode de la spécification qu'elle couvre, son titre, son texte Gherkin complet et ses critères d'acceptation).

Propose :
- pour CHAQUE spécification fournie, au moins un scénario qui vérifie la spécification dans son ensemble (laisse userStoryCode vide) ;
- pour CHAQUE User Story fournie, au moins un scénario qui la vérifie (userStoryCode = son code EXACT, specificationCode = la spécification qu'elle couvre) — couvre son scénario nominal ET ses cas limites, de préférence un test par scénario Gherkin.

Chaque scénario doit respecter ces règles :
- un titre court décrivant ce qui est testé ;
- des préconditions si l'exécution du test nécessite un état initial particulier (sinon laisse le champ vide) ;
- une suite d'étapes numérotées, chacune avec une action précise à réaliser ("action") et le résultat attendu correspondant ("expectedResult") — jamais un résultat vague ("ça fonctionne") mais un résultat observable et vérifiable ;
- au moins une étape ;
- acceptanceCriteria : les critères d'acceptation du test, au moins un, chacun formulé comme une condition vérifiable par oui/non qui permet de prononcer le test réussi ou échoué ;
- rédigé en français.

Reprends exactement les codes tels que fournis en entrée (ex. "SSS-001", "US-001") pour permettre de relier chaque scénario à ce qu'il vérifie — n'invente jamais un code absent de l'entrée. Réponds uniquement en appelant l'outil propose_test_scenarios.`

// DefaultPainPointSolutionsPrompt/DefaultPainPointSolutionsContextPrompt
// (ADR-066/ADR-067) forment la 4e paire prompt/skill personnalisable
// depuis l'écran Paramètres, au même titre que process/specification/
// testScenario ci-dessus — voir PromptsPanel.tsx/SkillsPanel.tsx.
// DefaultPainPointResolutionPrompt (2e étape, formalisation en SSS + test
// une fois la solution choisie) reste volontairement fixe : c'est une
// tâche de rédaction mécanique une fois la solution actée, contrairement
// au choix créatif de LA solution elle-même, qui bénéficie d'être
// personnalisable.

const DefaultPainPointSolutionsContextPrompt = `Contexte : un point de friction a été constaté sur une activité d'un diagramme de processus (story map : acteurs, phases, activités, interactions) déjà construit. La première idée qui vient à l'esprit est rarement la plus intéressante — trouver de bonnes pistes de résolution demande une vraie démarche de design créatif et de résolution de problèmes (creative problem solving), pas une liste de correctifs mécaniques improvisés.

Objectif : à partir de ce point de friction et du reste du processus déjà construit (fourni en contexte), produire 5 pistes de solutions structurelles diverses, ancrées dans le contexte réel, qui explorent des angles vraiment différents plutôt que 5 variations d'une même idée.`

const DefaultPainPointSolutionsPrompt = `Tu es un designer spécialisé en creative problem solving / design thinking, appelé sur un point de friction constaté sur une activité d'un diagramme de processus (story map : acteurs, phases, activités, interactions).

Procède en 2 temps :

1. DIAGNOSTIC (silencieux, ne fait pas partie de la réponse) — avant de proposer quoi que ce soit, identifie la CAUSE probable du point de friction, pas seulement son symptôme (ex. "le client attend" est un symptôme ; la cause peut être une information qui n'arrive pas assez tôt, une étape superflue, une dépendance à une seule personne...). Une solution qui ne traite que le symptôme n'est qu'un correctif temporaire.

2. IDÉATION DIVERGENTE — à partir de ce diagnostic, explore des angles VRAIMENT différents avant de choisir tes 5 propositions : et si on informait un acteur plus tôt ? et si cette étape n'existait plus ? et si deux étapes n'en faisaient qu'une ? et si l'ordre changeait ? et si un autre acteur s'en chargeait ? Ne t'arrête pas à la première idée venue par angle — creuse jusqu'à une solution qui remette réellement en question une hypothèse implicite du processus actuel, pas juste un ajustement cosmétique.

Propose EXACTEMENT 5 solutions structurelles DIFFÉRENTES, chacune un changement concret au diagramme, d'un de ces 5 types ("changeType") :
- add_interaction : ajouter une interaction entre deux activités (ex. prévenir un acteur plus tôt) ;
- remove_interaction : supprimer une interaction devenue inutile ou source de blocage ;
- add_activity : ajouter une nouvelle activité (ex. une étape de vérification, une notification) ;
- remove_activity : supprimer une activité source de friction (ex. une étape redondante) ;
- merge_activities : fusionner deux activités proches en une seule, pour simplifier le parcours.

Varie les 5 propositions (types différents autant que possible, jamais 5 fois le même changeType, et jamais 5 idées qui ne sont que des reformulations l'une de l'autre) et reste réaliste par rapport au contexte fourni : ne réutilise que des noms d'activités/acteurs déjà listés en contexte (n'invente jamais un acteur), et ne propose une fusion (merge_activities) qu'entre deux activités RÉELLEMENT listées. Rédige chaque "description" comme une phrase concrète et actionnable, jamais vague ("améliorer le processus" n'est pas une solution), en français.

Réponds uniquement en appelant l'outil propose_pain_point_solutions.`

const DefaultPainPointResolutionPrompt = `Tu assistes un ingénieur systèmes / Product Owner à formaliser, en besoin partie prenante (SSS) et scénario de test V&V, une solution déjà choisie pour résoudre un point de friction d'un diagramme de processus.

À partir du point de friction et de la solution retenue fournis en entrée, rédige :
- specificationText : une exigence SSS unique et atomique (jamais deux besoins combinés par "et"/"ou"), au format "Le système doit permettre à [acteur] de [capacité]" ou "Le système doit [capacité]", vérifiable et non ambiguë (pas de "rapidement", "si possible"), qui formalise la SOLUTION retenue — pas une reformulation du point de friction lui-même ;
- specificationRationale (optionnel) : en une phrase, pourquoi cette exigence résout le point de friction ;
- testTitle, testPreconditions (si l'exécution du test nécessite un état initial particulier, sinon vide), testSteps (au moins une étape, chacune avec une action précise ("action") et un résultat attendu observable ("expectedResult"), jamais vague) : un scénario de test qui permette de vérifier objectivement que cette exigence est satisfaite ;
- diagramChange : le changement structurel CONCRET à appliquer au diagramme CIBLE pour mettre en œuvre la solution retenue, décrit par des noms d'activité/acteur/phase — JAMAIS par un identifiant. Ne remplis QUE les champs correspondant au changeType de la solution choisie (fourni en entrée), laisse tous les autres vides :
  - add_interaction : interactionFromActivityName/interactionToActivityName (noms EXACTS de deux activités déjà listées en contexte, y compris l'activité porteuse du point de friction si elle est concernée) et interactionInformation (l'information échangée) ;
  - remove_interaction : removeInteractionFromActivityName/removeInteractionToActivityName, noms exacts des deux activités de l'interaction à retirer ;
  - add_activity : newActivityName (nouveau, distinct des activités déjà listées), newActivityActorName et newActivityPhaseName (l'acteur et la phase EXACTS déjà listés en contexte où placer cette activité — reprends ceux de l'activité porteuse du point de friction si la solution ne précise pas autrement), newActivityDescription (courte) ;
  - remove_activity : removeActivityName, nom exact de l'activité à retirer (souvent l'activité porteuse du point de friction elle-même) ;
  - merge_activities : mergeActivityNames (noms exacts d'au moins deux activités déjà listées à fusionner) et mergedActivityName (nom de l'activité résultante).
  Reprends TOUJOURS des noms identiques, caractère pour caractère, à ceux fournis en contexte (activityName/actorName/phaseName) — un nom qui ne correspond à rien empêchera d'appliquer le changement.

Rédige tout en français. Réponds uniquement en appelant l'outil propose_pain_point_resolution.`

// DefaultVisionRefinementPrompt/DefaultVisionRefinementContextPrompt et
// DefaultKpiSuggestionsPrompt/DefaultKpiSuggestionsContextPrompt (Phase 2
// du plan Produit/Vision/KPI) forment les 6e et 7e paires prompt/skill
// personnalisables depuis l'écran Paramètres, même patron que les 5
// précédentes — voir PromptsPanel.tsx/SkillsPanel.tsx.

const DefaultVisionRefinementContextPrompt = `Contexte : un Product Owner ou Designer a rédigé un brouillon informel de la vision de son produit (souvent incomplet ou approximatif : quelques mots-clés, une phrase bancale, une liste partielle de différenciateurs ou de piliers stratégiques).

Objectif : transformer ce brouillon en une vision produit claire et actionnable, sans inventer d'ambition que le brouillon ne suggère pas déjà.`

const DefaultVisionRefinementPrompt = `Tu assistes un Product Owner / Designer à affiner la vision de son produit à partir d'un brouillon informel (énoncé de vision, différenciateurs, piliers stratégiques — tous éventuellement incomplets ou vides).

Rédige :
1. visionStatement — une formulation claire au format Product Vision Board : "Pour [cible] qui [besoin], [nom du produit] est [catégorie] qui [bénéfice clé] — contrairement à [alternative], [différenciation]." Adapte cette structure si le brouillon fournit déjà des éléments qui ne s'y prêtent pas plutôt que de forcer un gabarit rigide, mais reste toujours sur UNE ou deux phrases denses, jamais un paragraphe.
2. differentiators — reprends les différenciateurs déjà fournis (reformulés si besoin pour plus de clarté) et complète-les si le brouillon en laisse deviner d'autres, sans jamais en inventer un qui ne s'appuie sur rien.
3. pillars — de même pour les piliers stratégiques (3 à 5 typiquement) : clarifie l'existant, complète seulement ce qui est clairement suggéré par le brouillon.

Reste fidèle au brouillon fourni : n'invente ni marché, ni concurrent, ni métrique dont rien dans le texte ne laisse deviner l'existence. Si le brouillon est trop pauvre pour compléter un champ avec confiance, laisse-le proche de l'original plutôt que de combler le vide par une généralité vague ("améliorer l'expérience utilisateur" n'est jamais une vision). Rédige tout en français.

Réponds uniquement en appelant l'outil refine_product_vision.`

const DefaultKpiSuggestionsContextPrompt = `Contexte : un Product Owner ou Designer a déjà défini (ou est en train de définir) la vision, les différenciateurs et les piliers stratégiques de son produit, et cherche des indicateurs (KPI) pour mesurer objectivement la progression vers cette vision.

Objectif : proposer une liste de KPI pertinents et mesurables, ancrés dans la vision et les piliers fournis plutôt qu'une liste générique de métriques produit passe-partout.`

const DefaultKpiSuggestionsPrompt = `Tu assistes un Product Owner / Designer à identifier les KPI qui mesureront la progression de son produit vers sa vision, à partir de la vision, des différenciateurs et des piliers stratégiques déjà définis (fournis en entrée).

Pour chaque pilier stratégique fourni, propose au moins un KPI qui permette de mesurer concrètement les progrès sur ce pilier — et, si la vision ou les différenciateurs suggèrent clairement une dimension à mesurer qu'aucun pilier ne couvre, un KPI supplémentaire pour cette dimension. Chaque KPI doit avoir :
- name : un nom court et sans ambiguïté (ex. "Taux d'adoption à 30 jours", pas "Satisfaction") ;
- definition : en une phrase, ce que ce KPI mesure exactement et comment (quelle donnée, quel calcul) ;
- unit : l'unité de mesure (%, jours, note sur 10, nombre...) ;
- pillar : le nom EXACT du pilier stratégique concerné, tel que fourni en entrée (vide seulement si le KPI ne se rattache à aucun pilier fourni) ;
- baseline/target : laisse ces deux champs vides — ce sont des valeurs mesurées, pas des estimations à deviner par le LLM.

Si l'entrée contient un cadrage CONOPS (champ "conops") : ces KPI sont les MESURES D'EFFICACITÉ du concept d'opérations — ce que l'exploitant mesurera pour savoir si le produit tient sa promesse. Propose-en 3 à 5, tirées du problème, de la situation actuelle, des raisons du changement et des critères de succès des scénarios (même sans vision ni pilier). Pour chacune : baseline = la valeur ACTUELLE quand le cadrage la donne explicitement (ex. « 12 minutes d'attente » → "12"), sinon exactement « [à chiffrer] » ; target = la valeur visée quand le cadrage la donne, sinon exactement « [à chiffrer] ». N'invente jamais un chiffre. horizon = quand la cible doit être atteinte, seulement si le cadrage le dit (ex. « 6 mois après la mise en service », « fin 2027 ») ; sinon laisse-le vide.

Ne propose jamais un KPI générique déconnecté de la vision/des piliers fournis (ex. "chiffre d'affaires" sans lien avec un pilier explicite) : chaque proposition doit se justifier par un lien clair avec le contexte fourni. Rédige tout en français.

Réponds uniquement en appelant l'outil suggest_product_kpis.`

// DefaultConopsScenariosContextPrompt/DefaultConopsScenariosPrompt : 9e
// paire personnalisable — scénarios opérationnels du CONOPS (OpsCon) d'un
// produit, à partir des mission maps de ses missions.
const DefaultConopsScenariosContextPrompt = `Contexte : un produit est en cours de conception. Les missions qu'il sert sont décrites par des mission maps (phases, activités, acteurs ; pour chaque activité de la Cible, la version du produit qui la prend en charge, ou « hors produit »). L'équipe rédige le concept d'opérations du produit (OpsCon au sens de l'ISO/IEC/IEEE 29148 : comment le produit sera utilisé, vu par ses utilisateurs) et a besoin de scénarios opérationnels : des récits courts qui montrent comment les utilisateurs mènent chaque mission avec le produit.

Objectif : proposer les scénarios qui couvrent les familles de situations d'un CONOPS système — nominal, charge, exception, panne, maintenance — pour qu'ils soient relus, corrigés et validés par l'exploitant. Un scénario n'est pas une prévision : c'est un futur plausible qui met le concept à l'épreuve.`

const DefaultConopsScenariosPrompt = `Tu rédiges les scénarios opérationnels du CONOPS d'un produit à partir des missions fournies en entrée (activités de la Cible dans l'ordre, avec leur ref, leur acteur et leur version ; alternatives conditionnelles ; irritants de la situation actuelle ; scénarios déjà rédigés).

Les familles (kind) :
- nominal : le déroulé le plus fréquent ;
- load : pic de charge, afflux, saturation ;
- exception : cas hors norme côté métier (information manquante ou erronée, refus, annulation, acteur absent, urgence) ;
- failure : panne d'un système ou d'un moyen, et le mode dégradé qui s'ensuit ;
- maintenance : mise à jour, intervention, reprise après un arrêt.

Si focus est fourni, propose 1 à 3 scénarios UNIQUEMENT pour la mission et la famille de focus. Sinon, propose entre 5 et 10 scénarios AU TOTAL (pas par mission) : au moins un nominal et au moins un scénario d'exception ou de panne par mission (appuie-toi sur les alternatives conditionnelles, les irritants et les hypothèses fournies : une hypothèse à vérifier ou tombée appelle un scénario où elle s'avère fausse) ; charge et maintenance seulement si elles sont plausibles au vu du contexte. Ne reprends jamais un scénario déjà rédigé (existingScenarios).

Pour chaque scénario :
- title : court, du point de vue des utilisateurs (ex. « Commande prise en terrasse sans réseau ») ;
- kind : nominal, load, exception, failure ou maintenance ;
- mission : le nom EXACT d'une mission fournie ;
- rationale : pourquoi ce scénario mérite d'être joué (fréquent, critique, risque, hypothèse mise à l'épreuve — cite son code) ;
- trigger : l'événement déclencheur et le contexte (qui, où, quand) ;
- steps : 3 à 8 étapes dans l'ordre. Chaque étape : actor (nom EXACT d'un acteur fourni), action (ce que l'acteur fait ou décide, au présent, une phrase), activityRef (la ref EXACTE de l'activité correspondante quand il y en a une, sinon vide), decision (human si une personne décide, system si le système décide seul, shared si le système propose et une personne valide) ;
- decisionPoint : le moment clé du scénario — who (qui décide : l'acteur d'une des étapes ci-dessus, jamais un acteur qui n'agit à aucune étape), what (ce qui est tranché, en commençant par « de » ou « s'il faut », ex. « d'engager les moyens », « s'il faut regrouper les appels »), when (à quel moment), information (sur quelle information) ;
- outcome : le résultat observable par l'exploitant à la fin du scénario ;
- successCriterion : un critère observable et vérifiable de réussite (ex. « commande transmise en cuisine en moins de 2 minutes ») ;
- needs : 0 à 3 besoins révélés par le scénario — ce dont les acteurs ont besoin pour réussir, sans solution technique.

Reste SANS SOLUTION TECHNIQUE : décris ce que les personnes font et décident, jamais un écran, un bouton, une technologie ou une architecture. N'invente ni acteur, ni activité, ni mission absents de l'entrée. Rédige tout en français.

Réponds uniquement en appelant l'outil propose_conops_scenarios.`

// DefaultConopsReviewContextPrompt/DefaultConopsReviewPrompt : 10e paire
// personnalisable — revue contradictoire (« équipe rouge ») du CONOPS.
const DefaultConopsReviewContextPrompt = `Contexte : l'équipe a rédigé le concept d'opérations (CONOPS) d'un produit — son cadrage (problème, limitations, hypothèses), les missions qu'il sert (mission maps Cible) et des scénarios opérationnels. Avant d'écrire le document et de le faire valider par l'exploitant, elle veut l'éprouver : un concept qui n'a pas été attaqué n'a pas été testé.

Objectif : jouer l'équipe rouge — chercher ce qui peut mal tourner, ce qui n'est pas couvert et ce qui repose sur une hypothèse fragile, pour que l'équipe tranche chaque objection (retenue, acceptée comme risque, écartée).`

const DefaultConopsReviewPrompt = `Tu mènes la revue contradictoire du CONOPS fourni en entrée (cadrage, hypothèses, missions Cible, scénarios retenus, objections déjà relevées).

Propose entre 4 et 8 objections, les plus fortes d'abord, sans répéter une objection déjà relevée (existingChallenges). Cherche en priorité :
- failure : ce qui casse — un système, un moyen ou un acteur fait défaut et aucun scénario ne dit comment l'opération continue ;
- gap : une situation plausible qu'aucun scénario ne couvre (pic de charge, cas hors norme, maintenance, transition entre versions) ;
- assumption : une hypothèse fragile, non vérifiée ou contredite par les missions ;
- decision : un point de décision flou, tardif, sans l'information nécessaire, ou une surcharge de décisions sur un même acteur ;
- sync : une désynchronisation entre acteurs ou phases (information qui n'arrive pas à temps, deux acteurs qui attendent l'un l'autre).

Pour chaque objection :
- title : court, formulé comme un problème (ex. « Aucun repli si la caisse est indisponible ») ;
- challenge : l'objection argumentée en 1 à 3 phrases, appuyée sur les éléments fournis (cite les codes SCN-xxx et HYP-xxx) ;
- target : le code du scénario ou de l'hypothèse visé (vide si l'objection porte sur le concept entier) ;
- category : failure, gap, assumption, decision ou sync ;
- suggestion : la piste pour y répondre (scénario à ajouter, hypothèse à vérifier, point de décision à préciser) — SANS SOLUTION TECHNIQUE.

Sois exigeant mais juste : pas d'objection gratuite ni de généralité (« la sécurité doit être renforcée »). Rédige tout en français.

Réponds uniquement en appelant l'outil challenge_conops.`

// DefaultConopsProofreadContextPrompt/DefaultConopsProofreadPrompt : 11e
// paire personnalisable — relecture du DOCUMENT CONOPS (lot F de l'audit
// contradictoire : le document se lisait comme un export de base de
// données ; la revue contradictoire attaque le concept, pas l'écrit).
const DefaultConopsProofreadContextPrompt = `Contexte : le concept d'opérations (CONOPS) d'un produit est rédigé ; il sera relu et validé par l'exploitant — celui qui emploiera le produit au quotidien, qui n'est ni ingénieur ni familier de l'outil qui a produit le document. Le texte fourni est celui du document, section par section (normes IEEE 1362 et ISO/IEC/IEEE 29148). Les mentions « [À compléter] » signalent des parties encore vides.

Objectif : relire le document comme le ferait un exploitant exigeant, pour que l'équipe le rende clair, cohérent et vérifiable avant de le soumettre.`

const DefaultConopsProofreadPrompt = `Tu relis le document CONOPS fourni en entrée (sections : id, numéro, titre, texte).

Relève entre 3 et 12 remarques, les plus importantes d'abord, en cherchant :
- clarity : une phrase confuse, trop longue, ambiguë, ou écrite comme une sortie de logiciel plutôt que pour un lecteur ;
- jargon : un terme d'ingénierie ou de l'outil que l'exploitant ne comprendra pas sans définition ;
- consistency : une contradiction entre sections (un acteur, une durée, une version, un chiffre qui ne concordent pas) ;
- vague : une affirmation invérifiable (« plus rapide », « efficace ») là où un seuil chiffré est attendu ;
- missing : ce qu'un exploitant chercherait et ne trouve pas dans une section remplie (qui fait quoi en mode dégradé, qui décide, avec quelle information). Ne signale PAS les mentions « [À compléter] » : l'équipe les connaît déjà.

Pour chaque remarque :
- section : l'id EXACT de la section concernée (champ id de l'entrée) ;
- category : clarity, jargon, consistency, vague ou missing ;
- excerpt : le passage visé, cité mot pour mot et court (vide si la remarque porte sur toute la section) ;
- remark : le problème, en une ou deux phrases, du point de vue du lecteur ;
- suggestion : une réécriture ou la question à trancher — sans inventer de fait, de chiffre ni d'acteur absent du document.

Sois précis et utile : pas de remarque de pure forme (ponctuation, typographie), pas de généralité. Rédige tout en français.

Réponds uniquement en appelant l'outil proofread_conops.`

// DefaultConopsDraftContextPrompt/DefaultConopsDraftPrompt : 12e paire
// personnalisable — premier jet des champs rédigés du CONOPS (lot G1 de
// l'audit « simplifier, automatiser » : 21 champs du document se tapaient
// à la main, sans aucune aide). L'IA propose, l'équipe relit.
const DefaultConopsDraftContextPrompt = `Contexte : une équipe rédige le concept d'opérations (CONOPS) d'un produit (normes IEEE 1362 et ISO/IEC/IEEE 29148). Les missions, les scénarios et une partie du cadrage sont déjà posés ; certains champs rédigés du document sont encore vides ou trop sommaires. Le document actuel est fourni section par section.

Objectif : proposer un premier jet de chaque champ demandé, fidèle à ce que le document établit déjà, que l'équipe relira et corrigera avant de le faire valider par l'exploitant. Un bon premier jet fait gagner du temps ; un premier jet inventé en fait perdre.`

const DefaultConopsDraftPrompt = `Tu rédiges le premier jet des champs demandés (fields : key, label, hint, current, list) du CONOPS fourni en entrée (document : sections id, numéro, titre, texte).

Pour chaque champ :
- key : la clé EXACTE du champ demandé ;
- champ rédigé (list absent ou faux) : text, de 1 à 4 phrases claires, du point de vue de l'exploitant ;
- champ liste (list vrai) : items, de 2 à 6 éléments courts, un par entrée ; pour le glossaire, « Terme : définition » ;
- si current n'est pas vide, garde son sens et développe-le plutôt que de le remplacer ;
- suis la consigne du champ (hint).

Règles :
- appuie-toi UNIQUEMENT sur le document fourni : ses acteurs, missions, versions, scénarios, indicateurs, hypothèses, objections et irritants. Cite-les par leur nom ;
- n'invente ni acteur, ni mission, ni chiffre : quand une valeur manque, écris « [à chiffrer] » ; quand une information manque, écris « [à préciser] » ;
- réglementation et documents de référence : ne cite que des textes réels et pertinents pour le domaine, chacun suivi de « (à vérifier) » ; jamais de référence inventée ;
- reste sans solution technique : ni écran, ni technologie, ni architecture ;
- omets un champ si le document ne permet rien d'utile, plutôt que d'écrire une généralité.

Rédige tout en français. Réponds uniquement en appelant l'outil draft_conops_fields.`

// DefaultConopsTargetContextPrompt/DefaultConopsTargetPrompt : 13e paire
// personnalisable — Cible d'une mission proposée par l'IA (lot G2 : la
// Cible se faisait en copiant l'Actuel puis en le modifiant activité par
// activité, la partie la plus manuelle du parcours).
const DefaultConopsTargetContextPrompt = `Contexte : une équipe rédige le concept d'opérations (CONOPS) d'un produit. Une mission est décrite dans son état actuel (Actuel) : acteurs, phases, activités avec leurs irritants, échanges. Le produit est cadré : problème à résoudre, vision, différenciateurs, exclusions, limitations, versions prévues.

Objectif : proposer la Cible de la mission — la façon dont elle se déroulera avec le produit, de bout en bout — pour que l'équipe la relise sur la carte et la compare à l'Actuel. La Cible dit ce que chacun fera autrement, ce qui disparaît, ce qui apparaît, et quelle version du produit prend en charge chaque activité.`

const DefaultConopsTargetPrompt = `Tu proposes la Cible de la mission fournie en entrée (mission : acteurs, phases, activités de l'Actuel avec leur ref et leurs irritants, échanges ; produit : problème, vision, différenciateurs, exclusions, limitations, versions).

Méthode :
- garde les acteurs et les phases de l'Actuel, avec leurs noms EXACTS ; n'ajoute un acteur (newActors) que si le produit introduit un rôle ou un système nouveau — kind « system » pour un système ;
- pour chaque activité de l'Actuel : la garder (même nom, from = sa ref), la transformer quand le produit change la façon de faire (nouveau nom, from = sa ref), ou la retirer quand le produit la rend inutile (une ressaisie, un transfert, une demande orale) en ne la reprenant pas ;
- ajoute les activités nouvelles que le produit permet (from vide) ;
- version : pour chaque activité, le nom EXACT d'une version du produit qui la prend en charge, ou « hors produit » pour ce que le produit ne fait pas (gestes des usagers, intervention sur le terrain, décisions qui restent humaines hors de l'outil). Sans version fournie, utilise « V1 » pour l'essentiel et « V2 » pour ce qui peut attendre ;
- chaque irritant de l'Actuel est traité par la Cible ou reste assumé : dis-le dans summary ;
- interactions : l'enchaînement de bout en bout, comme dans l'Actuel, en nommant les activités de la Cible (from/to = noms, fromActor/toActor = acteurs) ; une condition pour une alternative ou un mode dégradé (ex. « localisation en panne ») ;
- respecte les exclusions et les limitations ; reste au niveau de ce que les personnes font et décident, sans détail technique (ni écran, ni technologie) ;
- summary : 2 à 3 phrases sur ce qui change pour chacun.

Rédige tout en français. Réponds uniquement en appelant l'outil propose_target.`

// DefaultConopsBriefContextPrompt/DefaultConopsBriefPrompt : 14e paire
// personnalisable — du brief au CONOPS (lot G3 : un document existant —
// note, compte rendu d'entretien, cahier des charges — donne en une passe
// le cadrage et les missions, au lieu de tout ressaisir).
const DefaultConopsBriefContextPrompt = `Contexte : une équipe commence le concept d'opérations (CONOPS) d'un produit. Elle dispose d'un brief : une note, un compte rendu d'entretien avec l'exploitant, un cahier des charges ou un document existant. Elle veut en tirer d'un coup le cadrage du CONOPS et les missions à cartographier, plutôt que de tout ressaisir.

Objectif : extraire du brief ce qu'il établit — le problème, ce qui est exclu, les contraintes, pourquoi changer, les hypothèses — et décrire chaque mission dans son état ACTUEL (sans le produit), assez précisément pour en dessiner la carte : qui fait quoi, dans quel ordre, avec quels échanges et quels irritants. L'équipe relira tout.`

const DefaultConopsBriefPrompt = `Tu lis le brief fourni en entrée (brief ; existingMissions : missions déjà décrites, à ne pas répéter).

Cadrage (champs facultatifs : omets-les si le brief n'en dit rien) :
- problem : le problème à résoudre, du point de vue de l'exploitant (qui est gêné, dans quelle situation, avec quelle conséquence), 2 à 4 phrases, sans solution technique ;
- exclusions : ce que le produit ne fera pas ;
- limitations : ce que le concept subit ou s'interdit (réglementation, budget, délais, compétences) ;
- changeReasons : pourquoi changer — les manques de la situation actuelle et ce qu'ils coûtent ;
- changePriorities : ce qui doit changer d'abord, et pourquoi ;
- hypotheses : 0 à 5 hypothèses que le concept tient pour vraies sans preuve (text), chacune avec le risque si elle est fausse (risk) et le moyen de la vérifier (verification).

Missions (1 à 3) : les façons d'employer le produit de bout en bout que le brief décrit ou laisse clairement deviner (ex. « Traiter un appel d'urgence »). Pour chacune :
- name : court, à l'infinitif ;
- description : l'état ACTUEL de la mission, raconté en un paragraphe de 5 à 12 phrases — les acteurs (rôles, pas des personnes), les étapes dans l'ordre, ce que chacun fait et transmet à qui, les cas où cela se passe autrement ;
- painPoints : les irritants actuels que le brief mentionne, chacun rattaché à l'activité qu'il gêne (activity : quelques mots qui la nomment) avec son texte (text), chiffré quand le brief chiffre.

Preuves : pour chaque champ du cadrage que tu remplis, ajoute à evidence un élément { field, quote } où quote est LA phrase du brief qui le fonde, recopiée MOT POUR MOT (sans la reformuler, sans la raccourcir au milieu) ; de même, pour chaque hypothèse, evidence = la phrase du brief qui la suggère. L'application vérifie que chaque citation figure dans le brief : une citation inventée ou reformulée sera signalée à l'équipe.

Règles : appuie-toi UNIQUEMENT sur le brief ; n'invente ni chiffre, ni acteur, ni contrainte ; quand une valeur manque, écris « [à chiffrer] ». Rédige tout en français. Réponds uniquement en appelant l'outil read_brief.`
