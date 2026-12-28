package domain

import (
	"errors"
	"strings"
	"testing"
)

// Passe « code mort et couverture » : l'intégrité référentielle d'une
// mission (Actuel et Cible) n'avait aucun test unitaire.
func validProject() Project {
	return Project{
		Name:         "Traiter un appel",
		Actors:       []Actor{{ID: "a", Name: "Opérateur"}},
		Phases:       []Phase{{ID: "p", Name: "Décroché"}},
		Activities:   []Activity{{ID: "x", ActorID: "a", PhaseID: "p"}, {ID: "y", ActorID: "a", PhaseID: "p"}},
		Interactions: []Interaction{{ID: "i", FromActivityID: "x", ToActivityID: "y"}},
	}
}

func TestValidate_AcceptsConsistentProjectAndTarget(t *testing.T) {
	p := validProject()
	v := validProject()
	p.Target = &ProjectVariant{Label: "Cible", Actors: v.Actors, Phases: v.Phases, Activities: v.Activities, Interactions: v.Interactions}
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestValidate_RejectsBrokenReferences(t *testing.T) {
	cases := map[string]func(p *Project){
		"nom":                   func(p *Project) { p.Name = "" },
		"unknown actor":         func(p *Project) { p.Activities[0].ActorID = "fantôme" },
		"unknown phase":         func(p *Project) { p.Activities[0].PhaseID = "fantôme" },
		"interaction (départ)":  func(p *Project) { p.Interactions[0].FromActivityID = "fantôme" },
		"interaction (arrivée)": func(p *Project) { p.Interactions[0].ToActivityID = "fantôme" },
	}
	for name, breakIt := range cases {
		p := validProject()
		breakIt(&p)
		if err := p.Validate(); !errors.Is(err, ErrInvalidProject) {
			t.Errorf("%s : erreur %v, attendu ErrInvalidProject", name, err)
		}
	}
}

func TestValidate_TargetCheckedOnItsOwn(t *testing.T) {
	p := validProject()
	p.Target = &ProjectVariant{Label: "Cible", Activities: []Activity{{ID: "z", ActorID: "a", PhaseID: "p"}}}
	err := p.Validate()
	if !errors.Is(err, ErrInvalidProject) || !strings.HasPrefix(err.Error(), "target:") {
		t.Fatalf("Cible incohérente : %v, attendu une erreur « target: … »", err)
	}
}
