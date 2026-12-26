package api

import (
	"net/http"
	"sync"
	"time"
)

// Lot E1 de l'audit (travail à plusieurs, sans comptes) : protection
// contre l'écrasement silencieux. Avant, la dernière sauvegarde gagnait :
// deux personnes (ou deux onglets) sur la même mission ou le même produit
// s'effaçaient l'une l'autre sans le savoir.
//
// Chaque onglet du navigateur s'identifie (X-Client-Id) et dit sur quelle
// version il a travaillé (X-Base-Updated-At, la date de modification qu'il
// connaissait). L'écriture est refusée (409, avec la version enregistrée)
// seulement si cette version a été remplacée depuis par UN AUTRE client :
// un onglet qui enchaîne ses propres sauvegardes n'est jamais bloqué, même
// avec une date en retard. X-Force-Overwrite : « garder ma version ».
//
// Sans en-têtes (scripts, tests d'API, anciens clients) : aucune
// vérification, et le dernier auteur devient inconnu — l'écriture suivante
// d'un onglet n'est alors pas refusée (on ne sait pas qui a écrit).
// Mémoire seule : un redémarrage du serveur oublie les auteurs, même
// effet. Un seul verrou pour toutes les écritures : vérification et
// enregistrement ne s'entrelacent pas (application locale, écritures
// brèves).
const (
	headerClientID = "X-Client-Id"
	headerBase     = "X-Base-Updated-At"
	headerForce    = "X-Force-Overwrite"
)

type writeGuard struct {
	mu      sync.Mutex
	writers map[string]string
}

func newWriteGuard() *writeGuard {
	return &writeGuard{writers: map[string]string{}}
}

// conflict : l'écriture partirait d'une version que quelqu'un d'autre a
// remplacée depuis. À appeler verrou tenu.
func (g *writeGuard) conflict(key string, r *http.Request, stored time.Time) bool {
	if r.Header.Get(headerForce) != "" {
		return false
	}
	client := r.Header.Get(headerClientID)
	base := r.Header.Get(headerBase)
	if client == "" || base == "" {
		return false
	}
	t, err := time.Parse(time.RFC3339Nano, base)
	if err != nil || t.Equal(stored) {
		return false
	}
	last, known := g.writers[key]
	return known && last != client
}

// wrote : retient l'auteur de l'écriture qui vient de réussir. À appeler
// verrou tenu.
func (g *writeGuard) wrote(key string, r *http.Request) {
	if client := r.Header.Get(headerClientID); client != "" {
		g.writers[key] = client
		return
	}
	delete(g.writers, key)
}
