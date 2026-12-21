package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"pulse-missionmap/internal/domain"
	"pulse-missionmap/internal/robot"
	"pulse-missionmap/internal/storage"
)

// Export Robot Framework des tests d'un produit (internal/robot) :
//   - GET|POST /api/products/{id}/robot-export[?missionId=] : archive zip
//     (tout le produit, ou ce que trace la Cible d'une mission) ;
//   - POST /api/products/{id}/robot-sync : connecteur « dossier local »,
//     écrit dans le dossier du projet Robot Framework (dir, sinon
//     Product.RobotFrameworkDir) et renvoie le compte rendu.
// Corps POST facultatif {product?, dir?} : le produit TEL QU'AFFICHÉ —
// l'UI enregistre automatiquement après 900 ms d'inactivité, une
// modification toute récente ne serait sinon pas encore dans la version
// stockée. Il ne sert qu'à générer, jamais à enregistrer.
// Le générateur est côté serveur : une seule source pour l'archive et pour
// le connecteur (qui doit, lui, lire le dossier pour ne jamais écraser les
// mots-clés implémentés).

type robotRequest struct {
	Product *domain.Product `json:"product"`
	Dir     string          `json:"dir"`
	// Périmètre d'une mission tel qu'affiché par son onglet (ses liens
	// Cible peuvent eux aussi être plus récents que la version stockée) :
	// remplace ?missionId= quand il est fourni.
	SpecIDs     []string `json:"specIds"`
	MissionName string   `json:"missionName"`
}

func decodeRobotRequest(w http.ResponseWriter, r *http.Request) (robotRequest, bool) {
	var body robotRequest
	if r.Method != http.MethodPost {
		return body, true
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, err)
		return body, false
	}
	if body.Product != nil && body.Product.ID != r.PathValue("id") {
		writeError(w, http.StatusBadRequest, fmt.Errorf("le produit envoyé (%q) ne correspond pas à l'URL", body.Product.ID))
		return body, false
	}
	return body, true
}

// missionTraces : missions liées au produit et activités Cible qui tracent
// chaque spécification (documentation des suites).
func (h *Handler) missionTraces(productID string) (map[string][]robot.TraceRow, []*domain.Project, error) {
	summaries, err := h.projects.List()
	if err != nil {
		return nil, nil, err
	}
	traces := map[string][]robot.TraceRow{}
	var missions []*domain.Project
	for _, s := range summaries {
		if s.ProductID == nil || *s.ProductID != productID {
			continue
		}
		p, err := h.projects.Get(s.ID)
		if err != nil {
			if errors.Is(err, storage.ErrNotFound) {
				continue
			}
			return nil, nil, err
		}
		missions = append(missions, p)
		if p.Target == nil {
			continue
		}
		actors := map[string]string{}
		for _, a := range p.Target.Actors {
			actors[a.ID] = a.Name
		}
		for _, act := range p.Target.Activities {
			for _, specID := range act.TraceLinks {
				traces[specID] = append(traces[specID], robot.TraceRow{
					MissionName: p.Name, ActivityName: act.Name, ActorName: actors[act.ActorID], VersionID: act.ProductVersionID,
				})
			}
		}
	}
	return traces, missions, nil
}

// productForRobot : le produit stocké (404 s'il n'existe pas), remplacé
// par celui du corps de la requête s'il y en a un.
func (h *Handler) productForRobot(w http.ResponseWriter, id string, sent *domain.Product) (domain.Product, map[string][]robot.TraceRow, []*domain.Project, bool) {
	product, err := h.products.Get(id)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrProductNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return product, nil, nil, false
	}
	if sent != nil {
		product = *sent
		product.Normalize()
	}
	traces, missions, err := h.missionTraces(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return product, nil, nil, false
	}
	return product, traces, missions, true
}

func (h *Handler) robotExport(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeRobotRequest(w, r)
	if !ok {
		return
	}
	product, traces, missions, ok := h.productForRobot(w, r.PathValue("id"), body.Product)
	if !ok {
		return
	}
	opts := robot.Options{}
	filename := robot.Slug(product.Name)
	if body.SpecIDs != nil {
		opts.SpecIDs = map[string]bool{}
		for _, id := range body.SpecIDs {
			opts.SpecIDs[id] = true
		}
		opts.ScopeLabel = fmt.Sprintf("spécifications tracées par la Cible de la mission « %s »", body.MissionName)
		filename += "-" + robot.Slug(body.MissionName)
	} else if missionID := r.URL.Query().Get("missionId"); missionID != "" {
		var mission *domain.Project
		for _, m := range missions {
			if m.ID == missionID {
				mission = m
			}
		}
		if mission == nil {
			writeError(w, http.StatusNotFound, fmt.Errorf("mission %q non liée à ce produit", missionID))
			return
		}
		opts.SpecIDs = map[string]bool{}
		if mission.Target != nil {
			for _, act := range mission.Target.Activities {
				for _, specID := range act.TraceLinks {
					opts.SpecIDs[specID] = true
				}
			}
		}
		opts.ScopeLabel = fmt.Sprintf("spécifications tracées par la Cible de la mission « %s »", mission.Name)
		filename += "-" + robot.Slug(mission.Name)
	}

	var buf bytes.Buffer
	if err := robot.WriteZip(&buf, robot.Generate(product, opts, traces), time.Now()); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	// Slug ASCII : aucun encodage RFC 5987 nécessaire.
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-robot-framework.zip"`, filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (h *Handler) robotSync(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeRobotRequest(w, r)
	if !ok {
		return
	}
	product, traces, _, ok := h.productForRobot(w, r.PathValue("id"), body.Product)
	if !ok {
		return
	}
	dir := body.Dir
	if dir == "" {
		dir = product.RobotFrameworkDir
	}
	report, err := robot.Sync(product, traces, dir, robot.SyncOptions{Roots: robot.RootsFromEnv()})
	if err != nil {
		switch {
		case errors.Is(err, robot.ErrNoDir), errors.Is(err, robot.ErrInvalidDir):
			writeError(w, http.StatusBadRequest, err)
		case errors.Is(err, robot.ErrDirNotAllowed):
			writeError(w, http.StatusForbidden, err)
		case errors.Is(err, robot.ErrOtherProduct):
			writeError(w, http.StatusConflict, err)
		default:
			writeError(w, http.StatusInternalServerError, err)
		}
		return
	}
	writeJSON(w, http.StatusOK, report)
}
