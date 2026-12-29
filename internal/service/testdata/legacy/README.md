# Dossiers data écrits par d'anciennes versions

Chaque dossier a été produit par le serveur de l'ancienne version
indiquée (`git worktree` sur le commit, `go build ./cmd/server`), en
créant les données par sa propre API : les fichiers sont donc exactement
ceux que cette version écrivait sur disque. Sauvegardes horodatées
(`backups/`) retirées.

| Dossier | Commit | Ce qu'il illustre |
|---|---|---|
| `c4bb410-sans-produit` | c4bb410 (le plus ancien de l'historique) | missions seules, exigences et tests dans la Cible, pas de produits |
| `48b0e2b-premiers-produits` | 48b0e2b | premier `products.json` (vision, différenciateurs, piliers, KPI) ; exigences encore dans la mission |
| `a1c953e-exigences-dans-les-missions` | a1c953e~1 | juste avant le déplacement des exigences vers le produit |
| `1b616aa-avant-refonte` | 1b616aa~1 | juste avant la refonte CONOPS : produit avec ses exigences, versions et champs CONOPS d'alors (`assumptions`, `risks`, scénarios) |

Contenu identique partout : la mission « Servir un client à table »
(Actuel : 3 activités, irritants, user story, persona ; Cible : 2
activités, une exigence SSS-001 et son test) et, quand la version les
connaît, le produit « Commande à table ».
