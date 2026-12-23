package server

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestStartServeAndShutdown(t *testing.T) {
	root := t.TempDir()
	dataDir := t.TempDir()

	static := fstest.MapFS{
		"web/dist/index.html": {Data: []byte("<html><body>hello local-review</body></html>")},
		"web/dist/app.js":     {Data: []byte("console.log('ok');")},
	}

	inst, err := Start(Options{
		Root:          root,
		Port:          0,
		RetentionDays: 0,
		DataDir:       dataDir,
		StaticFS:      static,
		StaticPrefix:  "web/dist",
		Version:       "test",
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := inst.Shutdown(ctx); err != nil {
			t.Errorf("Shutdown: %v", err)
		}
	}()

	if inst.Port() <= 0 {
		t.Fatalf("Port() = %d, want > 0", inst.Port())
	}
	if !strings.HasPrefix(inst.URL(), "http://127.0.0.1:") {
		t.Fatalf("URL() = %q, want http://127.0.0.1:<port>", inst.URL())
	}
	if inst.Handler() == nil {
		t.Fatal("Handler() is nil")
	}

	// API endpoint responds with JSON.
	resp, err := http.Get(inst.URL() + "/api/repos")
	if err != nil {
		t.Fatalf("GET /api/repos: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/repos status = %d, want 200", resp.StatusCode)
	}

	// Unknown /api/* path must 404 as JSON, not fall back to index.html.
	resp, err = http.Get(inst.URL() + "/api/does-not-exist")
	if err != nil {
		t.Fatalf("GET /api/does-not-exist: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("GET /api/does-not-exist status = %d, want 404", resp.StatusCode)
	}
	if !strings.Contains(resp.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("Content-Type = %q, want application/json", resp.Header.Get("Content-Type"))
	}
	if !strings.Contains(string(body), "not found") {
		t.Fatalf("body = %q, want JSON not found", string(body))
	}

	// SPA fallback serves index.html for unknown non-API routes.
	resp, err = http.Get(inst.URL() + "/some/client/route")
	if err != nil {
		t.Fatalf("GET /some/client/route: %v", err)
	}
	body, _ = io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("SPA fallback status = %d, want 200", resp.StatusCode)
	}
	if !strings.Contains(string(body), "hello local-review") {
		t.Fatalf("SPA fallback body = %q, want index.html", string(body))
	}

	// Static file is served directly.
	resp, err = http.Get(inst.URL() + "/app.js")
	if err != nil {
		t.Fatalf("GET /app.js: %v", err)
	}
	body, _ = io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), "console.log") {
		t.Fatalf("GET /app.js = %d %q", resp.StatusCode, string(body))
	}
}

func TestAllowRandomPortFallback(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("net.Listen: %v", err)
	}
	defer ln.Close()
	busyPort := ln.Addr().(*net.TCPAddr).Port

	// Without AllowRandomPort, binding the busy port must fail.
	if _, err := Start(Options{
		Root:    t.TempDir(),
		Port:    busyPort,
		DataDir: t.TempDir(),
	}); err == nil {
		t.Fatal("expected error binding busy port without AllowRandomPort")
	}

	// With AllowRandomPort, it must fall back to another port.
	inst, err := Start(Options{
		Root:            t.TempDir(),
		Port:            busyPort,
		AllowRandomPort: true,
		DataDir:         t.TempDir(),
	})
	if err != nil {
		t.Fatalf("Start with AllowRandomPort: %v", err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = inst.Shutdown(ctx)
	}()

	if inst.Port() == busyPort || inst.Port() <= 0 {
		t.Fatalf("Port() = %d, want valid port != %d", inst.Port(), busyPort)
	}
}

func TestStartRejectsMissingRoot(t *testing.T) {
	if _, err := Start(Options{
		Root:    t.TempDir() + "/definitely-does-not-exist",
		Port:    0,
		DataDir: t.TempDir(),
	}); err == nil {
		t.Fatal("expected error for non-existent root directory")
	}
}
