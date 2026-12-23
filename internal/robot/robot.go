// Package robot exporte les tests d'un produit au format Robot Framework
// (https://robotframework.org) : une suite .robot par spécification (SSS),
// avec ses tests V&V traduits en mots-clés et les scénarios Gherkin de ses
// User Stories traduits en tests BDD en français, plus UNE ressource
// .resource déclarant tous les mots-clés à implémenter par l'équipe de
// test. Décisions utilisateur : un fichier par SSS, « mots-clés + BDD
// Gherkin », connecteur vers un dossier local (voir sync.go).
//
// Compatibilité : Robot Framework 6.0 ou plus (configuration « Language:
// French » et préfixes BDD traduits). Les préfixes utilisés sont ceux que
// TOUTES ces versions reconnaissent en français : « Étant donné »,
// « Lorsque » (et non « Quand », reconnu seulement depuis RF 7.2 environ),
// « Alors », « Et ». Les en-têtes de section restent en anglais (toujours
// acceptés, quelle que soit la langue configurée).
package robot

import (
	"fmt"
	"strings"
	"unicode"

	"pulse-missionmap/internal/domain"
)

// GeneratedMarker commence chaque fichier .robot réécrit à chaque export :
// le connecteur ne remplace ou ne supprime JAMAIS un fichier qui ne le
// porte pas (fichier écrit par l'équipe).
const GeneratedMarker = "# Généré par Pulse.MissionMap"

// TraceRow est une activité Cible qui trace une spécification
// (documentation de la suite).
type TraceRow struct {
	MissionName  string
	ActivityName string
	ActorName    string
	// VersionID : Activity.ProductVersionID (vue CONOPS) — l'id d'une
	// Product.Versions[], domain.OutOfProductVersionID ou vide. Résolu en
	// nom au rendu, depuis les versions du produit exporté : un renommage
	// se voit au prochain export sans rien d'autre à mettre à jour.
	VersionID string
}

// versionTag : étiquette de version d'une activité — nom de la version,
// « Hors produit », ou vide (non précisée, ou version disparue). Même règle
// que le frontend (productVersions.ts, versionTagOf).
func versionTag(versions []domain.ProductVersion, id string) string {
	if id == domain.OutOfProductVersionID {
		return "Hors produit"
	}
	for _, v := range versions {
		if v.ID == id {
			if name := strings.TrimSpace(v.Name); name != "" {
				return name
			}
			return "(sans nom)"
		}
	}
	return ""
}

// linkedScenarios : scénarios opérationnels du CONOPS liés à la
// spécification (ConopsScenario.SpecificationIDs), dans l'ordre du CONOPS.
func linkedScenarios(p domain.Product, specID string) []domain.ConopsScenario {
	var out []domain.ConopsScenario
	for _, sc := range p.Conops.Scenarios {
		// Une option écartée ne se joue pas : pas de tag scenario:.
		if strings.TrimSpace(sc.Code) == "" || sc.Status == "discarded" {
			continue
		}
		for _, id := range sc.SpecificationIDs {
			if id == specID {
				out = append(out, sc)
				break
			}
		}
	}
	return out
}

// scenarioTestTags : un tag « scenario:<code> » par scénario opérationnel
// lié — « robot --include "scenario:SCN-001" » joue les tests de ce que le
// scénario exige (boucle CONOPS → exigences → tests).
func scenarioTestTags(scenarios []domain.ConopsScenario) []string {
	tags := make([]string, 0, len(scenarios))
	for _, sc := range scenarios {
		tags = append(tags, Cell("scenario:"+sc.Code))
	}
	return tags
}

// versionTestTags : un tag « version:<nom> » par version du produit des
// activités qui tracent la spécification, dans l'ordre de livraison —
// « robot --include "version:V1" » joue les tests de ce que couvre V1.
func versionTestTags(versions []domain.ProductVersion, traces []TraceRow) []string {
	used := map[string]bool{}
	for _, t := range traces {
		used[t.VersionID] = true
	}
	var tags []string
	for _, v := range versions {
		if used[v.ID] {
			tags = append(tags, Cell("version:"+versionTag(versions, v.ID)))
		}
	}
	return tags
}

// Options de génération.
type Options struct {
	// SpecIDs restreint l'export à certaines spécifications (onglet de
	// mission) ; nil : tout le produit.
	SpecIDs map[string]bool
	// ScopeLabel décrit le périmètre (documentation, README) ; vide : tout
	// le produit.
	ScopeLabel string
	// ResourcePath impose le chemin de la ressource de mots-clés : celui
	// d'un envoi précédent (manifeste), pour qu'un produit renommé continue
	// d'importer la ressource où l'équipe a implémenté ses mots-clés. Vide :
	// « resources/<nom du produit>.resource ».
	ResourcePath string
}

type File struct {
	// Chemin relatif au dossier du projet Robot Framework.
	Path    string
	Content string
}

// Keyword est un mot-clé à déclarer dans la ressource : nom tel qu'écrit
// dans les tests (échappé) et documentation (d'où il vient).
type Keyword struct {
	Name string
	Doc  string
}

type Export struct {
	ProductID   string
	ProductName string
	// Nom de dossier/fichier dérivé du nom du produit (zip, ressource).
	Slug         string
	Init         File
	Suites       []File
	ResourcePath string
	Keywords     []Keyword
	// Codes des spécifications exportables mais sans test ni scénario
	// (aucune suite générée pour elles).
	EmptySpecs []string
	ScopeLabel string
}

// Files : fichiers .robot générés (__init__ compris), réécrits à chaque
// envoi.
func (e Export) Files() []File {
	return append([]File{e.Init}, e.Suites...)
}

// Generate construit l'export d'un produit. traces : activités Cible qui
// tracent chaque spécification (par id), pour la documentation.
func Generate(p domain.Product, opts Options, traces map[string][]TraceRow) Export {
	slug := Slug(p.Name)
	e := Export{
		ProductID:    p.ID,
		ProductName:  p.Name,
		Slug:         slug,
		ResourcePath: "resources/" + slug + ".resource",
		ScopeLabel:   opts.ScopeLabel,
	}
	if opts.ResourcePath != "" {
		e.ResourcePath = opts.ResourcePath
	}
	kw := newKeywordSet()
	usedFiles := map[string]bool{"__init__": true}

	for _, spec := range p.Specifications {
		if opts.SpecIDs != nil && !opts.SpecIDs[spec.ID] {
			continue
		}
		var tests []domain.TestScenario
		for _, t := range p.TestScenarios {
			if t.SpecificationID == spec.ID {
				tests = append(tests, t)
			}
		}
		var stories []domain.GherkinUserStory
		scenarioCount := 0
		for _, us := range p.UserStories {
			if us.SpecificationID == spec.ID {
				stories = append(stories, us)
				scenarioCount += len(us.Scenarios)
			}
		}
		if len(tests) == 0 && scenarioCount == 0 {
			e.EmptySpecs = append(e.EmptySpecs, spec.Code)
			continue
		}
		name := uniqueFileName(fileBase(spec.Code), usedFiles)
		e.Suites = append(e.Suites, File{
			Path:    name + ".robot",
			Content: renderSuite(p, spec, tests, stories, traces[spec.ID], e.ResourcePath, kw),
		})
	}

	e.Keywords = kw.list
	e.Init = File{Path: "__init__.robot", Content: renderInit(p, e)}
	return e
}

// --- Échappement Robot Framework ---

// reserved : mots réservés des structures de contrôle — un pas de test qui
// se réduirait exactement à l'un d'eux serait interprété comme tel.
var reserved = map[string]bool{
	"FOR": true, "END": true, "IF": true, "ELSE": true, "ELSE IF": true, "WHILE": true, "TRY": true,
	"EXCEPT": true, "FINALLY": true, "RETURN": true, "BREAK": true, "CONTINUE": true, "VAR": true, "GROUP": true,
}

// Cell rend un texte libre utilisable comme UNE cellule Robot Framework :
// espaces multiples, tabulations et retours à la ligne réduits à une
// espace (deux espaces séparent les cellules), barre oblique inverse,
// syntaxe de variable (${, @{, &{, %{) et début de commentaire échappés.
func Cell(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return ""
	}
	s = strings.ReplaceAll(s, `\`, `\\`)
	for _, v := range []string{"${", "@{", "&{", "%{"} {
		s = strings.ReplaceAll(s, v, `\`+v)
	}
	if strings.HasPrefix(s, "#") || strings.HasPrefix(s, "[") || strings.HasPrefix(s, "...") || reserved[s] {
		s = `\` + s
	}
	return s
}

// normalize : comparaison de noms de mots-clés comme Robot Framework
// (insensible à la casse, aux espaces et aux tirets bas).
func normalize(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		if r == ' ' || r == '_' || r == '\\' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func lowerFirst(s string) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) < 2 {
		return string(r)
	}
	// Sigle conservé ("SMS envoyé") : deuxième lettre aussi en majuscule.
	if unicode.IsUpper(r[0]) && !unicode.IsUpper(r[1]) {
		r[0] = unicode.ToLower(r[0])
	}
	return string(r)
}

var accents = strings.NewReplacer(
	"à", "a", "â", "a", "ä", "a", "á", "a", "ã", "a", "é", "e", "è", "e", "ê", "e", "ë", "e",
	"î", "i", "ï", "i", "í", "i", "ô", "o", "ö", "o", "ó", "o", "ù", "u", "û", "u", "ü", "u", "ú", "u",
	"ç", "c", "œ", "oe", "æ", "ae", "ñ", "n", "ÿ", "y",
)

// Slug dérive un nom de fichier sûr (ASCII minuscule, tirets) d'un nom
// libre.
func Slug(name string) string {
	s := accents.Replace(strings.ToLower(name))
	var b strings.Builder
	dash := false
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	out := strings.TrimRight(b.String(), "-")
	if out == "" {
		return "produit"
	}
	return out
}

// fileBase : nom de fichier de la suite d'une SSS, dérivé de son code
// (« SSS-001 » → « SSS-001.robot ») : Robot Framework en tire le nom de la
// suite, stable tant que le code ne change pas.
func fileBase(code string) string {
	var b strings.Builder
	for _, r := range accents.Replace(strings.TrimSpace(code)) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	if b.Len() == 0 {
		return "SSS"
	}
	return b.String()
}

func uniqueFileName(base string, used map[string]bool) string {
	name := base
	for i := 2; used[strings.ToLower(name)]; i++ {
		name = fmt.Sprintf("%s_%d", base, i)
	}
	used[strings.ToLower(name)] = true
	return name
}

// --- Mots-clés ---

type keywordSet struct {
	list  []Keyword
	index map[string]int
	users map[string][]string
}

func newKeywordSet() *keywordSet {
	return &keywordSet{index: map[string]int{}, users: map[string][]string{}}
}

// add enregistre un mot-clé (une seule fois par nom normalisé) et la
// référence qui l'utilise ; renvoie le nom tel qu'il doit être appelé.
func (k *keywordSet) add(name, kind, usedBy string) string {
	key := normalize(name)
	i, ok := k.index[key]
	if !ok {
		i = len(k.list)
		k.index[key] = i
		k.list = append(k.list, Keyword{Name: name})
	}
	if !contains(k.users[key], usedBy) {
		k.users[key] = append(k.users[key], usedBy)
	}
	users := k.users[key]
	shown := users
	if len(shown) > 6 {
		shown = append(append([]string{}, shown[:6]...), "…")
	}
	k.list[i].Doc = fmt.Sprintf("%s — utilisé par %s.", kind, strings.Join(shown, ", "))
	return k.list[i].Name
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// --- Rendu ---

const sep = "    "

func line(cells ...string) string {
	var kept []string
	for _, c := range cells {
		if c != "" {
			kept = append(kept, c)
		}
	}
	return strings.Join(kept, sep)
}

// docLines rend une [Documentation] (ou Documentation de suite) sur
// plusieurs lignes : chaque ligne de texte devient une ligne « ... ».
func docLines(indent, setting string, lines []string) []string {
	var cleaned []string
	for _, l := range lines {
		if c := Cell(l); c != "" {
			cleaned = append(cleaned, c)
		}
	}
	if len(cleaned) == 0 {
		return nil
	}
	out := []string{indent + line(setting, cleaned[0])}
	for _, l := range cleaned[1:] {
		out = append(out, indent+line("...", l))
	}
	return out
}

var statusLabels = map[string]string{"draft": "brouillon", "approved": "approuvé", "deprecated": "obsolète"}

func statusTag(status string) string {
	if l, ok := statusLabels[status]; ok {
		return l
	}
	return Cell(status)
}

func header(resourcePath string) []string {
	return []string{
		GeneratedMarker + " — ne pas modifier : ce fichier est réécrit à chaque envoi.",
		"# Implémentez les mots-clés dans " + resourcePath + " (jamais écrasé par un envoi).",
		"# Robot Framework 6.0 ou plus (langue française pour les préfixes BDD).",
		"Language: French",
		"",
	}
}

func renderSuite(p domain.Product, spec domain.Specification, tests []domain.TestScenario, stories []domain.GherkinUserStory, traces []TraceRow, resourcePath string, kw *keywordSet) string {
	out := header(resourcePath)
	out = append(out, "*** Settings ***")
	doc := []string{fmt.Sprintf("%s — %s", spec.Code, spec.Text)}
	if strings.TrimSpace(spec.Rationale) != "" {
		doc = append(doc, "Justification : "+spec.Rationale)
	}
	for _, t := range traces {
		label := t.ActivityName
		if t.ActorName != "" {
			label += " — " + t.ActorName
		}
		entry := fmt.Sprintf("Activité (Cible) : %s (mission %s)", label, t.MissionName)
		if tag := versionTag(p.Versions, t.VersionID); tag != "" {
			entry += " — version : " + tag
		}
		doc = append(doc, entry)
	}
	scenarios := linkedScenarios(p, spec.ID)
	for _, sc := range scenarios {
		doc = append(doc, fmt.Sprintf("Scénario opérationnel (CONOPS) : %s — %s", sc.Code, sc.Title))
	}
	out = append(out, docLines("", "Documentation", doc)...)
	out = append(out,
		line("Metadata", "Produit", Cell(p.Name)),
		line("Metadata", "Spécification", Cell(spec.Code)),
		line("Metadata", "Statut", statusTag(spec.Status)),
		line("Resource", "${CURDIR}/"+resourcePath),
		line(append(append([]string{"Test Tags", Cell(spec.Code)}, versionTestTags(p.Versions, traces)...), scenarioTestTags(scenarios)...)...),
		"",
		"*** Test Cases ***",
	)

	usedNames := map[string]bool{}
	testName := func(name string) string {
		base := Cell(name)
		if base == "" {
			// Une ligne vide ne nomme pas de test (Robot Framework
			// rattacherait ses étapes au test précédent ou refuserait le
			// fichier).
			base = "Test sans titre"
		}
		n := base
		for i := 2; usedNames[normalize(n)]; i++ {
			n = fmt.Sprintf("%s (%d)", base, i)
		}
		usedNames[normalize(n)] = true
		return n
	}

	// Tests V&V : chaque action, chaque résultat attendu et chaque critère
	// d'acceptation deviennent un mot-clé.
	for _, t := range tests {
		out = append(out, testName(strings.TrimSpace(t.Code+" "+t.Title)))
		var doc []string
		if strings.TrimSpace(t.Preconditions) != "" {
			doc = append(doc, "Préconditions : "+t.Preconditions)
		}
		if len(t.AcceptanceCriteria) > 0 {
			doc = append(doc, "Critères d'acceptation :")
			for _, c := range t.AcceptanceCriteria {
				doc = append(doc, "- "+c)
			}
		}
		out = append(out, docLines(sep, "[Documentation]", doc)...)
		tags := []string{"[Tags]", "vv", statusTag(t.Status)}
		if t.UserStoryID != "" {
			for _, us := range stories {
				if us.ID == t.UserStoryID {
					tags = append(tags, Cell(us.Code))
				}
			}
		}
		out = append(out, sep+line(tags...))
		steps := 0
		for _, s := range t.Steps {
			if a := Cell(s.Action); a != "" {
				out = append(out, sep+kw.add(a, "Action", t.Code))
				steps++
			}
			if r := Cell(s.ExpectedResult); r != "" {
				out = append(out, sep+kw.add("Vérifier que "+lowerFirst(r), "Résultat attendu", t.Code))
				steps++
			}
		}
		for _, c := range t.AcceptanceCriteria {
			if cc := Cell(c); cc != "" {
				out = append(out, sep+kw.add("Vérifier le critère : "+cc, "Critère d'acceptation", t.Code))
				steps++
			}
		}
		if steps == 0 {
			out = append(out, sep+line("Skip", "Test sans étape : à compléter dans Pulse.MissionMap."))
		}
		out = append(out, "")
	}

	// Scénarios Gherkin des User Stories : tests BDD en français.
	for _, us := range stories {
		for _, sc := range us.Scenarios {
			out = append(out, testName(fmt.Sprintf("%s %s — %s", us.Code, us.Title, sc.Title)))
			doc := []string{narrative(us)}
			if len(us.AcceptanceCriteria) > 0 {
				doc = append(doc, "Critères d'acceptation :")
				for _, c := range us.AcceptanceCriteria {
					doc = append(doc, "- "+c)
				}
			}
			out = append(out, docLines(sep, "[Documentation]", doc)...)
			kind := "nominal"
			if sc.EdgeCase {
				kind = "cas-limite"
			}
			out = append(out, sep+line("[Tags]", "bdd", Cell(us.Code), kind, statusTag(us.Status)))
			steps := 0
			for _, group := range []struct {
				prefix string
				steps  []string
			}{{"Étant donné", sc.Given}, {"Lorsque", sc.When}, {"Alors", sc.Then}} {
				first := true
				for _, step := range group.steps {
					s := Cell(step)
					if s == "" {
						continue
					}
					name := kw.add(s, "Étape Gherkin", us.Code)
					prefix := "Et"
					if first {
						prefix = group.prefix
						first = false
					}
					out = append(out, sep+prefix+" "+name)
					steps++
				}
			}
			if steps == 0 {
				out = append(out, sep+line("Skip", "Scénario sans étape : à compléter dans Pulse.MissionMap."))
			}
			out = append(out, "")
		}
	}
	return strings.Join(out, "\n")
}

// elide : « que » + « administrateur » → « qu'administrateur », « de » +
// « être » → « d'être » (même règle que gherkin.ts côté frontend).
func elide(word, text string) string {
	if r := []rune(strings.ToLower(text)); len(r) > 0 && strings.ContainsRune("aeiouyàâäéèêëîïôöùûüœæh", r[0]) {
		return word[:len(word)-1] + "'" + text
	}
	return word + " " + text
}

// narrative : récit de la User Story, formulé comme dans la fiche
// d'activité (« En tant que …, je veux … afin de … »).
func narrative(us domain.GherkinUserStory) string {
	var b strings.Builder
	if s := strings.TrimSpace(us.AsA); s != "" {
		b.WriteString("En tant " + elide("que", s))
	}
	if s := strings.TrimSpace(us.IWant); s != "" {
		if b.Len() > 0 {
			b.WriteString(", ")
		}
		b.WriteString("je veux " + s)
	}
	if s := strings.TrimSpace(us.SoThat); s != "" {
		if b.Len() > 0 {
			b.WriteString(" ")
		}
		b.WriteString("afin " + elide("de", lowerFirst(s)))
	}
	if b.Len() == 0 {
		return us.Title
	}
	return b.String() + "."
}

func renderInit(p domain.Product, e Export) string {
	out := []string{
		GeneratedMarker + " — ne pas modifier : ce fichier est réécrit à chaque envoi.",
		"",
		"*** Settings ***",
	}
	doc := []string{fmt.Sprintf("Tests du produit « %s » générés par Pulse.MissionMap : une suite par spécification (SSS).", p.Name)}
	if e.ScopeLabel != "" {
		doc = append(doc, "Périmètre : "+e.ScopeLabel)
	}
	doc = append(doc, "Tag « vv » : tests de vérification/validation ; tag « bdd » : scénarios Gherkin des User Stories.")
	doc = append(doc, "Tag « version:<nom> » : versions du produit des activités tracées par la spécification (robot --include \"version:V1\").")
	doc = append(doc, "Tag « scenario:<code> » : scénarios opérationnels du CONOPS liés à la spécification (robot --include \"scenario:SCN-001\").")
	doc = append(doc, "Mots-clés à implémenter : "+e.ResourcePath+" (non implémentés, ils marquent le test SKIP).")
	out = append(out, docLines("", "Documentation", doc)...)
	out = append(out, line("Metadata", "Généré par", "Pulse.MissionMap"), "")
	return strings.Join(out, "\n")
}

// keywordBlock : définition d'un mot-clé non encore implémenté — il marque
// le test SKIP (et non FAIL) tant que l'équipe ne l'a pas écrit.
func keywordBlock(k Keyword) []string {
	return []string{
		k.Name,
		sep + line("[Documentation]", Cell(k.Doc)),
		sep + line("[Tags]", "à-implémenter"),
		// k.Name est déjà échappé : le message l'est à partir du nom lisible.
		sep + line("Skip", Cell("Mot-clé à implémenter : "+unescape(k.Name))),
		"",
	}
}

// RenderResource : nouvelle ressource déclarant les mots-clés donnés
// (première création, ou zip).
func RenderResource(productName string, keywords []Keyword) string {
	out := []string{
		fmt.Sprintf("# Mots-clés des tests du produit « %s », créés par Pulse.MissionMap : à implémenter par l'équipe de test.", productName),
		"# Ce fichier vous appartient : un nouvel envoi ne modifie jamais un mot-clé existant, il ajoute seulement les nouveaux à la fin.",
		"# Un mot-clé non implémenté (Skip) marque le test SKIP : remplacez son corps par l'implémentation.",
		"",
		"*** Keywords ***",
	}
	for _, k := range keywords {
		out = append(out, keywordBlock(k)...)
	}
	return strings.Join(out, "\n")
}
