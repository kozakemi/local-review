package desktop

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"local-review/internal/config"
)

func TestIsValidRepoOrDir(t *testing.T) {
	dir := t.TempDir()
	if !IsValidRepoOrDir(dir) {
		t.Fatalf("expected temp dir %s to be valid", dir)
	}
	if IsValidRepoOrDir("") {
		t.Fatal("expected empty path to be invalid")
	}
	if IsValidRepoOrDir(filepath.Join(dir, "does-not-exist")) {
		t.Fatal("expected missing path to be invalid")
	}
	file := filepath.Join(dir, "file.txt")
	if err := os.WriteFile(file, []byte("hi"), 0o600); err != nil {
		t.Fatal(err)
	}
	if IsValidRepoOrDir(file) {
		t.Fatal("expected regular file to be invalid directory")
	}
}

func TestInitialWindowBounds(t *testing.T) {
	w, h := InitialWindowBounds(nil)
	if w != DefaultWindowWidth || h != DefaultWindowHeight {
		t.Fatalf("nil config bounds = (%d,%d), want (%d,%d)", w, h, DefaultWindowWidth, DefaultWindowHeight)
	}

	cfg := config.Default()
	cfg.Window.Width = 300
	cfg.Window.Height = 1200
	w, h = InitialWindowBounds(cfg)
	if w != DefaultWindowWidth || h != 1200 {
		t.Fatalf("clamped bounds = (%d,%d), want (%d,1200)", w, h, DefaultWindowWidth)
	}
}

func TestApplyWindowState(t *testing.T) {
	cfg := config.Default()
	ApplyWindowState(cfg, 1440, 900, 100, 80, false)
	if cfg.Window.Width != 1440 || cfg.Window.Height != 900 || cfg.Window.X != 100 || cfg.Window.Y != 80 || cfg.Window.Maximized {
		t.Fatalf("unexpected window state: %+v", cfg.Window)
	}

	// Maximizing should preserve the previous unmaximized geometry.
	ApplyWindowState(cfg, 1920, 1080, 0, 0, true)
	if !cfg.Window.Maximized {
		t.Fatal("expected Maximized=true")
	}
	if cfg.Window.Width != 1440 || cfg.Window.Height != 900 || cfg.Window.X != 100 || cfg.Window.Y != 80 {
		t.Fatalf("expected unmaximized bounds preserved, got %+v", cfg.Window)
	}
}

func TestSelectStartupRoot(t *testing.T) {
	validDir := t.TempDir()
	otherDir := t.TempDir()

	cfg := config.Default()
	cfg.LastRepo = validDir
	got, picked, err := SelectStartupRoot(cfg, func() (string, error) {
		return otherDir, nil
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if picked || got != validDir {
		t.Fatalf("got (%q, %v), want (%q, false)", got, picked, validDir)
	}

	cfg.LastRepo = filepath.Join(validDir, "missing")
	got, picked, err = SelectStartupRoot(cfg, func() (string, error) {
		return otherDir, nil
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !picked || got != otherDir {
		t.Fatalf("got (%q, %v), want (%q, true)", got, picked, otherDir)
	}

	_, _, err = SelectStartupRoot(cfg, func() (string, error) {
		return "", errors.New("dialog failed")
	})
	if err == nil {
		t.Fatal("expected error from prompt")
	}
}

func TestProxyHandlerWaitingFallback(t *testing.T) {
	app := NewApp(config.Default(), t.TempDir(), nil, "test")
	h := newProxyHandler(app)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusServiceUnavailable)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Fatalf("Content-Type = %q, want text/html", ct)
	}
	if !strings.Contains(rec.Body.String(), "Starting Local Review") {
		t.Fatalf("expected waiting HTML body, got %q", rec.Body.String())
	}

	apiReq := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	apiRec := httptest.NewRecorder()
	h.ServeHTTP(apiRec, apiReq)
	if apiRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("api status = %d, want %d", apiRec.Code, http.StatusServiceUnavailable)
	}
	if ct := apiRec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Fatalf("api Content-Type = %q, want application/json", ct)
	}
}
