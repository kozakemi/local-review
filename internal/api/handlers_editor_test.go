package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"local-review/internal/store"
)

func newEditorTestServer(t *testing.T) (*Server, *http.ServeMux) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	s := New(t.TempDir(), st)
	mux := http.NewServeMux()
	s.Routes(mux)
	return s, mux
}

func TestBuildEditorURI(t *testing.T) {
	spec := supportedEditors["vscode"]
	if got := buildEditorURI(spec, "C:\\work\\repo\\main.go", 42); got != "vscode://file/C:/work/repo/main.go:42:1" && got != "vscode://file/C:\\work\\repo\\main.go:42:1" {
		t.Fatalf("unexpected uri: %q", got)
	}
	if got := buildEditorURI(supportedEditors["antigravity"], "/tmp/repo/a.ts", 7); got != "antigravity-ide://file/tmp/repo/a.ts:7:1" {
		t.Fatalf("unexpected antigravity uri: %q", got)
	}
	if got := buildEditorURI(supportedEditors["trae"], "/tmp/repo/b.go", 1); got != "trae://file/tmp/repo/b.go:1:1" {
		t.Fatalf("unexpected trae uri: %q", got)
	}
}

func TestHandleOpenInEditorValidation(t *testing.T) {
	_, mux := newEditorTestServer(t)

	cases := []struct {
		name string
		body string
	}{
		{"unsupported editor", `{"repo":"fixture","path":"a.go","line":1,"editor":"notepad"}`},
		{"traversal path", `{"repo":"fixture","path":"../secret","line":1,"editor":"vscode"}`},
		{"missing repo", `{"repo":"no-such-repo","path":"a.go","line":1,"editor":"cursor"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/open-in-editor", bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("want 400, got %d: %s", rec.Code, rec.Body.String())
			}
		})
	}
}

func TestHandleEditorPathsSettings(t *testing.T) {
	_, mux := newEditorTestServer(t)

	// Invalid editor id → 400.
	bad := httptest.NewRequest(http.MethodPost, "/api/settings/editors", bytes.NewBufferString(`{"paths":{"notepad":"C:\\notepad.exe"}}`))
	bad.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, bad)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d: %s", rec.Code, rec.Body.String())
	}

	// Valid custom path persists and reloads cleanly.
	save := httptest.NewRequest(http.MethodPost, "/api/settings/editors", bytes.NewBufferString(`{"paths":{"trae":"C:\\Program Files\\Trae\\Trae.exe","vscode":"  "}}`))
	save.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, save)
	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d: %s", rec.Code, rec.Body.String())
	}

	get := httptest.NewRequest(http.MethodGet, "/api/settings/editors", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, get)
	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d", rec.Code)
	}
	var got editorPathsPayload
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if got.Paths["trae"] != `C:\Program Files\Trae\Trae.exe` {
		t.Fatalf("unexpected trae path: %+v", got.Paths)
	}
	if _, hasVSCode := got.Paths["vscode"]; hasVSCode {
		t.Fatalf("expected blank vscode path to be dropped: %+v", got.Paths)
	}
	if len(got.Enabled) != 4 {
		t.Fatalf("expected 4 default enabled editors, got %+v", got.Enabled)
	}

	// Updating enabled list persists cleanly.
	setEnabled := httptest.NewRequest(http.MethodPost, "/api/settings/editors", bytes.NewBufferString(`{"paths":{"trae":"C:\\Program Files\\Trae\\Trae.exe"},"enabled":["trae","antigravity"]}`))
	setEnabled.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, setEnabled)
	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var updated editorPathsPayload
	if err := json.Unmarshal(rec.Body.Bytes(), &updated); err != nil {
		t.Fatalf("unmarshal updated: %v", err)
	}
	if len(updated.Enabled) != 2 || updated.Enabled[0] != "trae" || updated.Enabled[1] != "antigravity" {
		t.Fatalf("unexpected enabled list: %+v", updated.Enabled)
	}
}
