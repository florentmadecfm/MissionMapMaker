package service

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"pulse-missionmap/internal/domain"
	"pulse-missionmap/internal/storage"
)

// Import d'un dossier data d'une version précédente (demande utilisateur :
// « les /data des versions précédentes, avant la refonte, doivent pouvoir
// être importées dans cette nouvelle version pour un produit — diagrammes,
// informations produit »).
//
// Le dossier d'une ancienne version se charge tel quel (vérifié sur des
// données écrites par les versions c4bb410, 48b0e2b, a1c953e~1 et
// 1b616aa~1, voir testdata/legacy) : ce qui manquait, c'est de le faire
// entrer dans une installation qui a déjà ses propres données —
// products.json est un fichier unique, et les exigences de la Cible d'une
// mission sans produit n'étaient reprises par aucune migration.
//
// Principes :
//   - tout passe par les types et la normalisation existants
//     (json.Unmarshal toléré champ par champ, Normalize, Validate) ;
//   - rien n'est écrasé : un champ texte n'est repris que s'il est vide
//     dans le produit cible, un élément de liste n'est ajouté que s'il n'y
//     est pas déjà (même id ; même nom pour les KPI et les versions) ;
//   - réimporter le même dossier ne crée pas de doublon (missions déjà
//     présentes ignorées, éléments déjà présents ignorés).

type LegacyImportService struct {
	repo     *storage.Repository
	products *storage.ProductStore
	profiles *storage.ActorProfileStore
}

func NewLegacyImportService(repo *storage.Repository, products *storage.ProductStore, profiles *storage.ActorProfileStore) *LegacyImportService {
	return &LegacyImportService{repo: repo, products: products, profiles: profiles}
}

// LegacyImportRequest : le contenu brut des fichiers du dossier (lus par le
// navigateur), ce qu'on en reprend, et où.
type LegacyImportRequest struct {
	ProductsJSON    string   `json:"productsJson"`
	Projects        []string `json:"projects"`
	SourceProductID string   `json:"sourceProductId"`
	MissionIDs      []string `json:"missionIds"`
	TargetProductID string   `json:"targetProductId"`
	NewProductName  string   `json:"newProductName"`
}

type LegacyMission struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Reason string `json:"reason,omitempty"`
}

type LegacyImportResult struct {
	Product  domain.Product  `json:"product"`
	Imported []LegacyMission `json:"imported"`
	Skipped  []LegacyMission `json:"skipped"`
	// Éléments ajoutés au produit, par liste (« kpis », « specifications »,
	// « conops.scenarios »…), et champs texte repris (« visionStatement »,
	// « conops.problem »…).
	Added  map[string]int `json:"added"`
	Filled []string       `json:"filled"`
	// Références sans cible dans l'ancien dossier (test sans exigence…),
	// écartées pour que le produit reste valide.
	Dropped []string `json:"dropped"`
}

// legacyMissionExtras : ce qu'un ancien fichier mission porte et que
// domain.Project ne connaît plus — les exigences et tests de sa Cible,
// déplacés depuis vers le produit (voir storage.MigrateSpecsToProducts).
type legacyMissionExtras struct {
	Target *struct {
		Specifications []json.RawMessage `json:"specifications"`
		TestScenarios  []json.RawMessage `json:"testScenarios"`
	} `json:"target"`
}

type parsedMission struct {
	project *domain.Project
	specs   []any
	tests   []any
}

func (s *LegacyImportService) Import(req LegacyImportRequest) (*LegacyImportResult, error) {
	res := &LegacyImportResult{Imported: []LegacyMission{}, Skipped: []LegacyMission{}, Added: map[string]int{}, Filled: []string{}, Dropped: []string{}}

	missions := map[string]parsedMission{}
	for _, raw := range req.Projects {
		var p domain.Project
		if err := json.Unmarshal([]byte(raw), &p); err != nil || p.ID == "" {
			continue // fichier illisible : la mission n'apparaîtra pas comme importable
		}
		p.Normalize()
		var extras legacyMissionExtras
		_ = json.Unmarshal([]byte(raw), &extras)
		pm := parsedMission{project: &p}
		if extras.Target != nil {
			pm.specs = rawToAny(extras.Target.Specifications)
			pm.tests = rawToAny(extras.Target.TestScenarios)
		}
		missions[p.ID] = pm
	}

	// Produit cible : existant, ou créé pour l'occasion.
	var target domain.Product
	if req.TargetProductID != "" {
		p, ok, err := s.products.Get(req.TargetProductID)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, storage.ErrProductNotFound
		}
		target = p
	} else {
		name := strings.TrimSpace(req.NewProductName)
		if name == "" {
			return nil, fmt.Errorf("%w: choisir un produit existant ou nommer le nouveau produit", domain.ErrInvalidProduct)
		}
		now := time.Now().UTC()
		target = domain.Product{ID: newProductID(name), Name: name, CreatedAt: now, UpdatedAt: now}
	}
	target.Normalize()
	dst, err := toMap(target)
	if err != nil {
		return nil, err
	}
	// filled jamais nil : « null » en JSON, que le client lirait comme une liste.
	m := &merger{added: res.Added, remap: map[string]string{}, filled: []string{}}

	// Informations du produit de l'ancienne version.
	if req.SourceProductID != "" {
		var old map[string]json.RawMessage
		if err := json.Unmarshal([]byte(req.ProductsJSON), &old); err != nil {
			return nil, fmt.Errorf("%w: products.json illisible", domain.ErrInvalidProduct)
		}
		raw, ok := old[req.SourceProductID]
		if !ok {
			return nil, fmt.Errorf("%w: produit %q absent du dossier importé", domain.ErrInvalidProduct, req.SourceProductID)
		}
		var src domain.Product
		if err := json.Unmarshal(raw, &src); err != nil {
			return nil, fmt.Errorf("%w: produit %q illisible", domain.ErrInvalidProduct, req.SourceProductID)
		}
		src.Normalize()
		srcMap, err := toMap(src)
		if err != nil {
			return nil, err
		}
		for _, k := range []string{"id", "name", "createdAt", "updatedAt", "pendingImpactReviewMissionIds", "pendingScopeReviewMissionIds", "robotFrameworkDir"} {
			delete(srcMap, k)
		}
		assumptionsToHypotheses(srcMap, dst)
		m.mergeMap(dst, srcMap, "")
	}

	// Missions : rattachées au produit cible ; les exigences et tests de
	// leur Cible (anciennes versions) rejoignent le produit.
	var toSave []*domain.Project
	for _, id := range req.MissionIDs {
		pm, ok := missions[id]
		if !ok {
			res.Skipped = append(res.Skipped, LegacyMission{ID: id, Reason: "absente ou illisible dans le dossier importé"})
			continue
		}
		p := pm.project
		if _, err := s.repo.Load(p.ID); err == nil {
			res.Skipped = append(res.Skipped, LegacyMission{ID: p.ID, Name: p.Name, Reason: "déjà présente (import précédent ?)"})
			continue
		}
		if len(pm.specs) > 0 || len(pm.tests) > 0 {
			m.mergeMap(dst, map[string]any{"specifications": pm.specs, "testScenarios": pm.tests}, "")
		}
		toSave = append(toSave, p)
	}

	res.Filled = m.filled
	merged, err := fromMap(dst)
	if err != nil {
		return nil, err
	}
	merged.ID = target.ID
	merged.Name = target.Name
	merged.CreatedAt = target.CreatedAt
	merged.UpdatedAt = time.Now().UTC()
	remapProductRefs(&merged, m.remap)
	res.Dropped = pruneDangling(&merged)
	merged.Normalize()
	if err := merged.Validate(); err != nil {
		return nil, err
	}
	if err := s.products.Save(merged); err != nil {
		return nil, err
	}
	res.Product = merged

	knownProfiles, err := s.profiles.LoadAll()
	if err != nil {
		return nil, err
	}
	newProfiles := map[string]domain.ActorProfile{}
	for _, p := range toSave {
		productID := merged.ID
		p.ProductID = &productID
		remapMissionRefs(p, m.remap)
		if err := s.repo.Save(p); err != nil {
			res.Skipped = append(res.Skipped, LegacyMission{ID: p.ID, Name: p.Name, Reason: err.Error()})
			continue
		}
		res.Imported = append(res.Imported, LegacyMission{ID: p.ID, Name: p.Name})
		// Personas : partagés par nom ; ceux que l'installation ne connaît
		// pas encore rejoignent l'écran Personas, les autres gardent la
		// fiche déjà partagée.
		for _, a := range append(append([]domain.Actor{}, p.Actors...), targetActors(p)...) {
			key := storage.ProfileKey(a.Name)
			if _, known := knownProfiles[key]; known || key == "" {
				continue
			}
			if _, queued := newProfiles[key]; !queued {
				newProfiles[key] = profileOf(a)
			}
		}
	}
	if len(newProfiles) > 0 {
		if err := s.profiles.Upsert(newProfiles); err != nil {
			return nil, err
		}
	}
	return res, nil
}

func targetActors(p *domain.Project) []domain.Actor {
	if p.Target == nil {
		return nil
	}
	return p.Target.Actors
}

// --- Fusion sans écrasement -------------------------------------------

type merger struct {
	added map[string]int
	// Id d'un KPI ou d'une version de l'ancien produit → id de son
	// homonyme déjà présent (les références des missions suivent).
	remap  map[string]string
	filled []string
}

// Listes dont un élément déjà présent se reconnaît aussi à son nom.
var mergedByName = map[string]bool{"kpis": true, "versions": true}

func (m *merger) mergeMap(dst, src map[string]any, prefix string) {
	keys := make([]string, 0, len(src))
	for k := range src {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		path := k
		if prefix != "" {
			path = prefix + "." + k
		}
		sv := src[k]
		dv, exists := dst[k]
		switch s := sv.(type) {
		case map[string]any:
			d, ok := dv.(map[string]any)
			if !ok || !exists || d == nil {
				if !isZero(s) {
					dst[k] = s
				}
				continue
			}
			m.mergeMap(d, s, path)
		case []any:
			d, _ := dv.([]any)
			dst[k] = m.mergeList(d, s, path, k)
		case string:
			if strings.TrimSpace(s) == "" {
				continue
			}
			if d, ok := dv.(string); !exists || !ok || strings.TrimSpace(d) == "" {
				dst[k] = s
				m.filled = append(m.filled, path)
			}
		default:
			if !exists || isZero(dv) {
				dst[k] = sv
			}
		}
	}
}

var codePattern = regexp.MustCompile(`^([A-Za-z]+)-(\d+)$`)

func (m *merger) mergeList(dst, src []any, path, key string) []any {
	if dst == nil {
		dst = []any{}
	}
	ids := map[string]bool{}
	names := map[string]string{}
	codes := map[string]bool{}
	texts := map[string]bool{}
	for _, e := range dst {
		switch v := e.(type) {
		case map[string]any:
			if id, _ := v["id"].(string); id != "" {
				ids[id] = true
				if n, _ := v["name"].(string); n != "" {
					names[normKey(n)] = id
				}
			}
			if c, _ := v["code"].(string); c != "" {
				codes[c] = true
			}
		case string:
			texts[normKey(v)] = true
		}
	}
	for _, e := range src {
		switch v := e.(type) {
		case map[string]any:
			id, _ := v["id"].(string)
			if id != "" && ids[id] {
				continue // déjà là (réimport)
			}
			if mergedByName[key] {
				if n, _ := v["name"].(string); n != "" {
					if existing, ok := names[normKey(n)]; ok {
						if id != "" {
							m.remap[id] = existing
						}
						continue
					}
				}
			}
			// Code déjà pris (SCN-001, SSS-001, HYP-001…) : le suivant libre,
			// pour ne pas avoir deux SCN-001 dans le même produit.
			if c, _ := v["code"].(string); c != "" && codes[c] {
				v["code"] = nextCode(c, codes)
			}
			if c, _ := v["code"].(string); c != "" {
				codes[c] = true
			}
			if id != "" {
				ids[id] = true
			}
			dst = append(dst, v)
			m.added[path]++
		case string:
			if strings.TrimSpace(v) == "" || texts[normKey(v)] {
				continue
			}
			texts[normKey(v)] = true
			dst = append(dst, v)
			m.added[path]++
		default:
			if len(dst) == 0 {
				dst = append(dst, v)
			}
		}
	}
	return dst
}

func nextCode(code string, taken map[string]bool) string {
	parts := codePattern.FindStringSubmatch(code)
	if parts == nil {
		return code
	}
	width := len(parts[2])
	for n := 1; ; n++ {
		candidate := fmt.Sprintf("%s-%0*d", parts[1], width, n)
		if !taken[candidate] {
			return candidate
		}
	}
}

func normKey(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(s), " "))
}

func isZero(v any) bool {
	switch x := v.(type) {
	case nil:
		return true
	case string:
		return strings.TrimSpace(x) == ""
	case bool:
		return !x
	case float64:
		return x == 0
	case []any:
		return len(x) == 0
	case map[string]any:
		for _, e := range x {
			if !isZero(e) {
				return false
			}
		}
		return true
	}
	return false
}

// Anciennes hypothèses (une ligne de texte) → hypothèses qualifiées « à
// vérifier », comme migrateHypotheses côté client (api/client.ts), mais
// avec des id propres à l'import : les id déterministes du client
// (hyp_m1…) se confondraient avec celles déjà migrées dans le produit
// cible, et l'import les ignorerait comme « déjà présentes ».
func assumptionsToHypotheses(src, dst map[string]any) {
	conops, _ := src["conops"].(map[string]any)
	if conops == nil {
		return
	}
	legacy, _ := conops["assumptions"].([]any)
	delete(conops, "assumptions")
	if hyps, _ := conops["hypotheses"].([]any); len(hyps) > 0 || len(legacy) == 0 {
		return
	}
	stamp := strconv.FormatInt(time.Now().UnixNano(), 36)
	hyps := []any{}
	for i, a := range legacy {
		text, _ := a.(string)
		if strings.TrimSpace(text) == "" {
			continue
		}
		hyps = append(hyps, map[string]any{
			"id":     fmt.Sprintf("hyp_imp_%s_%d", stamp, i+1),
			"code":   fmt.Sprintf("HYP-%03d", len(hyps)+1),
			"text":   strings.TrimSpace(text),
			"status": "to_check",
		})
	}
	conops["hypotheses"] = hyps
}

// --- Références ---------------------------------------------------------

func remapProductRefs(p *domain.Product, remap map[string]string) {
	if len(remap) == 0 {
		return
	}
	for i := range p.Kpis {
		if to, ok := remap[p.Kpis[i].ParentID]; ok {
			p.Kpis[i].ParentID = to
		}
	}
	for i := range p.Conops.Snapshots {
		if to, ok := remap[p.Conops.Snapshots[i].VersionID]; ok {
			p.Conops.Snapshots[i].VersionID = to
		}
	}
}

func remapMissionRefs(p *domain.Project, remap map[string]string) {
	if len(remap) == 0 {
		return
	}
	variants := []*domain.ProjectVariant{{Phases: p.Phases, Activities: p.Activities}}
	if p.Target != nil {
		variants = append(variants, p.Target)
	}
	for _, v := range variants {
		for i := range v.Phases {
			v.Phases[i].KpiLinks = remapAll(v.Phases[i].KpiLinks, remap)
		}
		for i := range v.Activities {
			v.Activities[i].KpiLinks = remapAll(v.Activities[i].KpiLinks, remap)
			if to, ok := remap[v.Activities[i].ProductVersionID]; ok {
				v.Activities[i].ProductVersionID = to
			}
		}
	}
}

func remapAll(ids []string, remap map[string]string) []string {
	for i, id := range ids {
		if to, ok := remap[id]; ok {
			ids[i] = to
		}
	}
	return ids
}

// Références sans cible (test dont l'exigence manque, parent absent…) :
// écartées, pour que Product.Validate accepte le produit fusionné.
func pruneDangling(p *domain.Product) []string {
	dropped := []string{}
	specIDs := map[string]bool{}
	for _, s := range p.Specifications {
		specIDs[s.ID] = true
	}
	for i := range p.Specifications {
		if p.Specifications[i].ParentID != "" && !specIDs[p.Specifications[i].ParentID] {
			p.Specifications[i].ParentID = ""
		}
	}
	stories := p.UserStories[:0]
	storyIDs := map[string]bool{}
	for _, us := range p.UserStories {
		if !specIDs[us.SpecificationID] {
			dropped = append(dropped, "User Story "+us.ID+" (exigence absente)")
			continue
		}
		storyIDs[us.ID] = true
		stories = append(stories, us)
	}
	p.UserStories = stories
	tests := p.TestScenarios[:0]
	for _, ts := range p.TestScenarios {
		if !specIDs[ts.SpecificationID] {
			dropped = append(dropped, "test "+ts.Code+" (exigence absente)")
			continue
		}
		if ts.UserStoryID != "" && !storyIDs[ts.UserStoryID] {
			ts.UserStoryID = ""
		}
		tests = append(tests, ts)
	}
	p.TestScenarios = tests
	kpiIDs := map[string]bool{}
	for _, k := range p.Kpis {
		kpiIDs[k.ID] = true
	}
	for i := range p.Kpis {
		if p.Kpis[i].ParentID != "" && !kpiIDs[p.Kpis[i].ParentID] {
			p.Kpis[i].ParentID = ""
		}
	}
	return dropped
}

// --- JSON ---------------------------------------------------------------

func toMap(v any) (map[string]any, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	return out, json.Unmarshal(b, &out)
}

func fromMap(m map[string]any) (domain.Product, error) {
	var p domain.Product
	b, err := json.Marshal(m)
	if err != nil {
		return p, err
	}
	return p, json.Unmarshal(b, &p)
}

func rawToAny(raws []json.RawMessage) []any {
	out := make([]any, 0, len(raws))
	for _, r := range raws {
		var v any
		if json.Unmarshal(r, &v) == nil && v != nil {
			out = append(out, v)
		}
	}
	return out
}
