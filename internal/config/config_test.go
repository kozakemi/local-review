package config

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestLoadMissingReturnsDefaults(t *testing.T) {
	dir := t.TempDir()
	cfg, err := Load(dir)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Port != DefaultPort {
		t.Fatalf("Port = %d, want %d", cfg.Port, DefaultPort)
	}
	if cfg.RecentRepos == nil || len(cfg.RecentRepos) != 0 {
		t.Fatalf("RecentRepos = %#v, want empty non-nil slice", cfg.RecentRepos)
	}
	if cfg.Window.Width <= 0 || cfg.Window.Height <= 0 {
		t.Fatalf("Window = %+v, want positive defaults", cfg.Window)
	}
}

func TestSaveAndLoadRoundTrip(t *testing.T) {
	dir := t.TempDir()
	cfg := Default()
	cfg.Language = "en"
	cfg.Port = 8888
	cfg.Window = WindowState{Width: 1440, Height: 900, X: 100, Y: 50, Maximized: true}
	cfg.AddRecentRepo("/repos/alpha")
	cfg.AddRecentRepo("/repos/beta")

	if err := Save(dir, cfg); err != nil {
		t.Fatalf("Save: %v", err)
	}

	got, err := Load(dir)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got.Port != 8888 {
		t.Fatalf("Port = %d, want 8888", got.Port)
	}
	if got.Language != "en" {
		t.Fatalf("Language = %q, want %q", got.Language, "en")
	}
	if got.Window != cfg.Window {
		t.Fatalf("Window = %+v, want %+v", got.Window, cfg.Window)
	}
	wantLast := filepath.Clean("/repos/beta")
	if got.LastRepo != wantLast {
		t.Fatalf("LastRepo = %q, want %q", got.LastRepo, wantLast)
	}
	if len(got.RecentRepos) != 2 || got.RecentRepos[0] != wantLast {
		t.Fatalf("RecentRepos = %#v, want beta then alpha", got.RecentRepos)
	}
}

func TestAddRecentRepoDeduplicatesAndCaps(t *testing.T) {
	cfg := Default()
	for i := 1; i <= MaxRecentRepos+3; i++ {
		cfg.AddRecentRepo(fmt.Sprintf("/repos/r%02d", i))
	}
	if len(cfg.RecentRepos) != MaxRecentRepos {
		t.Fatalf("len(RecentRepos) = %d, want %d", len(cfg.RecentRepos), MaxRecentRepos)
	}
	wantFirst := filepath.Clean(fmt.Sprintf("/repos/r%02d", MaxRecentRepos+3))
	if cfg.RecentRepos[0] != wantFirst {
		t.Fatalf("RecentRepos[0] = %q, want %q", cfg.RecentRepos[0], wantFirst)
	}

	// Re-adding an existing entry moves it to front without changing length.
	target := filepath.Clean(fmt.Sprintf("/repos/r%02d", 6))
	cfg.AddRecentRepo(target)
	if len(cfg.RecentRepos) != MaxRecentRepos {
		t.Fatalf("len(RecentRepos) after re-add = %d, want %d", len(cfg.RecentRepos), MaxRecentRepos)
	}
	if cfg.RecentRepos[0] != target || cfg.LastRepo != target {
		t.Fatalf("expected %q at front and LastRepo, got %q / %q", target, cfg.RecentRepos[0], cfg.LastRepo)
	}
}

func TestRemoveRecentRepo(t *testing.T) {
	cfg := Default()
	cfg.AddRecentRepo("/repos/a")
	cfg.AddRecentRepo("/repos/b")
	cfg.RemoveRecentRepo("/repos/b")

	wantA := filepath.Clean("/repos/a")
	if cfg.LastRepo != wantA {
		t.Fatalf("LastRepo = %q, want %q", cfg.LastRepo, wantA)
	}
	if len(cfg.RecentRepos) != 1 || cfg.RecentRepos[0] != wantA {
		t.Fatalf("RecentRepos = %#v, want [%q]", cfg.RecentRepos, wantA)
	}

	cfg.RemoveRecentRepo("/repos/a")
	if cfg.LastRepo != "" || len(cfg.RecentRepos) != 0 {
		t.Fatalf("expected empty LastRepo and RecentRepos, got %q / %#v", cfg.LastRepo, cfg.RecentRepos)
	}
}

func TestLoadInvalidJSONReturnsError(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ConfigFileName), []byte("{not json"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	if _, err := Load(dir); err == nil {
		t.Fatal("expected error for invalid JSON, got nil")
	}
}

func TestSaveNilReturnsError(t *testing.T) {
	if err := Save(t.TempDir(), nil); err == nil {
		t.Fatal("expected error for nil config, got nil")
	}
}
