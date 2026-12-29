package config

import (
	"os"
	"path/filepath"
	"testing"
)

// Passe « code mort et couverture » : la configuration locale (clé API,
// prompts personnalisés) n'avait aucun test.
func isolate(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("HOME", dir)
	return dir
}

func TestLoad_NoFileIsEmptyConfig(t *testing.T) {
	isolate(t)
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Provider != "" || c.Active() != (ProviderSettings{}) {
		t.Fatalf("configuration par défaut = %+v", c)
	}
}

func TestSaveLoad_RoundTripWithPrivatePermissions(t *testing.T) {
	dir := isolate(t)
	in := &Config{
		Provider:  "mistral",
		Mistral:   ProviderSettings{APIKey: "cle", Model: "mistral-large"},
		Anthropic: ProviderSettings{APIKey: "autre"},
		Prompts:   PromptSettings{ConopsBrief: "MA MÉTHODE"},
	}
	if err := Save(in); err != nil {
		t.Fatal(err)
	}
	out, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if out.Active().APIKey != "cle" || out.Active().Model != "mistral-large" || out.Prompts.ConopsBrief != "MA MÉTHODE" {
		t.Fatalf("relu = %+v", out)
	}
	info, err := os.Stat(filepath.Join(dir, "pulse-missionmap", "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("permissions = %v, attendu 0600 (la clé API y est en clair)", info.Mode().Perm())
	}
	out.Provider = "anthropic"
	if out.Active().APIKey != "autre" {
		t.Fatalf("fournisseur actif anthropic : %+v", out.Active())
	}
}

func TestLoad_CorruptFileIsAnError(t *testing.T) {
	dir := isolate(t)
	if err := os.MkdirAll(filepath.Join(dir, "pulse-missionmap"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "pulse-missionmap", "config.json"), []byte("{pas du json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(); err == nil {
		t.Fatal("un fichier illisible doit être signalé, pas ignoré")
	}
}
