package robot

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"pulse-missionmap/internal/domain"
)

// Connecteur « dossier local » (décision utilisateur) : écrit l'export
// directement dans le dossier du projet Robot Framework, sur la machine qui
// exécute le serveur. Le serveur écoute par défaut sur toutes les
// interfaces (MMM_ADDR=":8080") et l'API n'est pas authentifiée : chaque
// écriture est donc bornée —
//   - dossier sous une racine autorisée (MMM_ROBOT_ROOTS, sinon le dossier
//     personnel de l'utilisateur du serveur), liens symboliques résolus ;
//   - seuls des noms de fichiers générés (.robot à la racine du dossier, la
//     ressource sous resources/, le manifeste), jamais à travers un lien
//     symbolique, écriture atomique (fichier temporaire + renommage) ;
//   - un .robot sans la mention GeneratedMarker appartient à l'équipe :
//     jamais modifié ni supprimé ;
//   - la ressource de mots-clés n'est jamais réécrite, seulement complétée
//     (MergeResource) ;
//   - un dossier qui reçoit déjà les tests d'un AUTRE produit est refusé
//     (sinon le nettoyage des suites obsolètes supprimerait les siennes).

// ManifestName : état du dernier envoi, à la racine du dossier.
const ManifestName = ".pulse-missionmap.json"

var (
	ErrNoDir         = errors.New("aucun dossier de projet Robot Framework n'est configuré pour ce produit")
	ErrInvalidDir    = errors.New("dossier du projet Robot Framework invalide")
	ErrDirNotAllowed = errors.New("dossier du projet Robot Framework non autorisé")
	ErrOtherProduct  = errors.New("dossier du projet Robot Framework déjà utilisé par un autre produit")
)

type manifest struct {
	ProductID   string    `json:"productId"`
	ProductName string    `json:"productName"`
	Resource    string    `json:"resource"`
	Files       []string  `json:"files"`
	Keywords    []string  `json:"keywords"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type SkippedFile struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

// SyncReport : compte rendu d'un envoi, affiché tel quel par l'UI.
type SyncReport struct {
	Dir           string        `json:"dir"`
	CreatedDir    bool          `json:"createdDir"`
	Created       []string      `json:"created"`
	Updated       []string      `json:"updated"`
	Unchanged     []string      `json:"unchanged"`
	Deleted       []string      `json:"deleted"`
	Skipped       []SkippedFile `json:"skipped"`
	Resource      string        `json:"resource"`
	KeywordsAdded []string      `json:"keywordsAdded"`
	KeywordsTotal int           `json:"keywordsTotal"`
	EmptySpecs    []string      `json:"emptySpecs"`
}

type SyncOptions struct {
	// Roots : racines sous lesquelles l'écriture est permise (RootsFromEnv).
	Roots []string
	Now   time.Time
}

// RootsFromEnv : MMM_ROBOT_ROOTS (liste de chemins, séparateur du système :
// « : » sous Linux/macOS, « ; » sous Windows), sinon le dossier personnel
// de l'utilisateur qui exécute le serveur.
func RootsFromEnv() []string {
	if v := strings.TrimSpace(os.Getenv("MMM_ROBOT_ROOTS")); v != "" {
		var roots []string
		for _, r := range filepath.SplitList(v) {
			if r = strings.TrimSpace(r); r != "" {
				roots = append(roots, r)
			}
		}
		return roots
	}
	if home, err := os.UserHomeDir(); err == nil {
		return []string{home}
	}
	return nil
}

// Un seul envoi à la fois : deux envois simultanés vers le même dossier
// liraient le même manifeste.
var syncMu sync.Mutex

var resourcePathRe = regexp.MustCompile(`^resources/[A-Za-z0-9._-]+\.resource$`)

// Sync écrit l'export du produit (tout le produit : le nettoyage des suites
// obsolètes n'a de sens que sur le périmètre complet) dans dir.
func Sync(p domain.Product, traces map[string][]TraceRow, dir string, opts SyncOptions) (SyncReport, error) {
	syncMu.Lock()
	defer syncMu.Unlock()
	if opts.Now.IsZero() {
		opts.Now = time.Now()
	}

	root, createdDir, err := resolveDir(dir, opts.Roots)
	if err != nil {
		return SyncReport{}, err
	}
	report := SyncReport{Dir: root, CreatedDir: createdDir}

	prev, err := readManifest(root)
	if err != nil {
		return report, err
	}
	if prev.ProductID != "" && prev.ProductID != p.ID {
		return report, fmt.Errorf("%w : %s reçoit déjà les tests du produit « %s ». Choisissez un dossier dédié à « %s » (par exemple un sous-dossier).", ErrOtherProduct, root, prev.ProductName, p.Name)
	}
	genOpts := Options{}
	if resourcePathRe.MatchString(prev.Resource) {
		genOpts.ResourcePath = prev.Resource
	}
	e := Generate(p, genOpts, traces)
	report.Resource = e.ResourcePath
	report.KeywordsTotal = len(e.Keywords)
	report.EmptySpecs = e.EmptySpecs

	// Suites (.robot) : réécrites si elles portent la mention.
	current := map[string]bool{}
	var files []string
	for _, f := range e.Files() {
		current[f.Path] = true
		files = append(files, f.Path)
		status, reason, err := writeGenerated(root, f)
		if err != nil {
			return report, err
		}
		switch status {
		case "created":
			report.Created = append(report.Created, f.Path)
		case "updated":
			report.Updated = append(report.Updated, f.Path)
		case "unchanged":
			report.Unchanged = append(report.Unchanged, f.Path)
		default:
			report.Skipped = append(report.Skipped, SkippedFile{Path: f.Path, Reason: reason})
		}
	}

	// Suites obsolètes (SSS supprimée, ou désormais sans test) : seulement
	// celles qu'un envoi précédent de ce produit a écrites, et qui portent
	// encore la mention.
	for _, old := range prev.Files {
		if current[old] || filepath.Base(old) != old || !strings.HasSuffix(old, ".robot") {
			continue
		}
		path := filepath.Join(root, old)
		if content, ok := readRegular(path); ok && strings.HasPrefix(content, GeneratedMarker) {
			if err := os.Remove(path); err != nil {
				return report, err
			}
			report.Deleted = append(report.Deleted, old)
		}
	}

	// Ressource de mots-clés : créée ou complétée, jamais réécrite.
	known := newKeywordIndex()
	for _, k := range prev.Keywords {
		known.define(k)
	}
	scanResources(root, known)
	added, skip, err := writeResource(root, e, known, opts.Now)
	if err != nil {
		return report, err
	}
	report.KeywordsAdded = added
	if skip != nil {
		report.Skipped = append(report.Skipped, *skip)
	}

	keywords := append([]string{}, prev.Keywords...)
	seen := map[string]bool{}
	for _, k := range keywords {
		seen[normalize(k)] = true
	}
	for _, k := range e.Keywords {
		if !seen[normalize(k.Name)] {
			seen[normalize(k.Name)] = true
			keywords = append(keywords, k.Name)
		}
	}
	m := manifest{ProductID: p.ID, ProductName: p.Name, Resource: e.ResourcePath, Files: files, Keywords: keywords, UpdatedAt: opts.Now.UTC()}
	if err := writeManifest(root, m); err != nil {
		return report, err
	}
	return report, nil
}

// resolveDir valide le dossier cible et le crée au besoin (sous-dossier
// d'un dossier existant, lui-même sous une racine autorisée).
func resolveDir(dir string, roots []string) (string, bool, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return "", false, ErrNoDir
	}
	if dir == "~" || strings.HasPrefix(dir, "~/") || strings.HasPrefix(dir, `~\`) {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", false, fmt.Errorf("%w : « ~ » ne peut pas être résolu sur ce serveur, indiquez un chemin absolu", ErrInvalidDir)
		}
		dir = filepath.Join(home, dir[1:])
	}
	if !filepath.IsAbs(dir) {
		return "", false, fmt.Errorf("%w : « %s » n'est pas un chemin absolu (exemple : /home/moi/projets/tests-robot/pulse)", ErrInvalidDir, dir)
	}
	dir = filepath.Clean(dir)

	// Plus proche dossier existant, liens symboliques résolus.
	existing, missing := dir, []string{}
	for {
		info, err := os.Stat(existing)
		if err == nil {
			if !info.IsDir() {
				return "", false, fmt.Errorf("%w : %s n'est pas un dossier", ErrInvalidDir, existing)
			}
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", false, fmt.Errorf("%w : %v", ErrInvalidDir, err)
		}
		parent := filepath.Dir(existing)
		if parent == existing {
			return "", false, fmt.Errorf("%w : aucun dossier existant dans %s", ErrInvalidDir, dir)
		}
		missing = append([]string{filepath.Base(existing)}, missing...)
		existing = parent
	}
	real, err := filepath.EvalSymlinks(existing)
	if err != nil {
		return "", false, fmt.Errorf("%w : %v", ErrInvalidDir, err)
	}
	target := filepath.Join(append([]string{real}, missing...)...)

	allowed := false
	var shown []string
	for _, r := range roots {
		abs, err := filepath.Abs(r)
		if err != nil {
			continue
		}
		shown = append(shown, abs)
		if resolved, err := filepath.EvalSymlinks(abs); err == nil {
			abs = resolved
		}
		if within(abs, target) {
			allowed = true
			break
		}
	}
	if !allowed {
		where := "aucune racine n'est configurée"
		if len(shown) > 0 {
			where = "autorisé : " + strings.Join(shown, ", ")
		}
		return "", false, fmt.Errorf("%w : %s est hors des dossiers où le serveur peut écrire (%s). Choisissez un dossier sous l'une de ces racines, ou démarrez le serveur avec MMM_ROBOT_ROOTS.", ErrDirNotAllowed, target, where)
	}
	if len(missing) == 0 {
		return target, false, nil
	}
	if err := os.MkdirAll(target, 0o755); err != nil {
		return "", false, fmt.Errorf("%w : création de %s impossible : %v", ErrInvalidDir, target, err)
	}
	return target, true, nil
}

func within(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel))
}

// readRegular lit un fichier ordinaire (pas un lien symbolique) ; ok=false
// s'il n'existe pas ou n'est pas un fichier ordinaire.
func readRegular(path string) (string, bool) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", false
	}
	return string(b), true
}

func writeGenerated(root string, f File) (status, reason string, err error) {
	path := filepath.Join(root, f.Path)
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "created", "", writeAtomic(path, f.Content)
	}
	if err != nil {
		return "", "", err
	}
	if !info.Mode().IsRegular() {
		return "skipped", "lien symbolique ou fichier spécial : non modifié", nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", "", err
	}
	existing := string(b)
	if !strings.HasPrefix(existing, GeneratedMarker) {
		return "skipped", "fichier sans la mention « Généré par Pulse.MissionMap » : il appartient à votre équipe, non modifié", nil
	}
	if existing == f.Content {
		return "unchanged", "", nil
	}
	return "updated", "", writeAtomic(path, f.Content)
}

func writeResource(root string, e Export, known *keywordIndex, now time.Time) ([]string, *SkippedFile, error) {
	resDir := filepath.Join(root, filepath.FromSlash(filepath.Dir(e.ResourcePath)))
	if info, err := os.Lstat(resDir); errors.Is(err, fs.ErrNotExist) {
		if err := os.Mkdir(resDir, 0o755); err != nil {
			return nil, nil, err
		}
	} else if err != nil {
		return nil, nil, err
	} else if !info.IsDir() {
		return nil, &SkippedFile{Path: e.ResourcePath, Reason: "« resources » n'est pas un dossier (ou est un lien symbolique) : ressource non écrite"}, nil
	}
	path := filepath.Join(root, filepath.FromSlash(e.ResourcePath))
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		var missing []Keyword
		var added []string
		for _, k := range e.Keywords {
			if !known.covers(k.Name) {
				missing = append(missing, k)
				added = append(added, k.Name)
				known.define(k.Name)
			}
		}
		return added, nil, writeAtomic(path, RenderResource(e.ProductName, missing))
	}
	if err != nil {
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, &SkippedFile{Path: e.ResourcePath, Reason: "lien symbolique ou fichier spécial : non modifié"}, nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	merged, added := MergeResource(string(b), e.Keywords, known, now)
	if len(added) == 0 {
		return nil, nil, nil
	}
	return added, nil, writeAtomic(path, merged)
}

// scanResources indexe les mots-clés définis dans les fichiers .resource du
// dossier (l'équipe peut implémenter ailleurs que dans la ressource
// générée) — exploration bornée, sans suivre les liens symboliques ni
// descendre dans les dossiers cachés ou d'environnements Python.
func scanResources(root string, known *keywordIndex) {
	skipDirs := map[string]bool{"node_modules": true, "venv": true, "__pycache__": true, "site-packages": true, "results": true}
	visited := 0
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		visited++
		if visited > 20000 {
			return filepath.SkipAll
		}
		if d.IsDir() {
			if path != root && (strings.HasPrefix(d.Name(), ".") || skipDirs[d.Name()] || strings.Count(strings.TrimPrefix(path, root), string(filepath.Separator)) > 8) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !strings.HasSuffix(strings.ToLower(d.Name()), ".resource") {
			return nil
		}
		if info, err := d.Info(); err != nil || info.Size() > 2<<20 {
			return nil
		}
		if content, ok := readRegular(path); ok {
			names, _ := DefinedKeywords(content)
			for _, n := range names {
				known.define(n)
			}
		}
		return nil
	})
}

func readManifest(root string) (manifest, error) {
	var m manifest
	content, ok := readRegular(filepath.Join(root, ManifestName))
	if !ok {
		return m, nil
	}
	if err := json.Unmarshal([]byte(content), &m); err != nil {
		// Manifeste illisible (modifié à la main) : traité comme absent —
		// aucune suite n'est alors supprimée, rien n'est perdu.
		return manifest{}, nil
	}
	return m, nil
}

func manifestJSON(m manifest) string {
	sort.Strings(m.Files)
	b, _ := json.MarshalIndent(m, "", "  ")
	return string(b) + "\n"
}

func writeManifest(root string, m manifest) error {
	path := filepath.Join(root, ManifestName)
	if info, err := os.Lstat(path); err == nil && !info.Mode().IsRegular() {
		return nil
	}
	return writeAtomic(path, manifestJSON(m))
}

func writeAtomic(path, content string) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".pulse-missionmap-*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.WriteString(content); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Chmod(name, 0o644); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return err
	}
	return nil
}
