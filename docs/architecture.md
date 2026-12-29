# Pulse.MissionMap — Architecture

Backend Go + frontend React, persistance en fichiers `.json` locaux. Un
seul utilisateur, pas de temps réel multi-utilisateur. Construit un
diagramme de processus (personas × phases × activités × interactions) à
partir de langage naturel assisté par LLM (Anthropic ou Mistral,
configurable), trace chaque activité vers des spécifications façon INCOSE
et des scénarios de test V&V. Chaque modification est sauvegardée
automatiquement côté frontend (débounce), sans action manuelle.

```
Frontend React (Vite) ── REST/JSON (localhost) ──> Backend Go
                                                       api/     (handlers HTTP)
                                                       service/ (orchestration)
                                                       storage/ (fichiers .json)
                                                       llm/     (Anthropic, Mistral)
                                                       domain/  (entités, validation)
                                                       config/  (config locale persistée)
```

- Chaque projet = `data/<project-id>/project.json` + `backups/`
  horodatés (écriture atomique). Les fiches persona d'acteur sont en plus
  répliquées dans `data/actor-profiles.json`, partagées par nom d'acteur
  entre projets — et entre l'Actuel et la Cible d'une même mission. À
  l'enregistrement, seule une copie réellement modifiée est publiée
  (différente du projet enregistré ET de la fiche partagée) : une copie
  restée telle qu'elle a été reçue n'écrase jamais une modification faite
  sur l'autre variante ou dans une autre mission ; un persona nouveau
  adopte la fiche existante de son nom, un nom encore inconnu
  l'initialise. L'écran Personas liste aussi les personas créés dans la
  Cible seulement (`ActorProjectRef.variant = "target"`).
- Le LLM est toujours appelé côté serveur (clé jamais exposée au
  navigateur) ; son résultat est relu/édité côté frontend avant
  sauvegarde, jamais écrit automatiquement.
- Le build React est embarqué dans le binaire Go (`go:embed`) — un seul
  exécutable.

## Modules Go (`internal/`)

```
domain/   — entités, validation, normalisation
storage/  — repository fichiers JSON
llm/      — clients multi-fournisseurs, schémas d'outils, prompts par défaut
config/   — configuration locale persistée
service/  — orchestration (CRUD projet, génération assistée)
robot/    — export des tests au format Robot Framework et connecteur
            « dossier local » (voir ci-dessous)
api/      — handlers HTTP, routing
```

### Export Robot Framework (`internal/robot`)

Les tests d'un produit sont exportés au format Robot Framework (6.0 ou
plus) : une suite `SSS-xxx.robot` par spécification, où chaque test V&V
devient une suite de mots-clés (action, « Vérifier que <résultat attendu> »,
« Vérifier le critère : … ») et chaque scénario Gherkin d'une User Story un
test BDD en français (`Language: French`, « Étant donné / Lorsque / Alors /
Et » — les préfixes reconnus dès RF 6.0). Tous les mots-clés sont déclarés
une fois dans `resources/<produit>.resource`, avec un corps `Skip` : un
test reste SKIP (jamais FAIL) tant que l'équipe n'a pas implémenté ses
mots-clés. Le générateur est côté serveur, source unique de l'archive et du
connecteur :

- `GET|POST /api/products/{id}/robot-export[?missionId=]` — archive zip
  (tout le produit, ou le périmètre de la Cible d'une mission) ;
- `POST /api/products/{id}/robot-sync` — écrit dans le dossier du projet
  Robot Framework du produit (`Product.robotFrameworkDir`) et renvoie un
  compte rendu.

Le corps POST peut porter le produit tel qu'affiché (modification de moins
de 900 ms pas encore enregistrée) ; il ne sert qu'à générer. Garde-fous du
connecteur : écriture seulement sous `MMM_ROBOT_ROOTS` (liste de chemins,
sinon le dossier personnel de l'utilisateur du serveur), liens symboliques
résolus et jamais suivis, écriture atomique ; un `.robot` sans la mention
« Généré par Pulse.MissionMap » appartient à l'équipe et n'est jamais
touché ; la ressource n'est jamais réécrite, seulement complétée des
mots-clés que rien ne couvre encore (définition existante, argument
intégré, préfixe BDD, ou déjà ajouté une fois — manifeste
`.pulse-missionmap.json`) ; les suites obsolètes ne sont supprimées que si
un envoi précédent de ce même produit les a écrites ; un dossier qui reçoit
les tests d'un autre produit est refusé.

## Modules React (`web/src/`)

```
components/       — briques d'UI génériques réutilisées entre écrans
features/
  nl-input/         — capture de texte libre, appel LLM, relecture avant commit
  process-diagram/  — diagramme swimlane, interactif (React Flow)
  project-shell/    — coquille applicative, onglets, export/import Excel
  products/         — produit (vision, KPI) et ses exigences : SSS INCOSE,
                      User Stories Gherkin, tests V&V, export Excel, chaîne
                      de génération SSS → US → tests (specPipeline.ts),
                      exécutée en tâche de fond par le shell
                      (specGeneration.ts) ; aussi
                      l'onglet de mission « Spécifications et VV »
                      (MissionSpecsPanel.tsx, vue restreinte à la Cible),
                      l'export Robot Framework (RobotFrameworkExport.tsx)
                      et les versions du produit / vue CONOPS
                      (productVersions.ts, ProductVersionsEditor.tsx), et
                      le CONOPS du produit (conops.ts et ses modules
                      conops*.ts, ConopsPanel.tsx, exportConops.ts) ;
                      missions du produit : source unique du parcours
                      (useLinkedMissions.ts)
  specifications/   — résolution d'un point de friction (SSS + test)
  actor-view/       — vue dynamique par persona, fiche persona
  actor-missions/   — vue transverse d'un persona entre projets
  settings/         — connexion LLM, prompts personnalisables
api/              — client REST vers le backend
```

## Modèle de données

`domain.Project` est l'objet racine, sérialisé tel quel sur disque et via
l'API. L'**activité** est l'entité pivot : position dans le diagramme
(persona, phase, sous-ligne/colonne), user stories, liens de traçabilité.
`Interaction` relie deux activités. Les exigences vivent sur
`domain.Product` (partagé par plusieurs missions) : `Specification` (typée
INCOSE, hiérarchie par `parentId`), `GherkinUserStory` (récit + scénarios
nominal / cas limites + critères d'acceptation, une ou plusieurs par
spécification) et `TestScenario` (préconditions, étapes, critères
d'acceptation ; cible une spécification et, en option, une de ses User
Stories). Seule la Cible d'une mission trace vers ces exigences
(`Activity.traceLinks`). `Project.Target` (`*ProjectVariant`, optionnel)
porte une seconde version — la cible — des mêmes 6 collections : une copie
indépendante complète qui reste partie de la même mission plutôt qu'un
second `Project` séparé. Détail exact des champs :
`internal/domain/project.go`.

### Versions du produit et vue CONOPS

`Product.versions` (`[{id, name}]`, dans l'ordre de livraison, créées par
l'utilisateur) et `Activity.productVersionId` (Cible) situent chaque
activité du processus global par rapport au produit : prise en charge à
partir d'une version, « Hors produit » (`out-of-product`), ou non précisée
(absent). Les activités référencent les versions par id : renommer ou
réordonner une version se répercute partout sans rien réécrire ; la
supprimer remet ses activités à « non précisée » dans toutes les missions
liées. Rien de dérivé n'est stocké : le filtre « Version » du diagramme
(périmètre du produit à une version, interfaces = interactions qui
franchissent sa frontière, synthèse) est recalculé à l'affichage
(`productVersions.ts`). La génération des SSS ignore les activités « Hors
produit » ; l'export/import Excel de la mission porte la version par nom.
Chaque activité porte son étiquette de version partout où elle sort de
l'outil : sur sa carte du diagramme (donc dans les exports PNG, variante
affichée ou rendue hors écran), dans l'export Excel des spécifications
(« … [V1] » sur chaque activité tracée, colonne « Versions » par SSS) et
dans l'export Robot Framework (documentation des activités tracées, tags
`version:<nom>` sur les tests de la suite : `robot --include "version:V1"`).
Code couleur par numéro de version : la couleur suit le rang de la version
dans l'ordre de livraison (`VERSION_PALETTE`, en boucle), dérivée et jamais
stockée — étiquettes et liserés des cartes, légende du filtre, numéros de
l'éditeur de versions, sélecteurs, cellule « Version » de l'export Excel de
la mission.

### CONOPS du produit

Onglet Produit › CONOPS : un OpsCon (ISO/IEC/IEEE 29148 — comment le
produit sera utilisé, vu par ses utilisateurs) par produit, un socle
commun puis la variante de chaque mission liée. Tout ce qui se déduit des
mission maps est assemblé à l'affichage (`buildConops`, conops.ts) :
périmètre par version et exclusions (« Hors produit »), situation actuelle
(variante Actuel : phases chiffrées, irritants), acteurs (personne ou
système, `Actor.kind`), systèmes voisins et interfaces, concept (Cible,
version de chaque activité, alternatives conditionnelles), impacts
Actuel → Cible, mesures d'efficacité (KPI). Seul le contexte que les
missions ne disent pas est saisi (`Product.conops` : problème, exclusions,
environnement, soutien, hypothèses, risques, journal des décisions,
validation par l'exploitant). Une liste de vérification reprend les
bonnes pratiques ; le même modèle est exporté en Word (.docx, `docx`
chargé à la demande).

Scénarios opérationnels (§6, `ConopsScenarios.tsx`) : 5 à 10 récits
codés SCN-001…, chacun rattaché à une mission (déclencheur, étapes,
résultat). Chaque étape pointe une activité de la Cible, un acteur, une
action et qui décide (une personne, le système, ou le système propose et
une personne valide ; par défaut selon le type de l'acteur). Création
depuis le chemin principal de la Cible (sans les branches atteintes
seulement par une alternative conditionnelle), ou proposition par l'IA
(`POST /api/generate-conops-scenarios`, 9e paire prompt/skill
personnalisable « Scénarios opérationnels »). Les SSS se lient au
scénario (proposées d'après les `traceLinks` des activités des étapes) et
les tests en découlent. « Lire pas à pas » parcourt la carte de la
mission étape par étape. Les liens sont tolérants : une mission, une
activité ou une SSS supprimée laisse un lien mort ignoré à l'affichage.

Boucle CONOPS → exigences → tests : chaque suite Robot Framework porte un
tag `scenario:SCN-xxx` par scénario lié à sa SSS (`robot --include
"scenario:SCN-001"`) ; la génération des SSS reçoit, pour chaque activité,
les étapes des scénarios qui la parcourent (`ActivityRef.scenarios`), pour
faire remonter les besoins des modes dégradés et du partage des décisions.
Annexe B : une fois validé par l'exploitant, le CONOPS se fige pour une
version du produit (`ProductConops.snapshots` : document et contexte
stockés tels quels, JSON opaque côté serveur) ; l'onglet signale quand le
document vivant a changé depuis la dernière version validée, et chaque
version figée se réexporte en Word.

Toujours à jour, une seule copie par mission (lot A de l'audit,
`useLinkedMissions.ts`) : le parcours entier (étapes, document,
indicateurs, KPI › Valeur des missions) et l'étape Exiger lisent les
missions du produit depuis une même source, tenue dans `ProductsScreen`.
Une mission n'est relue que si sa date de modification (`updatedAt` de la
liste des missions) a changé — après un enregistrement fait ailleurs, une
génération, ou au retour sur la fenêtre (modification dans un autre
onglet). La mission ouverte dans l'espace de travail du shell
(Cartographier) y figure telle qu'elle est en train d'être modifiée
(`MissionWorkspace.live`) et n'est jamais relue. Toute écriture du
parcours sur une mission (liens de traçabilité d'Exiger, rattacher /
délier, suppression d'une version) passe par `write` : sur la mission
ouverte, elle est appliquée à sa version en cours puis enregistrée par la
sauvegarde de l'espace de travail (`ProjectShell.writeOpenMission`) —
écrire à côté sur une copie relue était défait par la sauvegarde
automatique suivante ; sur une autre mission, affichage immédiat,
enregistrement, retour arrière en cas d'échec. Passer d'une mission à
l'écran Produits envoie d'abord la modification de mission en attente et
relit les produits (`ProjectShell.showProducts`). Pendant une relecture,
le contenu précédent reste affiché (« Mise à jour depuis les missions… »).

Le modèle du CONOPS est découpé en modules (`conops.ts` ne fait plus que
les réexporter) : `conopsDocument` (sections, `buildConops`),
`conopsHypotheses`, `conopsScenarios`, `conopsIndicators`,
`conopsChecklist`, `conopsNeeds`, `conopsChallenges`, `conopsSnapshots`,
et des aides internes (`conopsShared`, non réexporté).
Une étape de scénario liée à une activité ne recopie ni l'acteur, ni le
libellé, ni la décision : ils sont relus dans la mission
(`stepActorName`/`stepActionText`/`effectiveDecision`), seule une saisie
explicite les remplace. Sont repris : différenciateurs et piliers (§1),
frustrations des personas et acteurs en coulisses (§3), description,
exigences (SSS tracées) et Cible chiffrée (§5), irritants encore présents
dans la Cible (§8).

Carte et tableau de chaque mission (bloc `mapOrTable`) : état actuel au
§2 (activités, acteurs, irritants), Cible au §5 (activités, version,
exigences). Dans l'onglet, un bouton radio « Tableau / Diagramme » montre
l'un ou l'autre (diagramme en lecture seule, toujours à jour, molette
laissée au défilement de la page ; dernier choix mémorisé dans le
navigateur) ; dans le Word, la carte puis le tableau. Export Word : la
carte est rendue hors écran par le même mécanisme que l'export
PNG du diagramme (`exportOffscreenProjectToPng`, résolution plafonnée à
2400 px) ; une version figée n'a pas de carte (ses missions ont pu
changer), le document le dit à la place. « Qui fait quoi avec le
produit » (§3) est un récit par mission et par acteur : « [Acteur],
pendant la phase « [Phase] », fait « [Activité] » depuis « [précédente] »
([acteur]) pour « [suivante] » ([acteur]) — prise en charge par le
produit », d'après les échanges de la Cible. Mise en page : styles de
titres espacés (filet sous les sections), page de garde séparée,
listes et tableaux aérés, interligne explicite.

Scénarios sur la carte (diagramme Cible, `scenarioOverlay.ts`) : un
sélecteur « Scénario » à côté du filtre Version (exclusif de celui-ci)
affiche le parcours d'un scénario du CONOPS — numéro d'étape et icône
« qui décide » sur chaque carte parcourue, étape courante renforcée,
échanges empruntés épaissis, reste estompé ; deux étapes consécutives
sans échange dessiné sont reliées en pointillé orangé (ce que la carte ne
dit pas encore), les étapes hors carte sont listées. Lecture ◀ ▶ avec
recadrage sur l'étape. Hors scénario, chaque carte porte un repère
« SCN ×n » ; la fiche d'activité liste les scénarios qui la parcourent
(« Voir sur la carte », « Ouvrir dans le CONOPS »). Depuis le CONOPS,
« Voir sur la carte » ouvre la Cible de la mission sur le scénario. Aucune
donnée nouvelle : tout est lu dans `Product.conops.scenarios`. Le même
rendu (diagramme en lecture seule) fournit au Word l'image du parcours de
chaque scénario (§6).

Les scénarios d'une mission sont aussi éditables dans son onglet Édition
(Cible) : section « Scénarios opérationnels (CONOPS) »
(`MissionScenariosSection.tsx`), même éditeur limité à la mission, mêmes
données que le CONOPS, enregistrées avec le produit (`useProductAutosave`).

Deux rendus du même modèle (`buildConops(product, missions, { document })`) :
l'onglet, outil de travail, garde ses listes et montre les exclusions
(activités « Hors produit ») pour vérifier le périmètre ; le Word et la
version validée figée utilisent le mode document — texte rédigé sans
puces (hypothèses et risques numérotés H1…/R1…), et rien de ce qui est
hors produit : ni activité, ni acteur qui n'a que du hors produit, ni
irritant, alternative ou étape de scénario qui s'y rattache ; cartes de
la Cible sans ces activités. Les échanges à la frontière restent, vus
côté produit (activité du produit, sens, échange, partenaire).

### Parcours CONOPS du produit (refonte ergonomique)

Un produit = un CONOPS = un parcours en 6 étapes (`journey.ts`,
`ProductJourney.tsx`), à la place des anciens onglets Stratégie /
Spécification et VV / CONOPS :

1. **Cadrer** — deux sous-onglets : « Cadrage du CONOPS » (`CadragePanel` :
   indicateurs, problème, exclusions et limitations côte à côte,
   hypothèses en tableau — état modifiable sur place — avec une fiche par
   hypothèse, autres risques) et « Stratégie produit » (vision,
   différenciateurs et piliers côte à côte, versions, KPI) ;
2. **Cartographier** — missions rattachées, et pour chacune ses cartes
   Actuel et Cible (tableau ou diagramme) ; on les modifie dans la mission ;
3. **Scénariser** — scénarios opérationnels (éditeur unique côté produit,
   aussi ouvert dans l'onglet Édition d'une mission) ;
4. **Éprouver** — relire les scénarios sur la carte ;
5. **Rédiger** — le document CONOPS : le cadrage et les scénarios y sont en
   lecture, avec « Modifier — étape n » ; validation, figeage, Word ;
6. **Exiger et essayer** — SSS, User Stories, tests, Robot Framework.

La Cible d'une mission reste l'ancrage des scénarios (ils décrivent le
système futur), mais son absence ne bloque plus rien (lot B de l'audit,
`TargetPrerequisite.tsx`) : Scénariser, la fiche d'un scénario et
Éprouver disent « À faire après la Cible » et proposent « Créer la Cible
de « X » » sur place (copie de l'Actuel, puis même chaîne SSS → User
Stories → tests que « + Créer la cible », `ProjectShell.createTargetFor`
via `MissionWorkspace.createTarget`) ; un scénario s'écrit avant la Cible
et ses étapes s'y relient ensuite ; la revue grisée dit pourquoi et mène à
l'étape 3 ; les bonnes pratiques qui portent sur la Cible (périmètre,
couverture) sont marquées « à faire après la Cible » (`ConopsCheck.after`)
plutôt que comme de simples manques.

Chaque contrôle de bonne pratique (`conopsChecklist`) est rattaché à une
étape (`CHECK_STEP`) : la barre du parcours affiche ✓ ou n/m par étape.
La barre est dessinée comme un graphe git en lecture linéaire : un tronc,
un nœud par étape (losange pour la gate de revue « Éprouver »), les
CONOPS figés en tags de version sur « Rédiger », le nombre d'éléments
produits sous chaque étape (pas de branches : une seule lecture, de
gauche à droite).

En-tête commun du parcours, sur une ligne : le nom du produit en titre
(éditable, `.product-name-input`) et un seul menu burger
(`.products-menu-trigger`) qui regroupe les actions sur les produits :
« Changer de produit » (liste, produit courant coché), « + Nouveau
produit » et « Supprimer le produit… ». Sans aucun produit, l'écran
propose directement « + Nouveau produit ». Sous le
parcours, la question de l'étape tient sur une ligne discrète
(`StepIntro`).

**Hypothèses qualifiées** (`ProductConops.hypotheses`, étape 1) : énoncé,
risque si elle est fausse, moyen de vérification, état (à vérifier /
vérifiée / tombée) et scénario de rechange (`scenarioId`, lien tolérant ;
le lien vit côté hypothèse, source unique). Les anciennes hypothèses en
texte libre (`assumptions`) sont reprises à la lecture (`migrateHypotheses`,
client.ts) en HYP-001… « à vérifier ». Une hypothèse **tombée** affiche une
alerte (`fallenAlert`) en entier là où elle se traite, s'éprouve et se lit
(Cadrer, Éprouver, Rédiger — et au §8 du document), et ailleurs une
pastille rouge sur le nœud 1 du parcours, le texte en infobulle
(`JourneyNav`, prop `alerts`) : le CONOPS est à réviser, en partant du
scénario de rechange. `limitations` (§1) dit ce que
le concept subit ou s'interdit.

**Fiche de scénario** (étape 3) : famille d'un CONOPS système (`kind` :
nominal, load = charge, exception, failure = panne, maintenance ; les
anciens degraded/exceptional sont relus en exception par
`normalizeScenarioKind`), pourquoi (`rationale`), déclencheur, étapes,
point de décision (`decisionPoint` : qui, quand, sur quelle information),
résultat, critère de succès, besoins révélés (`needs`, chacun pouvant
porter la SSS qui en naît). Une **option écartée** (`status: discarded` +
`discardReason`) sort du récit, des cartes (`missionScenarios`), du
pipeline SSS et des tags Robot Framework, mais reste listée en annexe B
« Options écartées ». L'étape 3 se lit en deux temps
(`ConopsScenarios.tsx`) : sans mission, ou sans mission dotée d'une
Cible, un bandeau dit ce qui manque et mène à Cartographier ; « Nouveau
scénario » reste possible dès qu'une mission existe. Puis une **vue
d'ensemble** — indicateurs
(`scenarioIndicators` : scénarios retenus, missions couvertes, activités
du produit parcourues — les non parcourues au survol —, cas couverts —
au moins un scénario par famille et par mission, les cases vides au
survol —, fiches complètes, besoins révélés), couverture mission ×
famille (`scenarioCoverage`, case orangée = à couvrir), tableau des
scénarios, options écartées — puis la **page d'un scénario** (fiche en
blocs, tableau d'étapes à en-têtes, et sous lui le **parcours sur la
carte**, toujours visible et à jour pendant la saisie ; exigences et
tests liés et lecture pas à pas dans le menu « Consulter », chaque
panneau ayant un « ← Retour à la fiche du scénario »). La proposition IA vise
l'ensemble ou une case mission × famille (contexte `focus`), avec les
hypothèses du cadrage.

**Éprouver** (étape 4, `EprouverStep.tsx`) : revue contradictoire — l'IA
joue l'équipe rouge (`POST /api/review-conops`, 10e paire de prompts
personnalisable `conopsReview`/`conopsReviewContext`, outil
`challenge_conops`) ; chaque objection (`ProductConops.challenges`, codes
OBJ-001…, catégories panne / situation non couverte / hypothèse fragile /
point de décision / désynchronisation) se tranche : retenue, acceptée
comme risque (reprise au §8) ou écartée, avec sa raison. « Créer un
nouveau scénario » crée le scénario à rédiger (`scenarioFromChallenge`) et
retient l'objection ; « Écarter l'objection » la classe écartée. Une
objection qui vise un scénario (SCN-… dans sa cible) se consulte avec lui
(« Consulter SCN-… ») : l'objection en tête, modifiable, puis le scénario
en tableau et sur la carte, avec « Modifier ce scénario — étape 3 ». Pas de matrice de synchronisation : retirée car les mission
maps sont déjà des couloirs acteurs × phases ; l'activité non parcourue
se lit dans l'indicateur de l'étape 3 et sur la carte du scénario, les
décisions par acteur au §3.

**Rédiger** (étape 5) : le document suit le parcours — §1 mission,
périmètre, limitations et hypothèses (l'alerte « hypothèse tombée » ouvre
le §1), §6 fiches de scénario retenues, §8 impacts et risques (dont ceux
acceptés à la revue), annexes A journal des décisions, B options écartées
(scénarios et objections, avec leur raison), C validation et versions
figées. L'étape a
deux modes (`ConopsPanel`, choix mémorisé) : « Aperçu » — le document en
lecture, une section à la fois ou le document entier, choisie dans un
sommaire latéral qui donne l'état de chaque section (✓ ou nombre
d'éléments à compléter) — et « À compléter » — seulement ce qui se saisit
ici (environnement, soutien, décisions, validation et versions figées ;
« Valider et figer… » y mène). Les bonnes pratiques sont groupées par
étape, repliées. Le
bandeau « Prêt à valider » (`conopsReadiness`, journey.ts) dit si toutes
les bonnes pratiques sont tenues (hors la validation elle-même), sinon ce
qui reste à reprendre, par étape, avec un lien vers elle — sans rien
bloquer.

**Exiger et essayer** (étape 6) : cinq tuiles d'état (exigences et
approuvées, User Stories, tests, exigences testées k/n, besoins à
traduire), puis des sous-onglets — « Besoins → exigences (n) »,
Spécifications, User Stories, Tests V&V et « Export et Robot Framework »
(export Excel et dossier Robot Framework, rangés hors du chemin courant :
on y vient une fois les exigences écrites) ; au bout de la rangée, le
sélecteur « Mission » restreint listes et exports à une mission. Le volet
Besoins et le volet
Export sont propres à l'étape (`pane` dans `ProductSpecVVPanel`) et se
referment quand la visite guidée ou un lien de traçabilité impose un
sous-onglet. « Besoins révélés par les scénarios »
(`RevealedNeeds.tsx`, `revealedNeeds`) liste les besoins des scénarios
retenus ; « Créer la SSS » (`specFromNeed`) ajoute un besoin partie
prenante en brouillon (texte du besoin, justification = le scénario), le
lie au scénario (donc aux User Stories, aux tests et au tag Robot
Framework `scenario:`) et au besoin (`ConopsNeed.specificationId`, affiché
« → SSS-00n » dans la fiche). Bonne pratique « Chaque besoin révélé a sa
SSS ».
Rien n'est bloquant. Navigation centrée produit : l'accueil liste les
produits (« Ouvrir le parcours ») ; la barre latérale liste tous les
produits (même sans mission), libellés « Produit xxx », avec leurs
« Mission yyy » dessous, et en bas Personas et Options — les boutons
Missions et Produits ont été retirés (doublons de la liste). Le champ du
haut crée un PRODUIT (« Nouveau produit… ») et ouvre son parcours ; ses
missions se créent à l'étape Cartographier. Les missions sans produit
déjà existantes restent listées sous « Sans produit ».
Nom affiché dans l'interface : Pulse.ConOps (le marqueur « Généré par
Pulse.MissionMap » des suites Robot Framework, qui protège les fichiers
de l'équipe, et les exports restent inchangés). L'en-tête d'un groupe ouvre le
parcours du produit ; une mission liée s'ouvre dans ce parcours (voir
« Convergence vers le parcours »).

**On reste dans le parcours** : l'étape Cartographier a un onglet par
mission et, dans chacune, les sous-onglets « Carte / Édition ». La Carte
fusionne l'ancienne carte en lecture et le diagramme : le diagramme
éditable de la mission, Actuel ou Cible par la même barre que l'écran
Mission (`variantRow`), avec une bascule Diagramme / Tableau (choix
mémorisé, partagé avec le CONOPS ; tableau calculé sur la mission en
cours d'édition : `currentMapTable` / `targetMapTable`). « Comparer »
affiche la comparaison Actuel / Cible sur place (`journeyCompare`), sans
quitter le parcours. Les missions se créent ici : « + Ajouter une
mission », au bout des onglets de missions, ouvre un panneau pleine
largeur (`MissionsPanel`) avec un choix en tête — « Nouvelle mission »
(un nom, « Créer la mission » : elle naît rattachée au produit et s'ouvre
vide avec le panneau Générer, `handleCreateMission`) ou « Mission
existante » (une ligne par mission, « Sans produit » d'abord puis celles
d'un autre produit, bouton « Rattacher » ; la mission rattachée s'ouvre
dans son onglet) — et, repliée en pied, « Missions de ce produit —
délier ». Le panneau est ouvert d'office tant que le produit n'a aucune
mission. Créer ou supprimer la Cible rafraîchit la liste des missions :
Scénariser, Éprouver… la voient aussitôt.
Carte et
Édition sont
l'espace de travail de la mission, fourni par le shell
(`MissionWorkspace` : `loadMissionInJourney` + `renderMissionWorkspace`,
même état que l'écran Mission — variante, sauvegarde automatique) et rendu
dans l'étape ; ses renvois (« Ouvrir dans le CONOPS », puce SSS) changent
d'étape dans le parcours même. En Scénariser (page du scénario) et en
Éprouver (« Voir sur la carte », objection consultée), le parcours du
scénario s'affiche sur la carte Cible, sur place (`ScenarioMapFigure`,
lecture seule) ; dans l'onglet Édition d'une mission, « Consulter › Voir
sur le diagramme de la mission » ouvre le diagramme de la mission.

**Convergence vers le parcours** : une mission rattachée à un produit
s'ouvre toujours dans le parcours de son produit (barre latérale, liens
« activité » d'Exiger, « Ouvrir cette mission » de l'écran Personas :
`openMissionInJourney` → Cartographier, onglet de la mission, sous-onglet
Carte, Édition ou Personas ; `initialCarto` côté `ProductsScreen`). Un
filet de sécurité renvoie au parcours si l'écran Mission se retrouve sur
une mission rattachée. L'espace de la mission y porte ce que portait
l'écran Mission : « Générer (langage naturel) » (texte ou PDF, ouvert
d'office pour une mission vide), le menu ☰ (export / import Excel,
historique des versions), Comparer, et le sous-onglet Personas
(`ActorView`). L'onglet « Spécifications et VV » de la mission et la
section scénarios de son Édition ont disparu : Exiger a un sélecteur
« Mission » (listes et exports restreints à ce que trace la Cible de la
mission, modifications fusionnées dans le produit par `mergeScoped`,
« Reprendre une spécification du produit »), et les scénarios se
modifient à l'étape 3.

**Écran Mission** (missions sans produit) : le nom de la
mission en titre — seul champ de renommage de l'écran (l'Édition ne le
répète pas : `showName` de `ProjectEditor` ; il reste dans l'Édition du
parcours, sans titre) —, un bandeau qui invite à la rattacher à un
produit, puis les onglets Édition, Diagramme, Vue par persona
(Édition avant Diagramme : demande utilisateur antérieure, conservée).
« Générer (langage naturel) » n'est plus un onglet mais une action, à
droite des onglets : elle ouvre le panneau de génération (texte ou PDF,
`NlInput`) en tête de l'Édition, où l'ébauche se relit ; le panneau se
referme après une génération réussie. Onglet d'arrivée : le Diagramme si
la mission a du contenu, sinon l'Édition avec le panneau ouvert
(`isEmptyMission`, `generateOpen` dans `ProjectShell`). La bascule
Actuel / Cible est la même barre (`variantRow`) que dans Cartographier.

### Prise en main (lot C de l'audit)

- **Visite guidée** (`onboarding/tourSteps.ts`, 9 étapes) : sur le
  parcours du produit de démonstration (« Le Bistrot Rapide », jamais
  enregistré — `tourDemoProject.ts`, enrichi d'un problème, d'une
  hypothèse, de deux scénarios et d'une objection) : accueil, le parcours,
  une étape par étape du parcours, puis le glossaire. L'ancienne visite
  (11 étapes) passait par l'écran Mission. Pendant la visite,
  Cartographier tire ses onglets de la mission de démonstration
  (`demoMissionProjects`), absente de la liste du shell.
- **Glossaire** (`help/glossary.ts`, `help/Glossary.tsx`) : une seule
  source pour le panneau (barre latérale › « Glossaire », filtrable),
  les termes cliquables `<Term>` (soulignés en pointillé, définition au
  survol, glossaire au clic) et, au lot D, l'annexe du document.
- **Aide de chaque étape** (`help/StepHelp.tsx`) : « À quoi sert cette
  étape ? » sous la question de l'étape, replié — pourquoi, ce que l'on
  produit, un exemple tiré du cas 112.
- **Exemple 112** (`help/emergencyExample.ts`) : « Centre d'appels
  d'urgence 112 », un CONOPS déjà avancé (problème, exclusions,
  hypothèses, une mission Actuel → Cible versionnée V1/V2, quatre
  scénarios dont une option écartée, une objection tranchée), chargé
  depuis Options ou l'écran d'accueil et ENREGISTRÉ comme un produit
  ordinaire (modifiable, supprimable). Builders purs, testés.

### Conformité aux normes (lot D de l'audit)

Le document suit désormais ce que l'IEEE 1362 / ISO/IEC/IEEE 29148
demandent et qui manquait, sans renuméroter les sections existantes
(renvois « §n » des écrans et versions figées inchangés) :

- **§2 — Justification du changement** (IEEE 1362 §4) : pourquoi changer,
  priorités entre les changements, changements envisagés mais non
  retenus (`changeReasons`, `changePriorities`, `changesNotRetained`) —
  saisis à l'étape Cadrer (bloc « Justification du changement »), en
  lecture dans Rédiger avec « Modifier — étape 1 ».
- **§5 — Modes de fonctionnement** (IEEE 1362 §5.4) : `modes` (nom,
  description, scénarios qui l'illustrent, liens tolérants), édités à
  l'étape Scénariser (`ConopsModes.tsx`, « Proposer depuis les familles
  des scénarios » : normal / dégradé / maintenance, `suggestedModes`).
- **§10 — Analyse du système proposé** (IEEE 1362 §8) : avantages,
  inconvénients et limites, alternatives au niveau du concept et
  compromis (`advantages`, `disadvantages`, `alternatives`, saisis dans
  Rédiger), complétés de ce que les étapes ont déjà établi : gains visés
  (KPI départ → cible), limitations du cadrage, objections acceptées comme
  risque ou retenues, options écartées (annexe B).
- **Annexe D — Glossaire** : termes propres au produit (`glossary`,
  « Terme : définition ») et notions de la méthode que le document
  emploie (repérées dans son texte, depuis `help/glossary.ts`).
- **Annexe E — Documents de référence** (`references`).
- Bonnes pratiques ajoutées : justification (Cadrer), modes (Scénariser),
  analyse et références (Rédiger).

Côté serveur, ces champs sont déclarés dans `domain.ProductConops` (sans
eux, ils étaient perdus à la première sauvegarde).

Export : **Word à la charte** de l'organisation (`exportCharter.ts`,
« Charte de l'export… » dans Rédiger) — organisation et logo en page de
garde, mention de diffusion en en-tête et pied de page, numéros de page,
police et couleur des titres ; gardée dans le navigateur (`localStorage`)
tant qu'il n'existe pas de paramètres partagés. **PDF** : « Imprimer /
PDF » affiche le document entier puis ouvre l'impression du navigateur ;
une feuille de style d'impression (`body.printing-conops`) n'imprime que
le document.

### Travail à plusieurs, sans comptes (lot E1 de l'audit)

- **Protection contre l'écrasement** (`internal/api/concurrency.go`) :
  chaque onglet s'identifie (`X-Client-Id`, `api/client.ts`) et dit sur
  quelle version il a travaillé (`X-Base-Updated-At`). Le serveur refuse
  l'enregistrement d'une mission ou d'un produit (409, avec la version
  enregistrée) si cette version a été remplacée depuis par UN AUTRE
  client ; un onglet qui enchaîne ses propres sauvegardes n'est jamais
  bloqué. Côté écran : bandeau « modifié ailleurs » (`.conflict-banner`)
  — « Recharger la version enregistrée » ou « Garder ma version »
  (`X-Force-Overwrite`) ; la sauvegarde automatique est suspendue en
  attendant (pas de nouvel essai qui écraserait l'autre version). Une
  écriture de la source des missions (`useLinkedMissions.write`) refusée
  affiche la version enregistrée et le dit. Sans en-têtes (scripts,
  anciens clients) ou après un redémarrage du serveur (auteurs gardés en
  mémoire) : pas de vérification.
- **Commentaires par section** (`SectionComments.tsx`,
  `ProductConops.comments`) : dans Rédiger, sous le titre de chaque
  section ; signés du nom saisi (gardé dans le navigateur) ; « Marquer
  comme traité » ; le sommaire signale les sections avec des commentaires
  en suspens (💬n). Hors du Word (notes de travail).
- **Circuit de relecture** (`ReviewCircuit.tsx`, `conopsReview.ts`,
  `ProductConops.review`, annexe C « Relecture et validation par
  l'exploitant ») : Brouillon (un relecteur nommé par rôle : exploitant
  obligatoire, MOA et maîtrise d'œuvre facultatifs) → « Soumettre en
  relecture » → avis de chacun (approuve / demande des modifications, avec
  commentaire) → tous d'accord : « Valider le CONOPS (exploitant) »
  (renseigne la validation, puis figer une version comme avant). Repris
  dans le Word (tableau des relecteurs et de leurs avis).
- Bonnes pratiques ajoutées : relu et approuvé, aucun commentaire en
  suspens (étape Rédiger).

Sans comptes, un avis est saisi par la personne au clavier sous le nom du
relecteur : le circuit trace qui a dit quoi, il ne l'authentifie pas —
c'est l'objet du lot E2 (comptes, rôles, droits), qui suppose de décider
de l'hébergement.

### Un document qui se lit (lot F de l'audit contradictoire)

Second audit, sur le Word réellement exporté de l'exemple 112 : le
document « se lit comme un export de base de données ». Corrigé (F1-F2) :

- **Texte rédigé** (`conopsShared.ts`) : un texte saisi repris au milieu
  d'une phrase perd sa majuscule (`mid`, `lowerFirst` — sauf sigle ou mot
  en capitales : SAMU, AML, V1) ; plus de « activité(s) », « étape(s) »
  (`nb`) ; élision « d'Appelant » (`deName`). Arbitrage : un nom propre en
  tête d'un texte saisi peut être mis en minuscule (rare, coût faible).
- **§3 Acteurs** : les acteurs qui n'utilisent pas le produit mais prennent
  part à l'opération (l'appelant, les moyens de secours) n'étaient plus
  nommés nulle part dans le Word. Ils ont leur tableau « Autres acteurs de
  l'opération » (`operationOnly`), à l'écran comme dans le Word ; leurs
  échanges avec le produit restent au §4 (interfaces).
- **§3 Qui fait quoi** : dans le Word, un paragraphe par acteur — ses
  activités phase par phase avec la version qui les prend en charge, puis
  ce qu'il reçoit et transmet aux AUTRES acteurs, sans doublon
  (`actorParagraph`). L'écran garde le format activité par activité
  (demande antérieure).
- **Annexe F — Traçabilité des scénarios** : scénario → exigences (SSS) →
  tests, en un tableau ; remplace la ligne « Exigences : aucune ; tests :
  aucun » répétée sous chaque scénario du Word (l'écran la garde, au
  plus près de la saisie).
- **Texte de référence relu** (`conopsDocumentText.test.ts`,
  `__snapshots__/conops-112.txt`) : le CONOPS de l'exemple 112 en mode
  document, figé ; toute modification du texte produit apparaît en
  différence à relire avant de l'accepter (`vitest -u`). Aucun test ne
  lisait jusque-là le texte produit — d'où des défauts invisibles aux
  tests unitaires.

Contrôles de substance et relecture du document (F3) :

- **La liste mesure la substance, pas seulement le remplissage**
  (`conopsChecklist.ts`) : problème, raisons du changement, avantages et
  inconvénients comptent à partir d'une phrase complète (`isSentence`,
  6 mots) ; critères de succès vérifiables — un seuil chiffré ou un
  quantificateur absolu, « aucun », « chaque »… (`isMeasurable`,
  contrôle `successMeasurable`, étape Scénariser) ; mesures d'efficacité
  chiffrées (`moe`) et rattachées à la phase ou l'activité de la Cible
  où elles se mesurent (`moeMeasured`, étape Cartographier). Heuristiques
  simples, dites dans le libellé du contrôle. Arbitrage : 8 mots
  refusaient « Le client attend 10 minutes pour commander. » — seuil à 6.
- **Relecture du document par l'IA** (« Faire relire (IA) » dans Rédiger) :
  le texte du Word, section par section (`conopsText.ts`,
  `conopsProofreadContext`), part à `POST /api/proofread-conops`
  (`GenerateService.ProofreadConops`, outil `proofread_conops`, 11e paire
  de prompts personnalisable : `conopsProofread` / `conopsProofreadContext`).
  L'IA relit en exploitant : clarté, jargon, cohérence entre sections,
  affirmations invérifiables, manques — pas les « [À compléter] », déjà
  connus. Ses remarques deviennent des **commentaires de section signés
  « Relecteur IA »** (`withAiRemarks`), traités comme ceux d'un relecteur
  humain (💬 au sommaire, « Marquer comme traité », bloquent « prêt à
  valider ») ; une nouvelle relecture remplace celles encore en suspens.
  Le serveur écarte une remarque qui vise une section absente ou vide.
  Distincte de la revue contradictoire (étape Éprouver), qui attaque le
  concept et non l'écrit.

Impacts, versions, glossaire et PDF (F4-F5) :

- **§8 — Impacts rôle par rôle** (`conopsImpacts.ts`, `roleImpacts`) : à la
  place de « 8 activités ajoutées et 7 retirées », un tableau Rôle / Ne
  fait plus / Fait autrement / Nouveau. Rapprochement par NOM d'acteur
  puis d'activité (une Cible saisie à part n'a pas les identifiants de
  l'Actuel) ; « fait autrement » = même acteur, nom qui prolonge l'ancien
  ou même verbe dans la même phase. Un rapprochement manqué se lit « ne
  fait plus » + « nouveau », jamais une perte silencieuse. Dans le Word,
  les acteurs de l'opération (hors produit seulement) n'y figurent pas
  (ils sont au §3) ; l'écran les montre.
- **§8 — Impacts sur l'organisation et pendant la transition** (IEEE 1362
  §7) : `organizationalImpacts`, `transitionImpacts` (déclarés côté Go),
  saisis dans Rédiger ; bonne pratique « impacts » (étape Rédiger).
- **Ce qui a changé depuis la version figée** (`conopsChanges`,
  annexe C) : sous « Modifié depuis la dernière version validée », la
  liste des lignes ajoutées et retirées, section par section — l'exploitant
  ne relit que cela pour revalider. Une version figée d'une forme
  antérieure est lue au mieux (bloc illisible ignoré).
- **Annexe D** : chaque notion a une définition pour le LECTEUR du
  document (`GlossaryEntry.doc`), sans parler de l'outil (« parcours en
  6 étapes », « partagée par nom », « alimente le §2 ») ; l'aide de
  l'application garde la sienne. Un test refuse le retour de ce jargon.
- **PDF** : en-tête (titre du document, organisation et mention de
  diffusion de la charte) et pied de page (mention, « Page n / N »)
  injectés le temps de l'impression (`printPageCss`, boîtes de marge
  `@page` — Chromium ≥ 131, Firefox ≥ 138).

### Aller vite avec l'IA (lots G de l'audit « simplifier, automatiser »)

Audit : l'IA écrivait des morceaux (carte Actuel, scénarios, objections,
relecture, SSS…) derrière 9 boutons sur 6 écrans ; les 21 champs rédigés du
document et la Cible se faisaient à la main. Principe retenu : l'IA rédige
le brouillon, la personne relit et décide.

**G1 — premier jet des champs** (`conopsDraft.ts`,
`POST /api/draft-conops-fields`, outil `draft_conops_fields`, 12e paire de
prompts `conopsDraft` / `conopsDraftContext`) :

- « ✨ Combler les manques (n) » (Rédiger) : tous les champs du document
  encore vides ; « ✨ Réparer (IA) » sur une bonne pratique en échec : ses
  champs, vides ou trop sommaires (`CHECK_FIELDS`, `fieldsToRepair`).
- L'IA part du texte du document (même rendu que la relecture) : elle cite
  acteurs, missions, scénarios, KPI ; elle n'invente ni chiffre (« [à
  chiffrer] ») ni information (« [à préciser] ») ; une référence
  réglementaire porte « (à vérifier) » ; elle omet un champ plutôt que
  d'écrire une généralité. Le serveur ne garde que les champs demandés,
  non vides, une fois.
- **Marquage** : `ProductConops.aiPending` (« field:<clé> », déclaré côté
  Go) — badge « ✨ Proposé par l'IA — à relire » sous le champ (Rédiger et
  Cadrer), ✨n au sommaire. Modifier le champ ou « Valider » le fait sien.
  Bonne pratique `aiReviewed` : « prêt à valider » exige qu'il n'en reste
  aucune.
- Jamais rédigés par l'IA : la validation (Validé par / Le) et les
  anciennes hypothèses en texte libre.

**G2 — Cible proposée par l'IA** (`conopsTarget.ts`, `POST /api/propose-target`,
outil `propose_target`, 13e paire de prompts `conopsTarget`) :

- « ✨ Proposer la Cible de « … » (IA) » dans Cartographier (mission sans
  Cible), Scénariser et Éprouver (à côté de « Créer la Cible », la copie de
  l'Actuel). L'IA reçoit l'Actuel (activités avec leur `ref` et leurs
  irritants, échanges), le cadrage (problème, vision, différenciateurs,
  exclusions, limitations) et les versions ; elle garde, transforme
  (`from` = ref), retire ou ajoute des activités, donne à chacune sa
  version ou « hors produit », et l'enchaînement.
- `targetFromProposal` : une activité reprise garde son identifiant (liens
  KPI, traçabilité, comparaison Actuel → Cible), ses irritants seulement si
  elle est inchangée ; « V1 » se rapproche de « V1 — … » ; une version
  inconnue est créée sur le produit ; un acteur nouveau (`kind` système)
  est ajouté ; un échange non résolu est écarté. Une mission qui a déjà sa
  Cible n'est jamais écrasée.
- Marquage `target:<mission>` dans `aiPending` : bandeau « La Cible de … a
  été proposée par l'IA » (avec le résumé de l'IA) sur le parcours, « Voir
  la carte », « Valider la Cible ». Une Cible proposée puis supprimée ne
  bloque plus (`pendingProposals`).
- Arbitrage : la chaîne SSS → User Stories → tests que lance « Créer la
  cible » n'est pas déclenchée ici (la Cible doit d'abord être relue).

**G4 — tout préparer par l'IA, et une file « À valider »**
(`conopsAutopilot.ts`, `aiQueue.ts`, `AiAssistantBar.tsx`) :

- « ✨ Tout préparer par l'IA » (barre de l'IA, en tête de chaque étape) :
  Cible des missions → scénarios opérationnels → revue contradictoire →
  champs du document → relecture, en tâche de fond, dans l'ordre où elles
  dépendent les unes des autres. Chaque étape ne tourne que si elle a un
  sens (mission sans Cible ; moins de 5 scénarios retenus ; pas encore de
  revue ; champs vides) ; une étape en erreur n'arrête pas les suivantes.
  Avancement affiché étape par étape. Résultats appliqués au produit le
  plus récent ; changer de produit interrompt.
- **File « ✨ À valider (n) »** : chaque proposition encore à relire —
  champs (« field:… »), Cibles (« target:… »), scénarios (« scenario:… »,
  aussi ceux de « Proposer des scénarios ») — avec « Voir » (l'étape où
  elle se relit), « Valider », « Rejeter » (champ vidé, scénario supprimé,
  Cible retirée de la mission après confirmation) et « Tout valider ».
  À côté : objections à trancher et remarques du relecteur IA, avec leur
  lien. Modifier un scénario proposé le fait sien.
- Le bandeau de la Cible proposée (G2) ne s'affiche plus qu'à l'étape
  Cartographier : la file le remplace ailleurs.

**G3 — du brief au CONOPS** (`conopsBrief.ts`, `POST /api/read-brief`,
outil `read_brief`, 14e paire de prompts `conopsBrief`) :

- « ✨ Partir d'un brief » (barre de l'IA) : un texte collé ou importé
  (.txt, .md, .pdf — texte natif ou OCR, `nl-input/pdfText.ts`), 20 000
  caractères au plus. L'IA en tire le cadrage (problème, exclusions,
  limitations, pourquoi changer, priorités), 0 à 5 hypothèses (risque,
  vérification) et 1 à 3 missions décrites dans leur état ACTUEL avec
  leurs irritants ; elle n'invente rien (« [à chiffrer] »).
- Chaque mission est créée, rattachée, cartographiée par la génération
  existante (`generateAndMerge`) ; ses irritants se rattachent aux
  activités par nom puis par racine de mot (`attachPainPoints`) — un
  irritant sans activité reconnue est perdu plutôt que mal placé.
- Puis l'enchaînement de G4 (Cible, scénarios, revue, champs, relecture) ;
  l'avancement montre aussi « Lecture du brief » et « Cartes des
  missions ».
- Le cadrage tiré du brief ne remplace jamais un champ déjà saisi ; une
  hypothèse déjà présente n'est pas dupliquée ; champs et hypothèses
  arrivent « à valider » (« hypothesis:<id> », modifiée = faite sienne,
  rejetée = supprimée).

**Mode Express et simplification** (`ExpressJourney.tsx`) :

- **Express par défaut** : trois écrans — *Décrire* (le brief, les
  missions du produit, « Tout préparer par l'IA », l'avancement),
  *Vérifier* (ce qui manque encore pour valider, avec « Régler — étape n » ;
  la file « À valider » ; objections et remarques), *Exporter* (le
  document : Word, PDF, relecture, validation). Ouverture sur « Vérifier »
  pour un produit qui a déjà des missions.
- **Mode Expert** : le parcours en 6 étapes, à un clic (« Mode expert
  (6 étapes) », choix gardé dans le navigateur, `mmm-journey-mode`). Aller
  voir une étape depuis l'Express l'ouvre pour la session, avec « ← Retour
  au mode express ». La visite guidée et un lien vers un scénario précis
  ouvrent le mode Expert. L'étape 6 (SSS, User Stories, tests, Robot
  Framework) n'est que dans le mode Expert : hors du chemin du CONOPS.
- **Bonnes pratiques en trois niveaux** (`checkLevel`) : *essentiel* (le
  problème, la Cible et son périmètre, les rôles, des fiches de scénario
  complètes, la revue tranchée, aucune hypothèse tombée, des mesures
  d'efficacité, les propositions de l'IA et les commentaires relus, l'avis
  des relecteurs), *recommandé*, *avancé* (SSS, références, modes, chiffres
  de l'Actuel, mesures rattachées, longueur, systèmes voisins). « Prêt à
  valider » ne demande que l'essentiel ; les autres restent affichés comme
  améliorations (étiquette par contrôle, avancement par niveau).
- **Paramètres** : les 28 textes de prompts et de skills sous un seul
  onglet « Avancé ».
- Arbitrage : un CONOPS peut être validé sans les sections recommandées
  (justification, soutien, impacts, analyse…) — « Combler les manques »
  les rédige en un clic ; l'exemple 112 n'attend plus que l'avis des
  relecteurs.
- e2e : les tests du parcours ouvrent le mode Expert (`seedExpertMode`,
  sans écraser un choix posé par le test) ; `express-mode.spec.ts` couvre
  l'Express.

**G5 — entretien avec l'exploitant** (`interview.ts`, `InterviewPanel.tsx`) :

- Dans « Partir d'un brief » (Express : Décrire ; Expert : barre de l'IA),
  « Mener un entretien » à côté de « Coller un brief » : dix questions dans
  l'ordre d'un entretien (rôle, mission racontée de bout en bout, qui fait
  quoi, irritants, cas dégradés, ce qui doit changer ou pas, contraintes,
  mesures de réussite, priorités, ce qu'on tient pour acquis), chacune
  avec sa consigne pour l'animateur.
- Réponses gardées dans le navigateur, produit par produit
  (`mmm-interview-<produit>`) : l'entretien se mène en plusieurs fois.
- Prêt dès que la mission est racontée et deux autres réponses données ;
  le compte rendu (question, réponse ; questions vides omises) passe par
  le même chemin que le brief (G3) — rien de nouveau côté serveur.

### Passe « code mort et tests » (après G5)

Objectif : plus de code mort, et chaque fonction vérifiée par un test qui
passe — unitaire quand la logique est pure, e2e quand elle dépend du
navigateur.

**Code mort** (détecté par `knip`, côté web) :

- Retirés car jamais appelés : `selectProduct` (helpers e2e),
  `pickVariantCollections`, `VARIANT_COLLECTIONS` et `VariantCollections`
  (`activeVariant.ts`), `SpecVVFocus` (`traceability.ts`).
- 70 exports utilisés seulement dans leur propre module ne sont plus
  exportés (types `Draft*` de `api/types.ts`, aides de `conops*.ts`,
  `pdfLayout.ts`, `layout.ts`, `client.ts`…). L'interface publique de
  chaque module se lit désormais d'un coup d'œil.
- `knip` ne signale plus que `public/tesseract/*`, chargés à l'exécution
  par leur URL (`pdfText.ts`, OCR des PDF scannés) : gardés.
- `SettingsModal` : le dernier avertissement de lint (dépendance d'effet)
  est levé (`onSettingsChangeRef`) ; le lint ne signale plus rien.

**Correction trouvée en route** : une demande invalide adressée à une
route de génération répondait 502, comme une panne du fournisseur.
`service.IsValidation` la distingue : 400 avec le message
(`writeGenerateError`).

**Tests ajoutés** :

- Go :
  - les 12 méthodes de génération des deux clients (Mistral et Anthropic)
    sont testées contre un faux fournisseur HTTP. Chaque test vérifie
    l'outil demandé, le prompt système, le contexte transmis, la lecture et
    la normalisation de la réponse. Sont aussi couverts : réponse
    illisible, outil non appelé, limite de débit (`ErrRateLimited`), clé
    refusée ;
  - la génération d'image Mistral (agent puis téléchargement, nouvelles
    tentatives, erreurs, URL des fichiers) ;
  - les routes des Paramètres (connexion texte et image enregistrée,
    appliquée aussitôt, jamais renvoyée en clair, puis retirée), la
    résolution d'un point de friction, le portrait et le sketch, les
    prompts (chacune des 14 paires servie et personnalisable — garde-fou
    contre l'oubli de câblage constaté au lot G3), les listes, suppressions
    et versions de mission ;
  - `config`, `domain.Validate` et les magasins (`storage`).
  - Plus aucune fonction Go à 0 %. Couverture mesurée sur tous les
    paquets : 86 % (`llm` : 22 → 88 %, `api` : 62 → 76 %).
- Web (vitest) :
  - fusion d'une ébauche de carte, mise en page du texte d'un PDF,
    différences entre versions d'une mission, variante active, rendu des
    flèches du diagramme ;
  - résolution d'un point de friction (les 5 changements de la Cible, SSS
    et test créés) ;
  - texte envoyé à la génération d'une carte (contexte puis demande,
    troncatures), retrait d'une version dans les missions, contexte de
    vision.
  - Fonctions couvertes : 78 → 82 %.
- e2e :
  - `ai-fullstack.spec.ts` : « Partir d'un brief » à travers le vrai
    serveur, branché sur le faux fournisseur (`fakeLlm.ts`). Les 7 outils
    du parcours sont appelés dans l'ordre (brief, carte, Cible, scénarios,
    revue, champs, relecture) et leurs propositions sont enregistrées, « à
    valider » ;
  - import d'un brief : texte d'un vrai PDF (pdf.js), puis d'un fichier
    Markdown ajouté à la suite ;
  - Paramètres › Avancé : prompts et skills des 14 tâches, textes par
    défaut servis.
- Arbitrages :
  - ce qui dépend du navigateur reste vérifié par l'e2e plutôt que par
    des tests unitaires à coups de simulations : client HTTP, lecture et
    OCR des PDF, export PNG, hooks d'enregistrement automatique, Word et
    Excel ;
  - l'e2e des Paramètres consulte sans enregistrer : la configuration du
    serveur est partagée par toute la suite e2e.

### Un CONOPS validable, vite (lots H de l'audit « mission CONOPS »)

L'audit a rejoué le parcours Express de bout en bout, avec un faux
fournisseur, dans trois cas : nominal, panne de l'IA, mission déjà
existante. Constat : un premier jet complet en 4 clics, mais pas un
CONOPS validable. Après la préparation par l'IA, l'essentiel n'était qu'à
4/12, avec 29 propositions à relire, et des failles laissaient passer un
document faux ou incomplet. Les lots H visent un seul critère : obtenir
vite un CONOPS au bon niveau de qualité, prêt à faire valider. Le mode
Express est gardé à une condition : qu'il mène jusqu'au « prêt à
valider » sans passer par le mode Expert ; sinon on le retire. La mesure
se fait après les lots.

**H1 — préparation sans casse** (`conopsBrief.mapBriefMissions`,
`aiErrors.ts`) :

- La carte d'une mission du brief est dessinée avant que la mission ne
  soit créée. Avant, une panne de l'IA laissait une mission vide « Sans
  produit » et arrêtait les suivantes. Désormais, une panne ne concerne
  que sa mission ; les autres continuent.
- Une mission que le brief cite et qui existe déjà (nom comparé sans
  casse) est complétée, jamais recréée :
  - si sa carte est vide, l'IA la dessine ;
  - si elle est déjà dessinée, peut-être à la main, on n'y touche pas et
    on y place seulement les irritants du brief.
- « Réessayer » sur chaque étape en échec. Elle se relance seule, sauf
  les cartes : la mission rattrapée reprend ensuite la suite (sa Cible,
  etc.). Le brief se relit en entier.
- Erreurs lisibles (`ApiError` porte le statut HTTP) : fournisseur non
  configuré, débit limité, délai dépassé, réponse incorrecte (avec le
  détail en fin de phrase), serveur injoignable.
- Délais : la carte et toutes les générations du CONOPS ont 180 s au lieu
  de 90 s. Elles peuvent produire jusqu'à 16 000 jetons. Le client
  Mistral ne coupe plus chaque tentative à 60 s : il s'aligne sur 180 s,
  et c'est le contexte du service qui borne la durée totale.
- Un fichier de brief de plus de 20 000 caractères est toujours coupé,
  mais un message dit combien de caractères ont été perdus et quoi
  faire.
- Arbitrages :
  - Malgré une carte en échec, la préparation continue sur les autres
    missions : un document partiel, mais signalé et rattrapable, vaut
    mieux qu'une préparation arrêtée.
  - Pas de lecture des longs documents par morceaux : la limite reste
    celle du serveur, désormais annoncée.
- Tests : `mapBriefMissions` (panne isolée, rien de créé avant la carte,
  missions existantes complétées, doublons du brief, carte vide),
  `aiErrorMessage` ; e2e `ai-resilience.spec.ts` (panne, aucune mission
  orpheline ni en double, « Réessayer » rattrape la mission).

**H2 — relecture honnête** (`aiQueue.queueGroups`, `conopsText.aiHoles`,
`aiPendingInDocument`, `exportConops`) :

- Plus de « Tout valider » : c'était le bouton principal de la file. Il
  soldait 29 propositions en un clic et cochait le contrôle essentiel de
  relecture. La file se relit maintenant groupe par groupe, dans l'ordre
  du document : section, hypothèses, Cibles, scénarios. Un groupe est
  fermé par défaut ; une fois ouvert, ses propositions sont sous les yeux,
  en entier (jusqu'à 600 caractères), et il se valide d'un coup
  (« Valider ces n propositions relues »).
- Nouveau contrôle essentiel « Aucun trou laissé dans le texte ». Les
  prompts font écrire « [à chiffrer] », « [à préciser] » et « (à
  vérifier) » quand une information manque ; aucun contrôle ne les
  voyait, et un document « prêt à valider » pouvait en contenir. L'indice
  cite les sections concernées. « [À compléter] » n'en est pas un : c'est
  la marque d'un champ vide, mesurée par les autres contrôles.
- Le Word signale le texte de l'IA que personne n'a relu :
  - en tête du document, un avis compte les propositions à relire (champs,
    hypothèses, Cibles, scénarios) ;
  - dans le texte, « ✨ Proposition de l’IA, à relire » est surligné à côté
    de chaque champ, scénario ou Cible concerné.

  Les hypothèses, rendues en tableau, ne sont comptées que dans l'avis.
  Une clé obsolète (élément supprimé, champ vidé) ne compte pas.
- Arbitrages :
  - Pas de case « J'ai relu » par proposition : ouvrir un groupe et voir
    le texte entier suffit, sans multiplier les clics.
  - Le Word n'est pas bloqué : il sert justement à faire relire, et il dit
    ce qui ne l'a pas encore été.
- Tests : `conopsHonesty.test.ts`, qui couvre :
  - la détection des trous et le contrôle essentiel ;
  - le décompte des propositions présentes ;
  - l'ordre des groupes ;
  - le Word lu dans l'archive (avis en tête, marques dans le texte, rien
    quand tout est relu).

  E2e : la file se relit et se valide groupe par groupe (autopilot, brief,
  Express).

**H3 — l'IA va jusqu'au validable** (`conopsEssentials.ts`,
`ExpressVerify.tsx`, `aiQueue.correctProposal`) :

- Trois étapes de préparation de plus, chacune seulement si elle a un
  sens :
  - *Fiches des scénarios*, après les scénarios : déclencheur, point de
    décision (qui, quand, sur quelle information), résultat et critère de
    succès, pour les seuls champs vides des scénarios retenus.
  - *Rôles des acteurs*, après la revue : une à deux phrases par acteur
    sans rôle, écrites dans la description de l'acteur sur chacune de ses
    missions ; une fiche « à propos » prime et n'est jamais écrasée.
  - *Mesures d'efficacité*, quand le produit n'en a aucune : tirées du
    cadrage du CONOPS. La valeur de départ vient du cadrage s'il la donne,
    sinon « [à chiffrer] » — un trou, que le contrôle du lot H2 rend
    visible.
- Pas de nouvel outil côté IA pour les fiches et les rôles : la rédaction
  de champs (`draft_conops_fields`) sert, avec des clés `scn:<id>:<partie>`
  et `role:<acteur>`. Les mesures d'efficacité passent par
  `suggest_product_kpis`, dont le contexte accepte désormais le cadrage du
  CONOPS (`KpiConopsContext`, sans vision ni pilier). Le prompt dit alors
  de ne jamais inventer un chiffre.
- Tout arrive « à relire » : nouveaux genres de proposition `kpi:` et
  `role:`, avec leurs groupes « Mesures d’efficacité » et « Rôles des
  acteurs ». Rejeter une mesure la retire ; rejeter un rôle efface la
  description posée par l'IA.
- Corriger sur place, dans la file : « Corriger » ouvre le texte d'un
  champ (une ligne par élément pour une liste), d'une hypothèse, la fiche
  d'un scénario, les chiffres d'une mesure ou un rôle. Enregistrer la
  correction fait sienne la proposition.
- Écran « Vérifier » du mode Express : ce que l'IA ne tranche pas se règle
  sur place, « Régler ci-dessous » y mène :
  - trancher chaque objection (retenue, risque accepté, écartée), raison
    obligatoire ;
  - chiffrer les mesures d'efficacité (départ, cible), en ajouter une ;
  - décrire les rôles qui manquent.
- Critère (décision de l'utilisateur) : l'Express est gardé s'il mène
  jusqu'au « prêt à valider » sans passer par le mode Expert ; sinon on le
  retire. Après H3, les essentiels se règlent tous hors du mode Expert,
  sauf deux cas : un trou laissé dans un champ déjà validé (il se corrige
  dans « Exporter », qui contient le document) et une Cible à corriger
  (sur sa carte). La mesure se fait en fin de lots.
- Arbitrages :
  - Les mesures d'efficacité ne sont proposées que si le produit n'en a
    aucune : des mesures existantes sans chiffres attendent l'exploitant,
    pas l'IA.
  - Une objection ne se tranche qu'avec sa raison, y compris « retenue » :
    le document dira ce qui change.
- Tests : `conopsEssentials.test.ts`, qui couvre :
  - les fiches (seuls les vides, à relire) ;
  - les rôles (écrits, corrigés, rejetés, comptés) ;
  - les mesures (« [à chiffrer] », pas de doublon, chiffrées sur place,
    rejetées) ;
  - les corrections sur place ;
  - les nouvelles étapes de la préparation.

  Côté Go, la route des KPI accepte le seul cadrage. E2e :
  `express-verify.spec.ts` (objection, mesure, rôle et proposition réglés
  sans le mode Expert) ; `ai-fullstack` et `ai-autopilot` passent par les
  nouvelles étapes.

**H5 — préparation en parallèle** (`pool.ts`, `runPool`,
`AI_CONCURRENCY = 3`) :

- Les cartes des missions du brief et les Cibles partent en parallèle,
  trois à la fois. Avant, elles partaient mission par mission ; avec un
  vrai modèle (30 à 60 s par appel), 5 missions faisaient 10 appels
  d'affilée. Les résultats gardent l'ordre du brief.
- L'avancement s'affiche mission par mission (« 2/5 ») pour les cartes et
  pour les Cibles.
- Une Cible en échec n'arrête plus les autres : l'étape est en erreur avec
  ce qui a abouti, la mission concernée et « Réessayer ». Avant, la
  première panne coupait les suivantes.
- Les rôles et les mesures d'efficacité, indépendants l'un de l'autre,
  partent en même temps. L'ordre des autres étapes ne change pas : la revue
  lit les fiches complétées, et les champs du document lisent rôles et
  mesures.
- Garde-fou : la lecture du produit, le calcul de la Cible et son
  application se font d'un seul tenant. Deux réponses arrivées ensemble ne
  créent pas deux fois la même version du produit.
- Arbitrage : trois appels à la fois, pas plus. Au-delà, les fournisseurs
  limitent le débit (429), et les nouvelles tentatives coûteraient plus
  que le parallélisme ne rapporte.
- Tests : `pool.test.ts`, qui couvre :
  - l'ordre et la limite du pool ;
  - les cartes en parallèle, avec leur avancement ;
  - les Cibles en parallèle (une seule version, une panne isolée,
    l'avancement) ;
  - les rôles et mesures en même temps.

**H4 — ancré dans la source** (`conopsBrief` : `applyBrief`,
`quoteFound`, `placePainPoints`, `missionMapText`, `unplacedComments`) :

- Le brief, ou le compte rendu d'entretien, est gardé comme source du
  CONOPS (`conops.sources` : genre, titre daté, texte intégral). Avant, il
  disparaissait une fois lu. Il figure en annexe E (documents de
  référence), avec sa taille et son début.
- Chaque proposition tirée du brief porte la phrase qui la fonde
  (`conops.aiEvidence`, par clé « à relire »). Le prompt demande la
  citation mot pour mot pour chaque champ du cadrage et chaque hypothèse.
  L'application la vérifie contre les sources, à la casse, aux espaces,
  aux apostrophes et aux guillemets près. La file affiche « D’après le
  brief : « … » », ou « ⚠ Citation introuvable dans le brief, à
  vérifier » : une citation inventée ou reformulée saute aux yeux.
- La carte de chaque mission se dessine d'après sa description et d'après
  le brief d'origine, avec la consigne de ne dessiner que cette mission.
  Avant, elle partait d'un résumé d'une ligne qui perdait le détail. Le
  texte est borné à 19 000 caractères.
- Un irritant du brief qu'aucune activité de la carte ne reconnaît n'est
  plus perdu en silence. Il devient un commentaire de relecture en §2,
  signé « Lecture du brief », à placer ou à écarter : l'essentiel
  « aucun commentaire en suspens » le garde visible. L'étape le compte
  (« 1 irritant à placer »).
- Côté serveur : `ConopsSource`, `AIEvidence` dans `ProductConops` ;
  `evidence` (champ, citation) et `hypotheses[].evidence` dans l'outil
  `read_brief`, avec les citations vides retirées.
- Arbitrages :
  - Une citation introuvable ne bloque pas : elle est signalée, et
    l'équipe tranche en relisant. La vérification est textuelle, à la
    casse et à la ponctuation près : une paraphrase fidèle apparaît
    « introuvable », ce qui pousse à la vérifier plutôt qu'à la croire.
  - Pas de citation pour les missions ni pour les champs rédigés plus
    tard (G1) : ils se fondent sur le document lui-même, pas sur le
    brief.
- Tests : `conopsBrief.test.ts` (source gardée, citations stockées et
  vérifiées, file, annexe E, texte de la carte, irritant non placé →
  commentaire) ; Go : citations transmises par le service, vides
  retirées ; e2e `ai-fullstack` (citation retrouvée et introuvable,
  source, carte dessinée d'après le brief, commentaire « Lecture du
  brief »).

**H6 — mesurer la qualité de l'IA** (`web/eval/` : `cases.ts`,
`score.ts`, `conops.eval.ts`) :

- Jusqu'ici, tous les tests de l'IA passaient par un faux fournisseur. Ils
  vérifiaient la plomberie, pas la qualité. Changer de modèle, ou modifier
  l'un des 28 prompts depuis les Paramètres, n'était vérifié par rien.
- Trois briefs de référence, trois domaines et trois formes :
  - un compte rendu d'atelier chiffré : commande à table ;
  - une note d'exploitation critique : centre d'appels d'urgence 112 ;
  - un extrait de cahier des charges : tournée de livraison.

  Chacun liste les rôles qu'un lecteur attentif en tire.
- Le parcours complet, brief par brief, contre le serveur de l'application
  branché sur un vrai fournisseur : lecture du brief, cartes, puis
  préparation entière (mêmes modules que l'interface). Il se lance à la
  demande, jamais par `npm test`, car chaque lancement coûte des appels :
  `MMM_EVAL_BASE_URL=http://localhost:8080 npm run eval`. Options :
  `MMM_EVAL_ONLY=restaurant` pour un seul brief, `MMM_EVAL_KEEP=1` pour
  garder les produits et les ouvrir dans l'outil.
- La note vient des contrôles de l'application elle-même, sans note
  inventée :
  - essentiels préparables par l'IA, c'est-à-dire hors relecture, revue,
    commentaires et validation ;
  - essentiels et recommandés ;
  - trous restants, propositions à relire ;
  - citations retrouvées dans le brief ;
  - rôles attendus retrouvés, acteurs sans appui dans le brief ;
  - irritants non placés ;
  - étapes (statut, détail), nombre d'appels, durée.
- Rapport Markdown et JSON dans `web/eval/results/` (non versionné), un
  par lancement, nommé par date, fournisseur et modèle. On le joint à une
  décision quand il la motive : choix de modèle, prompt modifié.
- Vérifié à blanc contre un faux fournisseur générique : 12 appels par
  brief, et la note signale bien les rôles attendus absents, l'acteur sans
  appui et les trous. Les produits créés sont supprimés.
- Arbitrages :
  - Pas de seuil bloquant ni d'intégration continue : sans clé dans
    l'environnement de CI, l'évaluation reste un outil de décision, pas
    une barrière.
  - Pas de note globale : des comptes comparables d'un lancement à
    l'autre, plutôt qu'un chiffre unique qui masquerait où le modèle
    faiblit.
  - Le rapport n'est pas versionné : il dépend du modèle et du jour.
- Tests : `eval/score.test.ts`, qui tourne avec les tests unitaires. Il
  note l'exemple 112 sans fournisseur et vérifie les briefs de référence.

**Mesure finale et sort du mode Express** (décision de l'utilisateur : « si
l'Express ne sert à rien, on l'enlève » ; but : un CONOPS au bon niveau de
qualité, rapidement) :

- Parcours rejoué de bout en bout dans le navigateur, avec un faux
  fournisseur réaliste (brief de restaurant) et 600 ms de latence par
  appel. Le parcours : créer le produit, coller le brief, « Préparer le
  CONOPS », puis tout régler dans « Vérifier ».
- La mesure a révélé trois manques, comblés avant de conclure :
  - le critère de succès d'un scénario n'apparaissait pas dans la file,
    donc un « [à chiffrer] » y passait inaperçu : la fiche affiche
    désormais décision et critère de succès, et chaque proposition
    signale ses trous (« ⚠ un trou à combler ») ;
  - un trou dans un texte déjà validé, un commentaire en suspens et le
    circuit de relecture renvoyaient au mode Expert. « Vérifier » a
    désormais trois panneaux de plus : *Trous à combler* (chaque trou à sa
    place, comblé sur place, enregistrement refusé tant qu'il en reste un),
    *Commentaires en suspens* et *Relecture et validation* (le circuit de
    l'annexe C).

  « Régler ci-dessous » mène à chacun.
- Résultat :
  - en arrivant dans « Vérifier », 6 essentiels manquent, tous humains
    (relecture des propositions, objections, avis, commentaires) ou
    chiffrés (valeur cible, trous). Les rôles, les fiches de scénario et
    le périmètre sont déjà préparés par l'IA ;
  - « prêt à valider » est atteint en 39 clics et 8 saisies, sans que le
    mode Expert ne s'ouvre ; la validation par l'exploitant suit en
    2 clics ;
  - 10 appels à l'IA pour une mission. Avec un vrai modèle (30 à 60 s par
    appel, 9 tours successifs), on estime la préparation à 5 à 9 minutes ;
    ce n'est pas mesuré, `npm run eval` le mesure ;
  - aucune proposition ne reste à relire, aucun trou, le brief est gardé
    en source, et le document est validé.
- Décision : le mode Express est gardé. Il remplit le critère fixé : on
  atteint « prêt à valider », puis la validation, sans le mode Expert. Il
  reste le parcours par défaut. Le mode Expert (6 étapes) sert à
  approfondir : cartes, Cibles et scénarios en détail, SSS et tests.
- Arbitrages :
  - Les 39 clics sont surtout des relectures (ouvrir un groupe, le
    valider, trancher une objection). Les réduire reviendrait à relire
    moins, ce que le lot H2 a précisément refusé.
  - La Cible d'une mission se corrige encore sur sa carte, en mode
    Expert : le parcours l'accepte telle quelle ou la rejette, il ne
    l'édite pas.
- Test : `express-verify.spec.ts` couvre tout « Vérifier » : objection,
  mesure, rôle, proposition corrigée, trou comblé, commentaire traité,
  relecture approuvée.

### Un CONOPS de qualité (lots I de l'audit qualité du CONOPS produit)

L'audit a relu, ligne à ligne, deux documents produits par l'outil :
l'exemple 112 et un CONOPS de restaurant préparé par le parcours Express
puis validé. Constat : le contenu tiré des cartes est solide, mais un
document peut passer tous les contrôles en étant creux (« proposé d'après
le document »), ne décrire que le cas nominal, affirmer des décisions que
personne n'a prises, et laisser dans le Word des consignes de l'outil.
Les lots I visent la qualité du livrable lui-même, celui que l'exploitant
lit et signe.

**I4 — un document propre** (`conopsScenarios.decisionShares`,
`conopsText.condensedBlocks`, `conopsShared.withoutLabel`) :

- Le document n'affirme plus « une personne décide » sous chaque étape
  quand personne ne l'a saisi. Le partage de la décision n'est écrit que
  s'il a été saisi (ou proposé par l'IA). L'éditeur et la carte gardent
  le défaut par type d'acteur, présenté comme tel (« Non précisé (selon
  l'acteur : …) »).
- « Qui décide quoi » (§3) part des points de décision des scénarios :
  « Chef de salle : décide dans SCN-001 (à la réception de la fiche) »,
  puis du partage saisi étape par étape. Sans l'un ni l'autre, la
  rubrique n'apparaît pas.
- Plus de consignes de l'outil dans le Word : ni « onglet Édition,
  colonne Personas », ni « étape 6, Exiger et essayer », ni « variante
  Cible », ni « 5 à 10 scénarios » (l'objectif du §6 est devenu
  descriptif). En mode document, chaque manque se dit par ce qui manque
  (« systèmes voisins avec lesquels le produit fonctionne »). L'onglet,
  outil de saisie, garde ses indications.
- Les champs vides qui se suivent tiennent en une ligne : « À compléter
  — Modalités de déploiement, formation, maintenance et support,
  retrait » au lieu de quatre lignes. Un champ vide isolé garde la
  sienne, à sa place. Fait au rendu (Word et texte du document), pas dans
  le modèle : les champs restent des champs pour la saisie et pour l'IA.
- Une proposition de l'IA qui recommence par l'intitulé de son champ en
  est débarrassée : « Priorités entre les changements : … », « Déclencheur
  : … », « Serveur : … » pour un rôle.
- Arbitrages :
  - Le défaut par type d'acteur reste à l'écran : il aide à lire la
    carte, et l'utilisateur l'avait validé. Il ne passe plus dans le
    document, où il se lisait comme une analyse.
  - Les champs vides ne sont pas retirés du Word : un manque reste
    visible, il est seulement dit une fois.
- Tests : `conopsQuality.test.ts` (aucune consigne de l'outil dans le
  Word, même vide ; pas de décision affirmée ; regroupement des champs
  vides ; intitulé retiré des champs, fiches et rôles) ; texte de
  référence de l'exemple 112 mis à jour.

**I1 — la substance plutôt que le remplissage** (`conopsSubstance.ts`,
contrôles `decisionMakers` et `substance`, panneau « Qui décide ? ») :

- Un texte rédigé est *ancré* s'il cite quelque chose du CONOPS : un
  acteur, une mission, une activité, une phase, une version, une mesure
  d'efficacité ou un chiffre. Le nom du produit n'en est pas un, même s'il
  porte un chiffre. La comparaison ignore casse et accents, et tolère le
  pluriel mot par mot (« les opérateurs de prise d'appel »).
- Onze champs où un texte générique ne dit rien à l'exploitant sont
  contrôlés : problème, justification (pourquoi, priorités), avantages,
  inconvénients, alternatives, impacts (organisation, transition),
  déploiement, formation, maintenance. Les lieux, la réglementation ou le
  retrait peuvent légitimement ne citer aucun acteur.
  - Contrôle recommandé « Textes rédigés ancrés dans les missions » ;
    « ✨ Réparer (IA) » fait réécrire les champs génériques, la consigne
    disant à l'IA de nommer les acteurs, missions, activités ou chiffres.
  - Dans la file de relecture, une proposition générique porte un
    avertissement avant d'être validée.
- Celui qui décide dans un scénario doit être un acteur de sa mission (la
  Cible, sinon l'Actuel) ; article et pluriel tolérés (« le chef de
  salle »). Contrôle essentiel « Dans chaque scénario, celui qui décide
  est un acteur de la mission ».
  - En Express, le panneau « Qui décide ? » de Vérifier le corrige en
    choisissant parmi les acteurs de la mission.
  - Dans la fiche du scénario, un avertissement apparaît sous « Qui
    décide ».
  - Dans la file, un scénario proposé dont le décideur est absent est
    signalé.
- Arbitrages :
  - Le texte générique reste *recommandé* : c'est une heuristique, elle
    ne doit pas bloquer une validation sur un faux positif. Elle agit là
    où le texte creux passait, à la relecture des propositions.
  - Le décideur est *essentiel* : un décideur qui n'existe pas dans la
    mission rend le scénario faux. Le corriger prend un choix dans une
    liste ; si le vrai décideur manque à la Cible, c'est la carte qu'il
    faut reprendre (mode Expert).
  - Les rôles d'acteurs et les déclencheurs de scénario ne sont pas
    contrôlés : « une alarme se déclenche » est un bon déclencheur qui ne
    cite aucun acteur.
- Tests : `conopsQuality.test.ts` (texte ancré ou générique, contrôles,
  réparation, décideur absent, avertissements de la file) ; e2e
  `express-verify.spec.ts` (décideur choisi dans « Qui décide ? »).

**I2 — modes dégradés obligatoires** (`conopsScenarios.coverageGaps`,
étape `coverage` de la préparation, `conopsChallenges.treatByScenario`,
panneau « Cas à couvrir ») :

- Le contrôle « Chaque mission : un nominal et au moins une exception ou
  une panne » devient essentiel. Son indication dit ce qui manque, mission
  par mission (« Manque : « Service en salle » — panne ou exception »).
- La préparation par l'IA a une étape de plus, « Modes dégradés », après
  les scénarios. Chaque case manquante (le nominal, ou une panne) est
  demandée à l'IA par une génération ciblée sur la mission et la famille
  (le `focus` qui servait déjà à la grille du mode Expert), en parallèle.
  C'est la grille qui décide, pas le nombre de scénarios : avec 5
  scénarios retenus tous nominaux, la panne est quand même demandée.
- Dans « Vérifier », le panneau « Cas à couvrir » liste les cases vides :
  « ✨ Proposer les scénarios manquants » relance cette seule étape, et
  « Écrire à la main » ouvre l'étape 3.
- Une objection se traite par un scénario, aussi en Express : « ✨
  Traiter par un scénario de panne » (ou « … par un scénario » selon la
  catégorie). Le scénario est créé d'après l'objection, l'objection est
  retenue (« Traitée par le scénario SCN-003. »), puis l'IA rédige sa
  fiche (déclencheur, décideur, résultat, critère), à relire. Pas de
  raison à taper : le scénario en tient lieu.
- La raison écrite par le mode Expert perd son « (étape 3) », qui
  finissait dans le Word (§10).
- Arbitrages :
  - La case dégradée manquante est demandée en « panne » : c'est le mode
    dégradé le plus critique, et celui que le CONOPS du restaurant
    oubliait. Une exception déjà écrite suffit à couvrir la case.
  - Les étapes du scénario né d'une objection ne sont pas rédigées par
    l'IA : la fiche suffit à le valider, et ses étapes se posent sur la
    carte, en mode Expert.
  - « Accepter comme risque » reste possible : certaines objections ne
    méritent pas un scénario. Mais le contrôle de couverture empêche
    désormais de valider un CONOPS sans aucun mode dégradé.
- Tests : `conopsAutopilot.test.ts` (étape `coverage`, grille seule
  juge, échec par case) ; `conopsQuality.test.ts` (essentiel, cases
  manquantes, objection traitée) ; e2e `express-degraded.spec.ts` (cas
  proposés par l'IA, objection traitée par un scénario de panne) ; e2e
  des préparations mis à jour (appels ciblés en plus).

**I3 — un vrai concept proposé** (champ `conceptOverview`,
`conopsDocument.effectiveModes`, `withoutEmptyColumns`) :

- Le §5 s'ouvre sur une *vue d'ensemble* : en quelques phrases, comment
  les missions se déroulent avec le produit, qui fait quoi, ce qui change
  par rapport à aujourd'hui. Champ du produit (Go et TypeScript),
  rédigé par l'IA avec les autres champs vides (« Tout préparer »,
  « Combler les manques »), relu dans la file.
  - Contrôle recommandé « Concept proposé présenté dans son ensemble » :
    une phrase au moins ; « Réparer (IA) » le rédige.
  - Le champ fait partie des textes dont on vérifie qu'ils citent le
    CONOPS (lot I1).
- Modes de fonctionnement : sans mode saisi, le document présente ceux
  que les familles des scénarios retenus établissent déjà (normal :
  nominal, charge, exception ; dégradé : panne ; maintenance), avec leurs
  scénarios. Avant, il écrivait « À compléter » alors que la réponse
  était sous ses yeux. Les modes saisis restent prioritaires ; le
  contrôle (avancé) voit les modes déduits.
- Dans le Word, une colonne vide sur toutes ses lignes (« — ») disparaît :
  Description et Exigences de la carte Cible, Définition des mesures,
  Objectifs des acteurs, Criticité… Un tableau réduit à sa seule première
  colonne disparaît aussi (la traçabilité sans aucune exigence se dit en
  une phrase). L'onglet garde toutes les colonnes : c'est là qu'on les
  remplit.
- Arbitrages :
  - La vue d'ensemble est recommandée, pas essentielle : la préparation
    par l'IA la rédige toujours ; un produit plus ancien ne se trouve pas
    bloqué.
  - Les modes déduits ne sont pas enregistrés : ils suivent les scénarios.
    Les saisir (étape 3, « Proposer depuis les familles des scénarios »)
    permet de les nommer et de les décrire autrement.
  - « ? » (valeur de départ ou cible inconnue) n'est pas une cellule vide :
    la colonne reste, le manque se voit.
- Tests : `conopsQuality.test.ts` (vue d'ensemble, contrôle, réparation,
  texte générique ; modes saisis ou déduits ; colonnes vides) ;
  `internal/domain` (aller-retour JSON du champ) ; texte de référence 112
  relu (modes déduits, colonnes vides retirées).

**Correctif — une saisie pendant un enregistrement n'est plus perdue**
(`ProductsScreen.runSave`) :

- Constat : `conops.spec` échouait de temps en temps, le titre d'un
  scénario revenant à l'ancien. La réponse d'un enregistrement automatique
  remplaçait le brouillon du produit même si l'on avait tapé pendant
  l'envoi : la frappe disparaissait de l'écran, puis du serveur, au
  nouvel enregistrement qui suivait.
- Le brouillon n'est remplacé par la réponse que s'il n'a pas bougé
  pendant l'envoi, comme pour les missions (`ProjectShell.runSave`). Une
  frappe arrivée entre-temps reste à l'écran et part à l'enregistrement
  suivant. Le serveur n'oppose pas de conflit à un onglet qui enchaîne
  ses propres enregistrements, même avec une date en retard.
- Faux fournisseur des e2e : connexions gardées ouvertes 60 s (Node les
  coupait après 5 s d'inactivité, au risque qu'un appel du serveur de
  l'app tombe sur une connexion en train de se fermer), et fermeture
  franche en fin de test.
- Test : e2e `products-autosave.spec.ts`. La réponse d'un enregistrement
  est retenue le temps de taper ; il échouait avant le correctif (« Le
  client attend. » au lieu du texte tapé).

**I5 — glossaire des sigles** (`conopsDocument.acronymsToDefine`,
contrôle `acronyms`) :

- Un sigle, c'est 2 à 6 capitales. Ceux que le texte du document emploie
  (champs saisis, tableaux, scénarios) et que ni le glossaire du produit
  ni celui de la méthode (CONOPS, MOA, MOE, KPI, SSS…) ne définissent
  sont relevés, dans l'ordre du document. Pour l'exemple 112 : RGPD, AML,
  SAMU, comme l'audit l'avait vu.
  - Ne comptent pas : un code (SCN-001), un chiffre romain, une version
    (V1), et les sigles du glossaire lui-même ou des documents de
    référence (ISO, IEEE) : ils définissent ou citent.
  - Un terme du glossaire du produit définit un sigle s'il le contient,
    avant les deux-points (« AML : … » ou « Service d'aide médicale
    urgente (SAMU) : … »).
- Contrôle recommandé « Sigles du document définis au glossaire », qui
  les nomme.
- La consigne du champ « Termes propres au produit » les nomme aussi :
  à l'écran, et pour l'IA, qui rédige le glossaire avec les autres
  champs vides lors de la préparation.
- « Réparer (IA) » ne rédige le glossaire que s'il est vide.
- Arbitrage : un glossaire déjà commencé n'est pas réécrit par l'IA. Sa
  proposition remplacerait la liste entière, et la rejeter la viderait,
  termes saisis compris. Le contrôle nomme les sigles qui manquent, on
  les ajoute à la main.
- La détection des notions de la méthode employées (annexe D) lit
  désormais aussi les champs saisis et le détail des scénarios ; le texte
  de l'exemple 112 n'en change pas.
- Tests : `conopsQuality.test.ts` (sigles relevés ou non, définis par le
  glossaire, contrôle, consigne, réparation limitée au glossaire vide).

**I6 — l'exemple 112 complet** (`help/emergencyExample.ts`) :

- L'exemple montré comme modèle laissait 14 lignes « À compléter » dans
  son Word. Il passe désormais toutes les bonnes pratiques, sauf ce que
  seul l'exploitant peut faire : relire, approuver, valider. Il ne reste
  qu'un « À compléter » : la validation.
- Ajouts, chacun ancré dans la mission (acteurs, activités, chiffres,
  codes) :
  - justification du changement, vue d'ensemble du concept ;
  - soutien : déploiement, formation, maintenance, retrait ;
  - impacts sur l'organisation et pendant la transition ;
  - analyse : avantages, inconvénients, alternatives ;
  - journal de deux décisions ;
  - glossaire (AML, RGPD, SAMU, centre de traitement de l'alerte, fiche
    d'intervention) ;
  - documents de référence réels : directive (UE) 2018/1972 art. 109,
    RGPD, ISO/IEC/IEEE 29148, IEEE 1362 ;
  - définitions des trois mesures d'efficacité.
- Deux scénarios retenus de plus : SCN-005, un appel silencieux
  (exception), et SCN-006, la mise à jour du questionnaire commun
  (maintenance). Cela fait 5 scénarios retenus, et les modes déduits
  couvrent normal, dégradé et maintenance.
- Chaque besoin révélé a son exigence (SSS-001 à SSS-003), et chaque
  scénario retenu est tracé.
- Le partage de la décision est saisi là où il compte : la localisation
  automatique (« le système décide »), la confirmation de position, et
  l'engagement des moyens.
- Arbitrages :
  - Pas de relecteurs ni de validation dans l'exemple : ce serait montrer
    un CONOPS validé par personne. L'exemple montre ce qu'il reste à
    faire, à l'exploitant.
  - Les tests qui portent sur un CONOPS en cours de rédaction partent de
    l'exemple « non rédigé » (`testExample.unwritten`) plutôt que d'un
    exemple volontairement incomplet.
- Tests : `emergencyExample.test.ts` (seules relecture et validation
  manquent ; scénarios reliés à des exigences existantes) ; texte de
  référence 112 relu ; e2e `conops-norms` (le mode maintenance est
  proposé aussi).

**Re-mesure du parcours Express après les lots I** (brief du restaurant,
faux fournisseur, `express-ready`) :

- La re-mesure a trouvé un trou dans I1. Le décideur des trois scénarios,
  « Serveur », figurait toujours parmi les acteurs de la Cible proposée
  par l'IA, mais sans plus aucune activité : le contrôle le laissait
  passer. C'est exactement le cas de l'audit. Désormais, le décideur
  doit *agir* dans la mission, c'est-à-dire y avoir au moins une
  activité (`conopsSubstance.actingActors`). Le panneau « Qui décide ? »,
  l'avertissement de la fiche et celui de la file ne proposent que ces
  acteurs.
- Résultats :
  - 11 appels à l'IA, un de plus que la mesure H (l'étape « Modes
    dégradés » demande la panne qui manquait) ;
  - en arrivant dans « Vérifier », 7 essentiels manquent : les 6 de la
    mesure H, plus le décideur à corriger ;
  - « prêt à valider » est atteint en 46 clics et 12 saisies, contre 39
    et 8 : 3 décideurs à choisir, la relecture des scénarios en plus. Le
    mode Expert ne s'ouvre jamais ; la validation suit.
- Le critère de l'Express (« prêt à valider » sans le mode Expert)
  reste tenu, avec un document qui couvre maintenant un mode dégradé et
  dont chaque décideur agit dans la mission.
- Tests : `conopsQuality.test.ts` (acteur de la Cible sans activité) ;
  e2e `express-verify` (seuls les acteurs qui agissent sont proposés).

### Aller plus vite sans toucher à la qualité (lots J de l'audit « mutualiser les appels à l'IA »)

L'audit a relevé, pour chaque appel à l'IA, ce qu'il envoie et ce dont il
dépend. Pour une mission, « Partir d'un brief » fait 10 à 11 appels en
10 étapes qui s'attendent. La lecture du brief et la rédaction des
champs vides sont déjà regroupées en un appel chacune. Trois lots ont été retenus, ceux qui ne changent ni un
prompt ni ce que l'IA reçoit. Les fusions de prompts (J3 : fiches
complètes dès la génération ; J4 : rôles dans le même appel que les
fiches) attendent l'outil de mesure de la qualité (`npm run eval`) lancé
avec une vraie clé, avant et après.

**J5 — mesurer chaque étape** (`StageResult.durationMs`,
`formatDuration`, rapport de l'eval) :

- Chaque étape terminée porte sa durée, affichée dans la progression
  (« ✓ Revue contradictoire — 1 objection à trancher · 24 s »), lecture
  du brief et cartes comprises.
- Le rapport de `npm run eval` donne la durée de chaque étape, en plus
  du nombre d'appels et de la durée totale : deux lancements se
  comparent étape par étape.

**J1 — paralléliser sans changer ce que l'IA reçoit**
(`runAutopilot` : `group`, `targetLauncher`, `targetsInFlight` ;
`pool.createLimiter` ; `aiErrors.isRateLimited`) :

- La revue contradictoire, les rôles et les mesures d'efficacité partent
  ensemble, après les fiches. Aucun ne lit ce que les autres produisent :
  - la revue ne lit ni rôles ni mesures ;
  - ses objections, encore « à trancher », n'apparaissent pas dans le
    texte du document que lisent les rôles ;
  - les mesures ne lisent que le cadrage et les critères de succès.

  Un test vérifie que les rôles et les mesures reçoivent exactement ce
  qu'ils recevaient quand ils suivaient la revue.
- La Cible d'une mission part dès que sa carte est prête
  (`BriefMapsIo.onMapped`), sans attendre les cartes des autres missions.
  L'étape « Cible » attend ces demandes déjà lancées au lieu de les
  refaire. Un seul plafond de 3 appels simultanés couvre les cartes et
  les Cibles. Même demande, même application qu'avant.
- Si le fournisseur limite le débit (429, après les nouvelles tentatives
  du serveur), la suite de la préparation passe en série, et ce qui a
  été refusé est redemandé une fois, seul. C'est une précaution pour les
  offres gratuites, dont les limites de débit sont basses.
- L'outil de mesure de la qualité suit le même enchaînement que
  l'application.
- Mesure avec l'IA simulée (600 ms par appel, brief du restaurant) : la
  préparation passe de 6,4 s à 5,9 s, une étape de moins, avec les mêmes
  11 appels. Avec un vrai modèle, une étape vaut 30 à 60 s (estimation,
  à mesurer par J5). Avec plusieurs missions, s'ajoute l'attente de la
  carte la plus lente, que les Cibles n'attendent plus.

**J2 — objections traitées par lot, dans « Vérifier »**
(`ProductsScreen.scheduleDetails`, `exclusive`) :

- « Traiter par un scénario » reste disponible pendant une préparation.
  Les scénarios sont créés tout de suite. Leurs fiches sont rédigées en
  une seule demande, 1,2 s après le dernier clic, ou à la fin de la
  préparation en cours. C'est la même étape « fiches » qu'avant : elle
  reprend déjà tous les scénarios dont la fiche est incomplète.
- Une seule préparation tourne à la fois (`runningRef`). Une demande
  faite pendant une préparation attend sa fin au lieu d'être ignorée.
- Gain : un appel et une attente de moins par objection au-delà de la
  première.

- Arbitrages :
  - Pas de fusion de prompts sans mesure de la qualité : l'objectif est
    « qualité inchangée », et seule l'eval, avec une vraie clé, peut la
    garantir pour J3 et J4.
  - Le repli en série coûte du temps quand le débit est limité. Il
    l'emporte sur l'échec : une étape refusée qui reste en erreur oblige
    à « Réessayer » à la main.
  - Les trois lots sont dans un même commit : ils touchent les mêmes
    fonctions (`runAutopilot.stage`, `ProductsScreen.mapThenPrepare`).
- Tests : `conopsSpeed.test.ts` (départ simultané, entrées identiques à
  l'ancien ordre, repli sur 429, Cible lancée dès sa carte sans être
  redemandée, plafond commun, format des durées) ; e2e
  `express-degraded` (deux objections, une seule demande de fiches) ;
  ordre des appels mis à jour dans `ai-autopilot` et `ai-fullstack`.

### Revue qualité : code, ergonomie, livrable (après les lots J)

Demande : « revoir la qualité du code, une UX de qualité, une bonne
ergonomie, tout automatisé, avec un livrable CONOPS de qualité ». La
revue a regardé les écrans réels (bureau et téléphone), le code des lots
récents et le Word exporté. Les défauts nets sont corrigés ; ce qui
demande un arbitrage est proposé à part.

**Téléphone** (`ProjectShell.isPhone`, `App.css`) :

- Constat : à 390 px, le menu de gauche gardait 300 px et l'écran du
  produit n'en avait plus que 90. Les onglets Express s'empilaient sous
  le lien « Mode expert ». Express était inutilisable sur un téléphone.
- Sous 720 px, le menu démarre replié, quelle que soit la préférence
  enregistrée (celle du poste). Il se replie après chaque choix de
  produit ou de mission. Déplié, il passe par-dessus l'écran au lieu de
  le pousser.
- Les trois onglets tiennent sur une ligne, « Mode expert » dessous. Les
  boutons d'une objection passent à la ligne au lieu de déborder.

**Express, écran « Décrire »** (`ExpressJourney`) :

- Une préparation finie montre d'abord « Vérifier ce que l'IA a
  préparé → ». « Relancer la préparation » devient un lien secondaire.
  Avant, le bouton violet « Tout préparer » restait l'action la plus
  visible, comme si rien n'était fait. Relancer ne remplace rien : chaque
  étape saute ce qui est déjà fait.
- Les numéros à deux chiffres de l'avancement (« 10. », « 11. ») ne
  sont plus rognés.

**Express, écran « Vérifier »** (`ExpressJourney`, `ExpressVerify`,
`conopsSubstance.deciderGroups`) :

- La liste « Pour pouvoir le faire valider » suit l'ordre des panneaux.
  Avant, « Régler ci-dessous » faisait monter et descendre la page.
- « Qui décide ? » : un même décideur mal placé dans plusieurs scénarios
  d'une mission se corrige en un choix (« Remplacer dans les N
  scénarios »). C'est le cas courant, car l'IA reprend le même acteur.
  La liste et son bouton ont leur propre ligne.
- Les liens du bas « N objections à trancher / N remarques du relecteur
  IA » sont retirés de l'Express. Ils doublaient les panneaux Objections
  et Commentaires, et renvoyaient au mode Expert.

**Express, écran « Exporter »** (`ConopsPanel`, `DocumentActions`) :

- « Pas encore prêt à valider » renvoie à « 2. Vérifier » (« N points à
  régler »). Avant, il envoyait vers les étapes du mode Expert.
- Actions du document (demande utilisateur : « ranger les boutons en
  haut à droite dans un menu ») : six boutons côte à côte deviennent
  « Exporter (Word) », en bouton principal, et un menu « Actions » en
  trois groupes titrés. Chaque entrée a une ligne d'explication :
  - Exporter : document Word, imprimer / PDF, charte de l'export ;
  - IA : combler les manques, faire relire ;
  - Validation : valider et figer.
  Ce qui tourne encore (export, rédaction, relecture) s'affiche à côté,
  puisque le menu se ferme au clic.
- Le texte d'un champ n'hérite plus du gras de son libellé. « Modifier —
  étape » n'est plus étiré, texte centré, sur toute la largeur.
- L'export d'une version figée s'appelle « Exporter cette version
  (Word) ». Deux boutons « Exporter (Word) » pour deux documents
  différents prêtaient à confusion.

**Code** (`ProductsScreen`, `HeaderMenu`) :

- La préparation appartient au produit qui l'a lancée (`autopilotFor`).
  Avant, ouvrir un autre produit montrait l'avancement du précédent :
  avec le point « Décrire » ci-dessus, son « Tout préparer » aurait
  disparu. Un autre produit ne voit que l'occupation de l'IA : ses
  boutons restent désactivés jusqu'à la fin.
- Le lot de fiches en attente (J2) garde l'id de son produit. Il
  s'annule en changeant de produit ou en quittant l'écran. Avant, un lot
  en attente partait sur le produit ouvert entre-temps.
- Les menus déroulants se ferment avec Échap et rendent la main à leur
  déclencheur ; le déclencheur annonce son état (`aria-expanded`).

**Livrable** : le Word du produit de test (restaurant, préparé par l'IA
simulée) a été relu. La structure tient : statut honnête, propositions
de l'IA signalées et comptées, trous marqués « [à chiffrer] » et « À
compléter ». Son texte est celui de l'IA simulée et ne juge pas la
rédaction. La référence de qualité reste l'exemple 112 (lot I6), dont le
texte complet est figé par instantané.

- Arbitrages :
  - Des groupes titrés plutôt que des sous-menus en cascade. Six entrées
    tiennent dans un seul panneau, et un sous-menu qui s'ouvre au survol
    ne marche pas au doigt sur un téléphone.
  - « Exporter (Word) » reste à un clic hors du menu : c'est l'action
    la plus fréquente de l'écran. Il figure aussi dans le menu, avec son
    explication, pour qu'on le trouve en parcourant les actions.
  - Sur téléphone, la préférence « menu déplié » est ignorée au
    démarrage, mais pas effacée. Elle reste celle du poste.
  - Revue et menu sont dans un même commit : ils touchent les mêmes
    fichiers (`ConopsPanel`, `App.css`), et le menu est un point de la
    même revue d'ergonomie.
- Tests :
  - nouveau : `conopsQuality.test.ts` (un décideur, plusieurs scénarios,
    un groupe) ;
  - nouveau e2e `express-phone` (390 px) : menu replié, rien ne déborde,
    onglets sur une ligne, décideur corrigé en un choix, plus de liens
    en double, « pas encore prêt » renvoie à Vérifier ;
  - mis à jour pour ouvrir le menu « Actions » : `ai-drafting`,
    `collaboration`, `conops`, `conops-norms`, `express-mode`.

### Importer les données d'une version précédente (dossier data d'avant la refonte)

Demande : « les /data des versions précédentes, avant la refonte, doivent
pouvoir être importés dans cette nouvelle version pour un produit
(diagrammes, informations produit) ».

**Mesure d'abord** : quatre anciennes versions ont été reconstruites
(`git worktree`, `go build`), et chacune a écrit un jeu de données par sa
propre API. Les fichiers sont donc exactement ceux que ces versions
écrivaient. Ces jeux sont conservés dans
`internal/service/testdata/legacy` :
- c4bb410, le plus ancien de l'historique : missions seules, exigences
  dans la Cible ;
- 48b0e2b : premiers produits ;
- a1c953e~1 : exigences encore dans les missions ;
- 1b616aa~1 : juste avant la refonte.

Résultat :

- **Posé tel quel**, chaque dossier se charge dans la nouvelle version.
  Les missions, les diagrammes Actuel et Cible, les personas, les
  irritants et les user stories sont là. Les informations produit aussi :
  vision, différenciateurs, piliers, KPI, et les champs CONOPS d'avant la
  refonte, les anciennes hypothèses devenant des hypothèses qualifiées.
  La migration existante déplace les exigences vers le produit. Aucune
  erreur sur les 10 écrans parcourus (Express, Expert, diagramme).
- **Ce qui manquait** :
  - faire entrer un ancien dossier dans une installation qui a déjà ses
    données : `products.json` est un fichier unique, il ne se fusionne pas
    en copiant des dossiers ;
  - reprendre les exigences et les tests de la Cible d'une mission
    restée sans produit : aucune migration ne les reprenait.

**L'import** (`service.LegacyImportService`, `POST /api/import/legacy`,
`LegacyImportModal`, `legacyFolder.ts`) :

- Accès : menu ☰ des produits → « Importer d'une ancienne version… », ou
  depuis l'écran vide. On choisit le dossier data entier, ou son archive
  .zip. Le dossier est seulement lu, jamais modifié. Seuls
  `products.json` et les `<mission>/project.json` sont lus ; les
  sauvegardes `backups/` sont ignorées.
- On choisit ce qu'on reprend : un ancien produit et ses missions (à
  cocher), avec ou sans ses informations, ou les missions sans produit.
  On choisit aussi où : un nouveau produit, ou le produit ouvert.
- Le serveur relit chaque fichier par les types et la normalisation
  existants (`json.Unmarshal`, `Normalize`, `Validate`) :
  - les missions gardent leur id et sont rattachées au produit ;
  - les exigences et tests de leur Cible rejoignent le produit, comme la
    migration de démarrage ;
  - les personas inconnus de l'installation rejoignent l'écran Personas.
- Rien n'est écrasé dans un produit existant :
  - un champ texte n'est repris que s'il est vide ;
  - un élément de liste n'est ajouté que s'il manque (même id ; même nom
    pour les KPI et les versions, et les liens des missions suivent
    l'homonyme) ;
  - un code déjà pris passe au suivant (SCN-002, HYP-002…).
  La fusion est générique, sur le JSON : un champ ajouté demain est repris
  sans toucher à l'import.
- Réimporter le même dossier n'ajoute rien : missions déjà présentes et
  éléments déjà là sont ignorés, et le compte rendu le dit.
- Une référence sans cible dans l'ancien dossier, par exemple un test dont
  l'exigence manque, est écartée et signalée. Sinon tout le produit serait
  refusé à la validation.
- Le produit ouvert qui reçoit l'import enregistre d'abord ses
  modifications en attente, puis repart de la version importée. Côté
  serveur, l'import est noté comme « autre auteur » : un onglet resté sur
  la version d'avant reçoit le bandeau « modifié ailleurs » au lieu
  d'écraser l'import en silence.

- Arbitrages :
  - Fusion sur le serveur plutôt que dans le navigateur : on y retrouve
    les types, la normalisation et la validation qui lisent déjà les
    fichiers sur disque. Le navigateur ne fait que lire le dossier et
    montrer un aperçu (noms, nombres).
  - Le dossier entier est envoyé, pas fichier par fichier : il est petit
    (des dizaines de Ko par mission), et l'aperçu comme l'import le lisent
    d'un bloc. Les portraits de persona, plus lourds, restent rares.
  - Les ids des missions sont gardés : les scénarios du CONOPS et les
    traces y renvoient. Une mission déjà présente sous le même id est
    ignorée plutôt que dupliquée.
  - `jszip` devient une dépendance directe, à la version déjà présente
    via `docx` et `exceljs`. Le lockfile ne gagne aucun paquet.
- Corrigé au passage : le compte rendu de l'import renvoyait `filled:
  null` quand aucun champ texte n'était repris. L'écran plantait, ce que
  l'e2e a montré. Le serveur renvoie désormais une liste vide, et le
  client se protège.
- Tests :
  - Go : chaque ancien dossier se charge en place (garde-fou contre un
    futur changement de type d'un champ) ;
  - Go : import dans un nouveau produit, pour les 4 versions ;
  - Go : import dans un produit existant (rien d'écrasé, KPI homonyme et
    lien de mission reporté, codes renumérotés) ;
  - Go : réimport sans doublon, référence orpheline écartée, route API et
    409 pour l'onglet resté sur la version d'avant ;
  - vitest `legacyFolder.test.ts` : dossier, archive .zip, sauvegardes
    ignorées, fichier abîmé signalé ;
  - e2e `legacy-import` : dossier d'avant la refonte vers un nouveau
    produit ; .zip de la plus ancienne version vers le produit ouvert, qui
    reste enregistrable.

### Un CONOPS juste et lisible (lots K du 2e audit qualité)

Demande : « refaire un audit de la qualité du CONOPS produit », puis
« lancer K1 à K5 ». L'audit a relu le document de l'exemple 112 (texte
et Word rendu en PDF) et la sortie d'une préparation automatique. Il a
aussi injecté 17 défauts typiques d'une IA dans l'exemple complet :
7 étaient attrapés, 10 passaient.

**K1 — ce qui sortait faux dans le livrable**
(`conopsDocument.systemsByFrontier`, `conopsScenarios.orphanSteps`,
`conopsImpacts.goneRoles`, `conopsSubstance.absentDeciders`) :

- **Systèmes voisins (§4).** La règle était inversée : elle listait les
  systèmes *dans* le produit (le service de localisation du 112, situé
  en V2) et taisait les vrais systèmes externes. Un voisin est désormais
  un système sans activité dans le produit. Un système qui porte une
  activité du produit est dit « en faire partie ». Le contrôle « systèmes
  voisins » suit la même règle.
- **Étape orpheline.** Une étape dont l'activité a quitté la carte Cible
  sortait « ? : … » dans le Word. C'est fréquent après une Cible
  reproposée par l'IA. Elle est maintenant :
  - dite dans le document : « [À compléter] : étape dont l'activité a été
    retirée de la carte Cible » ;
  - contrôlée par un contrôle essentiel, « orphanSteps » ;
  - réparable dans Vérifier : « Retirer ces étapes », ou les réécrire à
    l'étape 3.
- **Rôle qui disparaît.** Un acteur sans plus aucune activité dans la
  Cible n'était qu'une ligne « ne fait plus… ». Le tableau le dit
  désormais (« plus aucune activité dans la mission »). Tant que les
  impacts sur l'organisation ne le nomment pas, le document demande son
  devenir (réaffectation, formation, effectifs), et un contrôle
  recommandé, « goneRoles », le rappelle.
- **Décideur absent des étapes.** Le décideur agissait dans la mission,
  mais à aucune étape de son scénario. C'était le cas dans l'exemple 112
  lui-même (SCN-002, SCN-006), qui passait tous les contrôles.
  - Le contrôle « décideurs » l'attrape.
  - Dans Vérifier, on lui ajoute son étape (une de ses activités de la
    Cible) ou on confie la décision à un acteur des étapes.
  - La consigne des scénarios donnée à l'IA et l'indication de l'étape
    « fiches » l'exigent aussi.
- **Exemple 112 corrigé.** SCN-002 et SCN-006 ont leur étape de
  décision. La localisation (AML, fournie par les opérateurs de
  téléphonie) est hors produit, donc système voisin : ses échanges
  apparaissent dans les interfaces.
- Une alternative à la frontière du produit (« si localisation en panne,
  on passe de Service de localisation (hors produit) à … ») reste dans le
  document. Seules les alternatives tout à fait hors produit en sortent.
  L'extrémité externe est nommée par son acteur, jamais par son activité :
  c'est la règle « Word sans éléments hors produit ».
- Arbitrages :
  - Citer le rôle dans les impacts sur l'organisation suffit pour le
    contrôle « rôle qui disparaît ». C'est une heuristique, comme les
    contrôles de substance : vérifier que le texte dit vraiment son
    devenir relève de la relecture.
  - Dans le Word, les étapes hors produit restent retirées des scénarios
    (décision antérieure). Le récit du 112 garde « le système propose la
    position, l'opérateur la confirme », et l'échange figure aux
    interfaces.
- Tests :
  - `conopsAudit2.test.ts` (frontière, étape orpheline, rôle qui
    disparaît, décideur absent, exemple qui ne bute que sur relecture et
    validation) ;
  - instantané du 112 mis à jour et relu ligne à ligne ;
  - e2e `express-repairs`.

**K2 — les contrôles qui laissaient passer** (`conopsChecklist.kpiProblem`,
`conopsScenarios.duplicateScenarios`, `degradedLikeNominal`) :

- Une mesure dont la cible égale la valeur de départ (« de 25 à 25 s »)
  ne mesure aucun effet. Le contrôle essentiel « mesures chiffrées » la
  refuse désormais, à la virgule près (« 4,5 » = « 4.5 min »), et
  Vérifier la signale sur sa ligne.
- Deux scénarios retenus qui racontent la même chose (même titre, ou même
  mission, même famille et mêmes étapes) : contrôle recommandé
  « duplicates ».
- Une panne ou une exception qui déroule exactement les étapes d'un
  nominal ne montre aucun mode dégradé : contrôle recommandé
  « degradedDiffers ».
- Corrigé au passage dans Vérifier : la liste des mesures à chiffrer se
  recalculait à chaque frappe. La ligne disparaissait au premier chiffre
  tapé dans la cible (le « 1 » de « 10 »), ce que l'e2e (qui remplit le
  champ d'un coup) ne voyait pas. Les lignes ouvertes restent pendant la
  saisie, et le titre passe à « ✓ ».
- Arbitrages :
  - Pas de contrôle « cible pire que le départ » : le sens voulu (baisser
    un délai, monter un taux) n'est pas dans le modèle, et le deviner
    donnerait de fausses alertes.
  - Doublons et panne = nominal restent recommandés, pas essentiels : ce
    sont des maladresses du récit, pas des erreurs du document.
  - Les contradictions de chiffres entre sections et l'acteur cité mais
    absent restent à la relecture par l'IA, dont la consigne les demande.
    Elles ne sont mesurables qu'avec une vraie clé (eval).
- Tests :
  - `conopsAudit2.test.ts` (K2) ;
  - e2e `express-repairs` : la cible se tape touche par touche ;
  - `express-verify` mis à jour : le panneau reste, avec ✓.

**K3 — un Word lisible** (`exportConops.buildConopsDocx`, `conopsDocument`,
`conopsScenarios.decisionShares`) :

- **Sommaire.** Une page après la page de garde, un titre par section,
  cliquable (signets sur les titres de section). Le Word du 112 faisait
  17 pages sans sommaire.
- **Pagination.**
  - Une ligne de tableau ne se coupe plus entre deux pages (« aux heures
    | de pointe »), et la ligne d'en-tête se répète.
  - Le libellé d'un champ (« Priorités entre les changements : ») et le
    titre d'une liste restent avec leur texte, au lieu de finir seuls en
    bas de page.
- **Redondances.**
  - Les chiffres des mesures revenaient quatre fois. Quand les avantages
    sont rédigés, le §10 renvoie au §9 au lieu de répéter « gain visé ».
  - Les limitations du cadrage renvoient au §1.
  - L'écran d'édition garde le détail.
- **Cellules allégées.**
  - Avec une seule mission, son nom n'est plus répété après chaque
    activité du périmètre.
  - Les interfaces écrivent « activité — acteur », au lieu de deux
    parenthèses de suite.
- **« Qui décide quoi ».** Deux phrases : les décisions clés, puis le
  partage aux étapes. Mêlées, on lisait les étapes comme un détail du
  dernier scénario.
- Arbitrages :
  - Sommaire sans numéros de page : un champ de renvoi ne s'affiche
    qu'après une mise à jour manuelle dans Word (F9), et un sommaire vide
    à l'ouverture serait pire. Les liens suffisent pour naviguer.
  - Les allègements ne touchent que le document (Word, aperçu). L'écran
    d'édition garde les noms de mission et les chiffres, utiles pendant
    la saisie.
  - Reste : un paragraphe d'introduction peut encore finir séparé du
    tableau qui le suit (§8 du 112). C'est mineur, et le corriger
    demanderait de connaître le bloc suivant au moment du rendu.
- Tests : instantané du 112 relu ; Word rendu en PDF vérifié page par
  page ; tests mis à jour (interfaces, « qui décide quoi »).

**K4 — ce qui est décidé au point de décision** (`ConopsDecisionPoint.what`,
Go et TS) :

- Avant ce lot, le point de décision disait qui, quand et sur quelle
  information, mais pas quoi : « le chef de salle décide, au 5e appel… ».
  Il dit désormais « le chef de salle décide de regrouper les appels sur
  l'événement, au 5e appel pour un même lieu, sur la base de… ».
- Partout où le point de décision vit :
  - le modèle (`what`, omis s'il est vide) ;
  - l'éditeur de scénario (« Ce qui est décidé ») ;
  - le texte du document ;
  - la file de relecture ;
  - les indicateurs de l'étape 3 ;
  - les trous à combler.
- IA :
  - La consigne des scénarios et le schéma de l'outil demandent `what`
    (« d'engager les moyens », « s'il faut regrouper les appels »).
  - L'étape « fiches » le complète quand il manque, sans rien remplacer :
    chaque partie du point de décision se remplit si elle est vide.
- Contrôle : « fiches complètes » exige qui décide **quoi**.
- Vérifier : un panneau « Fiches incomplètes » liste ce qui manque à chaque
  fiche. « ✨ Compléter les fiches par l'IA » lance l'étape « fiches »,
  sans passer par le mode Expert. La raison d'une option écartée s'écrit
  toujours à l'étape 3.
- Exemple 112 : ce qui est décidé, pour les 5 scénarios retenus.
- Arbitrages :
  - Un champ de plus dans la fiche plutôt qu'une phrase libre : le
    contrôle et l'IA peuvent le viser.
  - Le texte commence par « de » ou « s'il faut » pour s'enchaîner après
    « décide ».
  - Un produit existant dont les fiches n'ont pas « quoi » ne passe plus
    le contrôle essentiel : c'est voulu (l'information manquait), et
    Vérifier le complète en un clic.
- Tests :
  - `conopsAudit2.test.ts` (K4) ;
  - `product_test.go` : aller-retour JSON ;
  - fixtures des tests de fiches mises à jour ;
  - e2e `express-repairs` : fiche complétée par l'IA simulée.

**K5 — risques qualifiés, échéance et version des mesures d'efficacité**
(`domain.ConopsRisk`, `conopsRisks.ts`, `ProductKpi.versionId/horizon`,
`conopsDocument.kpiDeadline`) :

- **Risques.** Avant ce lot, un risque était une ligne de texte, sans
  conséquence ni parade : un registre qu'on ne peut pas piloter. Un
  risque dit maintenant ce qui peut arriver, ce que cela coûte s'il
  survient, et la parade (prévention ou repli). Code RSQ-001… stable.
  - Saisie : à l'étape Cadrer, un tableau sur place (risque, conséquence,
    parade, retirer), à la place de la zone « un risque par ligne ».
  - Document : au §8, un tableau « Risque | Conséquence s'il survient |
    Parade » ; une case vide s'écrit « ? ». Même tableau dans le Word.
  - Contrôle recommandé « Chaque risque a sa conséquence et sa parade »
    (`riskMitigation`, étape Cadrer), qui nomme les codes incomplets.
  - IA : le champ reste rédigeable comme les autres, une ligne par risque
    (« RSQ-001 — … — conséquence : … — parade : … »). La ligne se relit
    en trois parties. Un risque reconnu (même code, ou même texte) ne voit
    que ses parties vides complétées ; un risque nouveau s'ajoute ; aucun
    n'est retiré. « Réparer (IA) » sur le contrôle demande à l'IA de
    compléter les risques existants en reprenant leur code. Un trou
    « [à préciser] » dans une partie se comble sur place (Vérifier).
- **Mesures d'efficacité.** « 25 → 10 s », mais pour quand et avec
  quelle version ? Un KPI porte maintenant la version du produit qui doit
  tenir la cible (lien tolérant vers les versions) et une échéance en
  texte libre (« 6 mois après la mise en service »).
  - Saisie : Cadrer › Stratégie (champ « Échéance », liste « Version »)
    et le panneau Vérifier des mesures à chiffrer (colonne « Échéance »).
  - Document : colonne « Échéance » au §9 (« V1 — Prise d'appel unifiée,
    6 mois après la mise en service ») ; entre parenthèses dans les
    effets attendus du §1. Sans aucune échéance, la colonne disparaît du
    Word (règle des colonnes vides du lot I3).
  - Contrôle recommandé « Chaque mesure d'efficacité dit pour quand »
    (`moeHorizon`) : une échéance ou une version suffit.
  - IA : la suggestion de KPI propose une échéance seulement si le
    cadrage la donne ; sinon elle la laisse vide (pas de trou imposé).
- **Données d'avant.** Le type de `risks` change (chaîne → objet) sans
  nouvelle clé :
  - Go : `ConopsRisk.UnmarshalJSON` relit une chaîne ; `Normalize` donne
    un id tiré du texte et le premier code libre. Deux lectures donnent
    le même id, et un import d'ancien dossier reconnaît un risque déjà
    présent (même texte) au lieu de le dupliquer.
  - Client : `migrateRisks` fait de même pour ce qui ne passe pas par le
    serveur.
  - Versions figées : leur document et leur contexte sont conservés tels
    quels ; une version d'avant (risques en lignes) se relit, se compare
    et s'exporte encore (préfixe R1, R2… dans le Word).
- Exemple 112 : deux risques qualifiés ; chaque KPI a sa version et son
  échéance. Il ne bute toujours que sur la relecture et la validation.
- Arbitrages :
  - Même clé `risks` plutôt qu'une nouvelle : une seule notion, relue
    côté serveur, sans double source de vérité.
  - Rédaction par l'IA en lignes balisées plutôt qu'un nouveau schéma de
    réponse : le protocole des champs ne change pas ; la relecture des
    lignes est tolérante (sans balise, la ligne entière est le risque).
  - Les deux contrôles sont recommandés, pas essentiels : un produit
    existant ne devient pas invalidable du jour au lendemain ; la liste
    de vérification et « Réparer (IA) » les signalent.
  - Échéance en texte libre (pas une date) : « 6 mois après la mise en
    service » se dit avant de connaître la date ; une version suffit au
    contrôle car elle situe la cible dans le plan du produit.
- Tests :
  - `conopsAudit2.test.ts` (K5) : relecture des risques d'avant, §8,
    contrôle, lignes de l'IA sans écrasement, trou comblé, version figée
    d'avant, échéance et contrôle ;
  - `product_test.go` : chaîne relue, id stable, code libre, aller-retour
    (risques et KPI) ;
  - instantané du 112 relu (§1, §8, §9) ;
  - e2e `conops` : risque saisi sur place, §8, contrôle de la parade.
