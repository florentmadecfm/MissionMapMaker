package robot

import (
	"archive/zip"
	"fmt"
	"io"
	"strings"
	"time"
)

// WriteZip écrit l'export sous forme d'archive : un dossier « <produit>/ »
// prêt à copier dans le projet Robot Framework (première installation, ou
// équipe sans accès au serveur). Pour les mises à jour, le connecteur
// (Sync) est préférable : il ne touche jamais aux mots-clés implémentés,
// alors que décompresser par-dessus remplacerait la ressource — le README
// le dit.
func WriteZip(w io.Writer, e Export, now time.Time) error {
	zw := zip.NewWriter(w)
	var names []string
	for _, f := range e.Files() {
		names = append(names, f.Path)
	}
	keywords := make([]string, 0, len(e.Keywords))
	for _, k := range e.Keywords {
		keywords = append(keywords, k.Name)
	}
	entries := append(e.Files(),
		File{Path: e.ResourcePath, Content: RenderResource(e.ProductName, e.Keywords)},
		File{Path: "README.txt", Content: readme(e, now)},
		File{Path: ManifestName, Content: manifestJSON(manifest{
			ProductID: e.ProductID, ProductName: e.ProductName, Resource: e.ResourcePath,
			Files: names, Keywords: keywords, UpdatedAt: now.UTC(),
		})},
	)
	for _, f := range entries {
		fw, err := zw.CreateHeader(&zip.FileHeader{Name: e.Slug + "/" + f.Path, Method: zip.Deflate, Modified: now})
		if err != nil {
			return err
		}
		if _, err := io.WriteString(fw, f.Content); err != nil {
			return err
		}
	}
	return zw.Close()
}

func readme(e Export, now time.Time) string {
	scope := "tout le produit"
	if e.ScopeLabel != "" {
		scope = e.ScopeLabel
	}
	lines := []string{
		fmt.Sprintf("Tests Robot Framework du produit « %s », générés par Pulse.MissionMap le %s.", e.ProductName, now.Format("02/01/2006")),
		"Périmètre : " + scope + ".",
		"",
		"CONTENU",
		"- __init__.robot : suite racine (documentation).",
		"- Une suite .robot par spécification (SSS) : ses tests V&V (tag « vv ») et les scénarios",
		"  Gherkin de ses User Stories en tests BDD français (tag « bdd », « nominal » ou « cas-limite »).",
		"- " + e.ResourcePath + " : les mots-clés appelés par les tests, à implémenter.",
		"  Tant qu'un mot-clé n'est pas implémenté, il marque le test SKIP (jamais FAIL).",
		"",
		"EXÉCUTION (Robot Framework 6.0 ou plus)",
		"  robot --dryrun .        vérifie la syntaxe sans rien exécuter",
		"  robot .                 exécute tous les tests",
		"  robot --include vv .    seulement les tests V&V (ou --include bdd, --include SSS-001...)",
		"  robot --include \"version:V1\" .   les tests de ce que prend en charge la version V1 du produit",
		"",
		"MISES À JOUR",
		"- Les fichiers .robot portant la mention « Généré par Pulse.MissionMap » sont réécrits à",
		"  chaque envoi : ne les modifiez pas (vos changements seraient perdus).",
		"- La ressource de mots-clés vous appartient. Pour mettre à jour les tests, utilisez le bouton",
		"  « Envoyer vers le projet Robot Framework » de Pulse.MissionMap : il réécrit les suites et",
		"  AJOUTE seulement les nouveaux mots-clés à la fin de la ressource, sans jamais modifier ceux",
		"  que vous avez implémentés. Ne remplacez pas votre ressource par celle d'une nouvelle archive.",
		"- " + ManifestName + " : état du dernier export, utilisé par ce bouton.",
	}
	if len(e.EmptySpecs) > 0 {
		lines = append(lines, "", "Spécifications sans test ni scénario (aucune suite) : "+strings.Join(e.EmptySpecs, ", ")+".")
	}
	return strings.Join(lines, "\n") + "\n"
}
