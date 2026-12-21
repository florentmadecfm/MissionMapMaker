package service

import (
	"testing"

	"pulse-missionmap/internal/domain"
	"pulse-missionmap/internal/storage"
)

// Deux projets différents peuvent avoir un acteur du même nom (à la casse
// et aux espaces de bord près) : ListActors doit les regrouper sous un
// seul ActorSummary, avec une mission par projet où ce nom apparaît,
// triées par récence (le projet mis à jour le plus récemment en premier).
func TestListActors_GroupsByNameCaseInsensitiveAndSortsByRecency(t *testing.T) {
	dir := t.TempDir()
	repo := storage.NewRepository(dir)
	svc := NewProjectService(repo, storage.NewActorProfileStore(dir))

	restaurant, err := svc.Create("Restaurant")
	if err != nil {
		t.Fatalf("Create restaurant: %v", err)
	}
	restaurant.Actors = []domain.Actor{{ID: "act1", Name: "Serveur", Color: "#111", Description: "Accueille les clients"}}
	if _, err := svc.Update(restaurant.ID, restaurant); err != nil {
		t.Fatalf("Update restaurant: %v", err)
	}

	hotel, err := svc.Create("Hôtel de luxe")
	if err != nil {
		t.Fatalf("Create hotel: %v", err)
	}
	// Casse et espaces différents : doit tout de même se regrouper avec
	// "Serveur" du restaurant.
	hotel.Actors = []domain.Actor{{ID: "act2", Name: " serveur ", Color: "#222", Description: "Sert les clients en chambre"}}
	if _, err := svc.Update(hotel.ID, hotel); err != nil {
		t.Fatalf("Update hotel: %v", err)
	}

	summaries, err := svc.ListActors()
	if err != nil {
		t.Fatalf("ListActors: %v", err)
	}
	if len(summaries) != 1 {
		t.Fatalf("expected 1 grouped actor, got %d: %+v", len(summaries), summaries)
	}

	serveur := summaries[0]
	if len(serveur.Projects) != 2 {
		t.Fatalf("expected 2 missions for Serveur, got %d", len(serveur.Projects))
	}
	// hotel a été mis à jour après restaurant : doit être en premier (le plus récent).
	if serveur.Projects[0].ProjectID != hotel.ID {
		t.Errorf("expected hotel first (most recent), got %q then %q", serveur.Projects[0].ProjectID, serveur.Projects[1].ProjectID)
	}
	if serveur.Projects[1].ProjectID != restaurant.ID {
		t.Errorf("expected restaurant second, got %q", serveur.Projects[1].ProjectID)
	}
	if serveur.Projects[0].Description != "Sert les clients en chambre" {
		t.Errorf("expected hotel-specific description preserved, got %q", serveur.Projects[0].Description)
	}
}

// La fiche persona (About/Bio/Goals/PainPoints, ADR-055) d'un acteur doit
// être partagée entre missions par nom (ADR-056) : modifiée dans une
// mission, elle doit apparaître à l'identique dans une autre mission
// portant un acteur du même nom — y compris pour un acteur qui n'avait
// encore aucune fiche avant cette modification.
func TestGet_SharesActorProfileAcrossMissionsByName(t *testing.T) {
	dir := t.TempDir()
	repo := storage.NewRepository(dir)
	svc := NewProjectService(repo, storage.NewActorProfileStore(dir))

	restaurant, err := svc.Create("Restaurant")
	if err != nil {
		t.Fatalf("Create restaurant: %v", err)
	}
	restaurant.Actors = []domain.Actor{{
		ID: "act1", Name: "Serveur", Color: "#111",
		About:      "Gère le service en salle",
		Bio:        "10 ans d'expérience",
		Goals:      []domain.ActorGoal{{ID: "g1", Text: "Satisfaire les clients"}},
		PainPoints: []domain.ActorPainPoint{{ID: "p1", Text: "Trop de tables en simultané"}},
	}}
	if _, err := svc.Update(restaurant.ID, restaurant); err != nil {
		t.Fatalf("Update restaurant: %v", err)
	}

	hotel, err := svc.Create("Hôtel de luxe")
	if err != nil {
		t.Fatalf("Create hotel: %v", err)
	}
	// Un acteur du même nom (casse différente), sans aucune fiche saisie
	// dans CETTE mission — doit tout de même récupérer la fiche partagée.
	hotel.Actors = []domain.Actor{{ID: "act2", Name: " serveur ", Color: "#222"}}
	if _, err := svc.Update(hotel.ID, hotel); err != nil {
		t.Fatalf("Update hotel: %v", err)
	}

	got, err := svc.Get(hotel.ID)
	if err != nil {
		t.Fatalf("Get hotel: %v", err)
	}
	actor := got.Actors[0]
	if actor.About != "Gère le service en salle" {
		t.Errorf("expected shared About, got %q", actor.About)
	}
	if actor.Bio != "10 ans d'expérience" {
		t.Errorf("expected shared Bio, got %q", actor.Bio)
	}
	if len(actor.Goals) != 1 || actor.Goals[0].Text != "Satisfaire les clients" {
		t.Errorf("expected shared Goals, got %+v", actor.Goals)
	}
	if len(actor.PainPoints) != 1 || actor.PainPoints[0].Text != "Trop de tables en simultané" {
		t.Errorf("expected shared PainPoints, got %+v", actor.PainPoints)
	}
	// La couleur, elle, reste propre à chaque mission (pas de fusion).
	if actor.Color != "#222" {
		t.Errorf("expected mission-specific color preserved, got %q", actor.Color)
	}

	// Modifier la fiche depuis l'HÔTEL doit se répercuter sur le RESTAURANT
	// au prochain Get — le partage n'est pas à sens unique.
	got.Actors[0].About = "Gère aussi le service en chambre"
	if _, err := svc.Update(hotel.ID, got); err != nil {
		t.Fatalf("Update hotel (2): %v", err)
	}
	backToRestaurant, err := svc.Get(restaurant.ID)
	if err != nil {
		t.Fatalf("Get restaurant (2): %v", err)
	}
	if backToRestaurant.Actors[0].About != "Gère aussi le service en chambre" {
		t.Errorf("expected profile update from hotel to propagate back to restaurant, got %q", backToRestaurant.Actors[0].About)
	}
}

// Un acteur nouvellement créé dans une mission (jamais passé par Get,
// donc localement vierge) ne doit PAS écraser la fiche déjà partagée
// sous ce nom par une autre mission — il doit au contraire l'adopter
// (voir ProjectService.syncActorProfiles, ADR-056). Sans ce garde-fou,
// ajouter un acteur "Serveur" fraîchement créé dans une nouvelle mission
// effacerait la fiche déjà remplie pour "Serveur" ailleurs.
func TestGet_NewActorAdoptsExistingSharedProfileInstead(t *testing.T) {
	dir := t.TempDir()
	repo := storage.NewRepository(dir)
	svc := NewProjectService(repo, storage.NewActorProfileStore(dir))

	restaurant, err := svc.Create("Restaurant")
	if err != nil {
		t.Fatalf("Create restaurant: %v", err)
	}
	restaurant.Actors = []domain.Actor{{
		ID: "act1", Name: "Serveur", Color: "#111",
		About: "Gère le service en salle",
		Goals: []domain.ActorGoal{{ID: "g1", Text: "Satisfaire les clients"}},
	}}
	if _, err := svc.Update(restaurant.ID, restaurant); err != nil {
		t.Fatalf("Update restaurant: %v", err)
	}

	hotel, err := svc.Create("Hôtel de luxe")
	if err != nil {
		t.Fatalf("Create hotel: %v", err)
	}
	// Acteur fraîchement créé côté client (jamais fusionné via Get) : les
	// champs de fiche sont vides par construction, comme le ferait
	// ProjectEditor.addActor() côté frontend.
	hotel.Actors = []domain.Actor{{ID: "act2", Name: "Serveur", Color: "#222"}}
	saved, err := svc.Update(hotel.ID, hotel)
	if err != nil {
		t.Fatalf("Update hotel: %v", err)
	}

	if saved.Actors[0].About != "Gère le service en salle" {
		t.Errorf("expected the new actor to adopt the existing shared profile, got About=%q", saved.Actors[0].About)
	}
	if len(saved.Actors[0].Goals) != 1 || saved.Actors[0].Goals[0].Text != "Satisfaire les clients" {
		t.Errorf("expected the new actor to adopt the existing shared Goals, got %+v", saved.Actors[0].Goals)
	}

	// La fiche du restaurant ne doit pas non plus avoir été effacée.
	backToRestaurant, err := svc.Get(restaurant.ID)
	if err != nil {
		t.Fatalf("Get restaurant: %v", err)
	}
	if backToRestaurant.Actors[0].About != "Gère le service en salle" {
		t.Errorf("expected restaurant's shared profile untouched, got About=%q", backToRestaurant.Actors[0].About)
	}
}

// La fiche persona partagée (ADR-056) doit aussi être fusionnée côté
// Cible (Project.Target), pas seulement côté Actuel — sinon un persona du
// même nom des deux côtés (le cas courant : la cible copie l'Actuel au
// départ, activeVariant.ts) ressort à tort comme "modifié" dans la
// comparaison Actuel/Cible dès que ce nom a une fiche partagée non vide
// (missionDiff.ts, actorChangedFields), sans qu'aucun changement réel
// n'ait été fait sur ce persona.
func TestGet_SharesActorProfileWithTargetVariantToo(t *testing.T) {
	dir := t.TempDir()
	repo := storage.NewRepository(dir)
	svc := NewProjectService(repo, storage.NewActorProfileStore(dir))

	restaurant, err := svc.Create("Restaurant")
	if err != nil {
		t.Fatalf("Create restaurant: %v", err)
	}
	restaurant.Actors = []domain.Actor{{
		ID: "act1", Name: "Serveur", Color: "#111",
		About: "Gère le service en salle",
		Goals: []domain.ActorGoal{{ID: "g1", Text: "Satisfaire les clients"}},
	}}
	if _, err := svc.Update(restaurant.ID, restaurant); err != nil {
		t.Fatalf("Update restaurant: %v", err)
	}

	hotel, err := svc.Create("Hôtel de luxe")
	if err != nil {
		t.Fatalf("Create hotel: %v", err)
	}
	// Actuel et Cible ont chacun un "Serveur" fraîchement créé (jamais
	// fusionné via Get), fiche locale vide par construction des deux
	// côtés — comme le ferait createTargetFromCurrent en copiant l'Actuel
	// tel quel à la création de la cible (activeVariant.ts).
	hotel.Actors = []domain.Actor{{ID: "act2", Name: "Serveur", Color: "#222"}}
	hotel.Target = &domain.ProjectVariant{
		Label:  "Cible",
		Actors: []domain.Actor{{ID: "act2", Name: "Serveur", Color: "#222"}},
	}
	saved, err := svc.Update(hotel.ID, hotel)
	if err != nil {
		t.Fatalf("Update hotel: %v", err)
	}

	if saved.Actors[0].About != "Gère le service en salle" {
		t.Errorf("expected the current-side actor to adopt the shared profile, got About=%q", saved.Actors[0].About)
	}
	if saved.Target == nil || len(saved.Target.Actors) != 1 {
		t.Fatalf("expected target to be preserved with 1 actor, got %+v", saved.Target)
	}
	if saved.Target.Actors[0].About != "Gère le service en salle" {
		t.Errorf("expected the target-side actor to ALSO adopt the shared profile, got About=%q", saved.Target.Actors[0].About)
	}
	if len(saved.Target.Actors[0].Goals) != 1 || saved.Target.Actors[0].Goals[0].Text != "Satisfaire les clients" {
		t.Errorf("expected the target-side actor to adopt the shared Goals too, got %+v", saved.Target.Actors[0].Goals)
	}

	// Un Get ultérieur doit rester cohérent des deux côtés (pas seulement
	// juste après ce Update).
	got, err := svc.Get(hotel.ID)
	if err != nil {
		t.Fatalf("Get hotel: %v", err)
	}
	if got.Target.Actors[0].About != "Gère le service en salle" {
		t.Errorf("expected shared profile to still apply to target after a fresh Get, got About=%q", got.Target.Actors[0].About)
	}
}

// Un acteur sans nom (ligne vide/espaces) après nettoyage ne doit pas
// produire un ActorSummary fantôme.
func TestListActors_IgnoresBlankActorNames(t *testing.T) {
	dir := t.TempDir()
	repo := storage.NewRepository(dir)
	svc := NewProjectService(repo, storage.NewActorProfileStore(dir))

	p, err := svc.Create("Projet test")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	p.Actors = []domain.Actor{{ID: "act1", Name: "   ", Color: "#111"}}
	if _, err := svc.Update(p.ID, p); err != nil {
		t.Fatalf("Update: %v", err)
	}

	summaries, err := svc.ListActors()
	if err != nil {
		t.Fatalf("ListActors: %v", err)
	}
	if len(summaries) != 0 {
		t.Fatalf("expected no actor summaries for a blank name, got %+v", summaries)
	}
}

// Retour utilisateur : une fiche persona remplie puis sauvegardée « ne
// fonctionnait pas » dès que le persona existait aussi dans la Cible — la
// copie Cible, inchangée, était republiée en dernier et écrasait la
// modification faite côté Actuel (écran Personas ou mission).
func TestUpdate_ProfileEditedOnOneVariantIsNotOverwrittenByTheOtherCopy(t *testing.T) {
	dir := t.TempDir()
	svc := NewProjectService(storage.NewRepository(dir), storage.NewActorProfileStore(dir))
	m, err := svc.Create("Restaurant")
	if err != nil {
		t.Fatal(err)
	}
	m.Actors = []domain.Actor{{ID: "a1", Name: "Sommelier"}}
	m.Target = &domain.ProjectVariant{Label: "Cible", Actors: []domain.Actor{{ID: "a1", Name: "Sommelier"}}}
	if _, err := svc.Update(m.ID, m); err != nil {
		t.Fatal(err)
	}

	for _, side := range []string{"actuel", "cible"} {
		got, err := svc.Get(m.ID)
		if err != nil {
			t.Fatal(err)
		}
		about := "Conseille les vins (" + side + ")"
		if side == "actuel" {
			got.Actors[0].About = about
			got.Actors[0].Goals = []domain.ActorGoal{{ID: "g1", Text: "Accords mets-vins"}}
		} else {
			got.Target.Actors[0].About = about
		}
		saved, err := svc.Update(m.ID, got)
		if err != nil {
			t.Fatal(err)
		}
		if saved.Actors[0].About != about || saved.Target.Actors[0].About != about {
			t.Fatalf("%s : fiche perdue, actuel=%q cible=%q", side, saved.Actors[0].About, saved.Target.Actors[0].About)
		}
		reread, _ := svc.Get(m.ID)
		if reread.Actors[0].About != about || reread.Target.Actors[0].About != about || len(reread.Target.Actors[0].Goals) != 1 {
			t.Fatalf("%s : fiche non relue, %+v / %+v", side, reread.Actors[0], reread.Target.Actors[0])
		}
	}
}

// Une copie restée telle qu'elle a été reçue ne doit pas écraser la fiche
// modifiée entre-temps depuis une autre mission ; un persona renommé vers
// un nom encore inconnu garde sa fiche.
func TestUpdate_UnchangedCopyDoesNotClobberAndRenameKeepsProfile(t *testing.T) {
	dir := t.TempDir()
	svc := NewProjectService(storage.NewRepository(dir), storage.NewActorProfileStore(dir))
	a, _ := svc.Create("A")
	a.Actors = []domain.Actor{{ID: "x", Name: "Serveur", About: "v1"}}
	if _, err := svc.Update(a.ID, a); err != nil {
		t.Fatal(err)
	}
	b, _ := svc.Create("B")
	b.Actors = []domain.Actor{{ID: "y", Name: "Serveur"}}
	if _, err := svc.Update(b.ID, b); err != nil {
		t.Fatal(err)
	}
	staleA, _ := svc.Get(a.ID) // fiche « v1 »
	freshB, _ := svc.Get(b.ID)
	freshB.Actors[0].About = "v2"
	if _, err := svc.Update(b.ID, freshB); err != nil {
		t.Fatal(err)
	}
	// A enregistre autre chose sans toucher à la fiche : « v2 » doit rester.
	staleA.Name = "A bis"
	saved, err := svc.Update(a.ID, staleA)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Actors[0].About != "v2" {
		t.Fatalf("copie inchangée republiée : About=%q", saved.Actors[0].About)
	}
	// Renommage vers un nom inconnu : la fiche suit.
	saved.Actors[0].Name = "Chef de rang"
	renamed, err := svc.Update(a.ID, saved)
	if err != nil {
		t.Fatal(err)
	}
	if renamed.Actors[0].About != "v2" {
		t.Fatalf("renommage : fiche perdue, About=%q", renamed.Actors[0].About)
	}
}

func TestListActors_IncludesPersonasCreatedInTargetOnly(t *testing.T) {
	dir := t.TempDir()
	svc := NewProjectService(storage.NewRepository(dir), storage.NewActorProfileStore(dir))
	m, _ := svc.Create("Restaurant")
	m.Actors = []domain.Actor{{ID: "a1", Name: "Client"}}
	m.Target = &domain.ProjectVariant{Label: "Cible", Actors: []domain.Actor{{ID: "a1", Name: "Client"}, {ID: "a2", Name: "Barman"}}}
	if _, err := svc.Update(m.ID, m); err != nil {
		t.Fatal(err)
	}
	list, err := svc.ListActors()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].Name != "Barman" || list[0].Projects[0].Variant != "target" || list[0].Projects[0].ActorID != "a2" {
		t.Fatalf("Barman (Cible seule) absent ou mal référencé : %+v", list)
	}
	if list[1].Name != "Client" || len(list[1].Projects) != 1 || list[1].Projects[0].Variant != "" {
		t.Fatalf("Client listé deux fois ou mal référencé : %+v", list)
	}
}
