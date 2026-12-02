package robot

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

// Fusion de la ressource de mots-clés : le fichier appartient à l'équipe de
// test dès sa création (elle y implémente les mots-clés). Un nouvel envoi
// n'y modifie, ne réordonne et ne supprime JAMAIS rien : il ajoute à la fin
// les seuls mots-clés manquants — ceux qu'aucun mot-clé déjà défini (même
// avec arguments intégrés, ou préfixe BDD dans son nom) ne couvre, et que
// Pulse.MissionMap n'a jamais ajoutés auparavant (manifeste, voir sync.go :
// un mot-clé supprimé par l'équipe — implémenté dans une bibliothèque
// Python, par exemple — n'est pas recréé, sans quoi le bouchon masquerait
// l'implémentation).

// keywordSections : noms de la section des mots-clés, en anglais et en
// français (les deux langues que les fichiers générés utilisent ou que
// l'équipe peut choisir avec « Language: French »).
var keywordSections = map[string]bool{
	"keywords": true, "keyword": true, "user keywords": true, "user keyword": true,
	"mots-clés": true, "mots-clé": true, "mots clés": true, "mots-clefs": true,
}

var cellSplit = regexp.MustCompile(`\t|  +`)

func firstCell(line string) string {
	return strings.TrimSpace(cellSplit.Split(strings.TrimSpace(line), 2)[0])
}

func sectionName(line string) string {
	return strings.ToLower(strings.TrimSpace(strings.Trim(firstCell(line), "*")))
}

// DefinedKeywords renvoie les noms des mots-clés définis dans le texte
// d'un fichier de ressource Robot Framework (format « espaces »), et le
// nom de sa dernière section.
func DefinedKeywords(content string) (names []string, lastSection string) {
	inKeywords := false
	for _, raw := range strings.Split(content, "\n") {
		line := strings.TrimRight(raw, "\r")
		if strings.HasPrefix(line, "*") {
			lastSection = sectionName(line)
			inKeywords = keywordSections[lastSection]
			continue
		}
		if !inKeywords || line == "" || line[0] == ' ' || line[0] == '\t' || line[0] == '#' {
			continue
		}
		if name := firstCell(line); name != "" && name != "..." {
			names = append(names, name)
		}
	}
	return names, lastSection
}

// bddPrefixes : préfixes que Robot Framework retire d'un appel s'il ne
// trouve pas le nom complet — un mot-clé défini AVEC l'un d'eux couvre
// aussi le pas sans préfixe.
var bddPrefixes = []string{"étant donné", "etant donne", "lorsque", "quand", "alors", "et", "mais", "soit", "given", "when", "then", "and", "but"}

func stripBDD(name string) string {
	lower := strings.ToLower(name)
	for _, p := range bddPrefixes {
		if strings.HasPrefix(lower, p+" ") {
			return strings.TrimSpace(name[len(p)+1:])
		}
	}
	return name
}

// unescape : forme « appelée » d'un nom échappé (Cell) — sans les barres
// obliques inverses d'échappement.
func unescape(s string) string {
	var b strings.Builder
	escaped := false
	for _, r := range s {
		if r == '\\' && !escaped {
			escaped = true
			continue
		}
		escaped = false
		b.WriteRune(r)
	}
	return b.String()
}

// embeddedPattern : expression régulière d'un nom de mot-clé à arguments
// intégrés (« Le client commande ${n} plats »), nil s'il n'en a pas. Comme
// Robot Framework : insensible à la casse, motif personnalisé
// « ${nom:motif} » respecté, « .*? » sinon ; « \${ » n'est pas une
// variable.
func embeddedPattern(name string) *regexp.Regexp {
	var b strings.Builder
	var literal strings.Builder
	found := false
	for i := 0; i < len(name); i++ {
		c := name[i]
		if c == '\\' && i+1 < len(name) {
			literal.WriteByte(name[i+1])
			i++
			continue
		}
		if c == '$' && i+1 < len(name) && name[i+1] == '{' {
			if end := strings.IndexByte(name[i+2:], '}'); end >= 0 {
				inner := name[i+2 : i+2+end]
				pattern := ".*?"
				if j := strings.Index(inner, ":"); j >= 0 {
					if _, err := regexp.Compile(inner[j+1:]); err == nil {
						pattern = inner[j+1:]
					}
				}
				b.WriteString(regexp.QuoteMeta(literal.String()))
				literal.Reset()
				b.WriteString("(?:" + pattern + ")")
				found = true
				i += 2 + end
				continue
			}
		}
		literal.WriteByte(c)
	}
	if !found {
		return nil
	}
	b.WriteString(regexp.QuoteMeta(literal.String()))
	re, err := regexp.Compile("(?i)^" + b.String() + "$")
	if err != nil {
		return nil
	}
	return re
}

// keywordIndex : mots-clés déjà couverts (définis par l'équipe ou déjà
// ajoutés une fois par Pulse.MissionMap).
type keywordIndex struct {
	exact    map[string]bool
	embedded []*regexp.Regexp
}

func newKeywordIndex() *keywordIndex { return &keywordIndex{exact: map[string]bool{}} }

func (k *keywordIndex) define(name string) {
	for _, n := range []string{name, stripBDD(name)} {
		k.exact[normalize(n)] = true
		if re := embeddedPattern(n); re != nil {
			k.embedded = append(k.embedded, re)
		}
	}
}

func (k *keywordIndex) covers(name string) bool {
	if k.exact[normalize(name)] {
		return true
	}
	called := unescape(name)
	for _, re := range k.embedded {
		if re.MatchString(called) {
			return true
		}
	}
	return false
}

// MergeResource ajoute à la fin d'une ressource existante les mots-clés
// que known ne couvre pas, sans rien modifier d'autre. Renvoie le nouveau
// contenu et les noms ajoutés (contenu inchangé si aucun).
func MergeResource(existing string, keywords []Keyword, known *keywordIndex, now time.Time) (string, []string) {
	var missing []Keyword
	for _, kw := range keywords {
		if !known.covers(kw.Name) {
			missing = append(missing, kw)
			known.define(kw.Name)
		}
	}
	if len(missing) == 0 {
		return existing, nil
	}
	var b strings.Builder
	b.WriteString(existing)
	if existing != "" && !strings.HasSuffix(existing, "\n") {
		b.WriteString("\n")
	}
	if _, last := DefinedKeywords(existing); !keywordSections[last] {
		b.WriteString("\n*** Keywords ***\n")
	}
	plural := "s"
	if len(missing) == 1 {
		plural = ""
	}
	fmt.Fprintf(&b, "\n# Ajouté%s par Pulse.MissionMap le %s : %d mot%s-clé%s à implémenter.\n", plural, now.Format("2006-01-02"), len(missing), plural, plural)
	added := make([]string, 0, len(missing))
	for _, kw := range missing {
		b.WriteString(strings.Join(keywordBlock(kw), "\n"))
		b.WriteString("\n")
		added = append(added, kw.Name)
	}
	return b.String(), added
}
