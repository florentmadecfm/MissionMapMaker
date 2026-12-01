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
  entre projets.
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
api/      — handlers HTTP, routing
```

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
                      (MissionSpecsPanel.tsx, vue restreinte à la Cible)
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
