package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	editorPathsSettingKey   = "editor_paths"
	editorEnabledSettingKey = "editor_enabled"
)

var defaultEnabledEditors = []string{"vscode", "cursor", "trae", "antigravity"}

type editorSpec struct {
	ID      string
	Label   string
	Scheme  string
	CLIs    []string
	UseGoto bool
}

var supportedEditors = map[string]editorSpec{
	"vscode": {
		ID:      "vscode",
		Label:   "VS Code",
		Scheme:  "vscode",
		CLIs:    []string{"code"},
		UseGoto: true,
	},
	"cursor": {
		ID:      "cursor",
		Label:   "Cursor",
		Scheme:  "cursor",
		CLIs:    []string{"cursor"},
		UseGoto: true,
	},
	"trae": {
		ID:      "trae",
		Label:   "Trae",
		Scheme:  "trae",
		CLIs:    []string{"trae"},
		UseGoto: true,
	},
	"antigravity": {
		ID:      "antigravity",
		Label:   "Antigravity IDE",
		Scheme:  "antigravity-ide",
		CLIs:    []string{"antigravity-ide", "antigravity"},
		UseGoto: true,
	},
	"windsurf": {
		ID:      "windsurf",
		Label:   "Windsurf",
		Scheme:  "windsurf",
		CLIs:    []string{"windsurf"},
		UseGoto: true,
	},
	"zed": {
		ID:      "zed",
		Label:   "Zed",
		Scheme:  "zed",
		CLIs:    []string{"zed"},
		UseGoto: false,
	},
}

type openInEditorReq struct {
	Repo   string `json:"repo"`
	Path   string `json:"path"`
	Line   int    `json:"line"`
	Editor string `json:"editor"`
}

type editorPathsPayload struct {
	Paths   map[string]string `json:"paths"`
	Enabled []string          `json:"enabled"`
}

func (s *Server) loadEnabledEditors() []string {
	if s.Store == nil {
		return append([]string(nil), defaultEnabledEditors...)
	}
	raw, err := s.Store.GetSetting(editorEnabledSettingKey)
	if err != nil || strings.TrimSpace(raw) == "" {
		return append([]string(nil), defaultEnabledEditors...)
	}
	var saved []string
	if err := json.Unmarshal([]byte(raw), &saved); err != nil {
		return append([]string(nil), defaultEnabledEditors...)
	}
	out := make([]string, 0, len(saved))
	seen := map[string]bool{}
	for _, id := range saved {
		key := strings.ToLower(strings.TrimSpace(id))
		if _, ok := supportedEditors[key]; !ok || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, key)
	}
	return out
}

func (s *Server) loadEditorPaths() map[string]string {
	out := map[string]string{}
	if s.Store == nil {
		return out
	}
	raw, err := s.Store.GetSetting(editorPathsSettingKey)
	if err != nil || strings.TrimSpace(raw) == "" {
		return out
	}
	var saved map[string]string
	if err := json.Unmarshal([]byte(raw), &saved); err != nil {
		return out
	}
	for id, p := range saved {
		if _, ok := supportedEditors[id]; !ok {
			continue
		}
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out[id] = trimmed
		}
	}
	return out
}

func (s *Server) handleGetEditorPaths(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, editorPathsPayload{
		Paths:   s.loadEditorPaths(),
		Enabled: s.loadEnabledEditors(),
	})
}

func (s *Server) handleSetEditorPaths(w http.ResponseWriter, r *http.Request) error {
	req, err := decodeBody[editorPathsPayload](w, r)
	if err != nil {
		return err
	}
	clean := map[string]string{}
	for id, p := range req.Paths {
		key := strings.ToLower(strings.TrimSpace(id))
		if _, ok := supportedEditors[key]; !ok {
			return badRequestf("unsupported editor %q", id)
		}
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			clean[key] = trimmed
		}
	}
	raw, err := json.Marshal(clean)
	if err != nil {
		return err
	}
	if err := s.Store.SetSetting(editorPathsSettingKey, string(raw)); err != nil {
		return err
	}
	enabled := s.loadEnabledEditors()
	if req.Enabled != nil {
		cleanEnabled := make([]string, 0, len(req.Enabled))
		seen := map[string]bool{}
		for _, id := range req.Enabled {
			key := strings.ToLower(strings.TrimSpace(id))
			if _, ok := supportedEditors[key]; !ok {
				return badRequestf("unsupported editor %q", id)
			}
			if !seen[key] {
				seen[key] = true
				cleanEnabled = append(cleanEnabled, key)
			}
		}
		rawEnabled, err := json.Marshal(cleanEnabled)
		if err != nil {
			return err
		}
		if err := s.Store.SetSetting(editorEnabledSettingKey, string(rawEnabled)); err != nil {
			return err
		}
		enabled = cleanEnabled
	}
	return writeJSON(w, editorPathsPayload{Paths: clean, Enabled: enabled})
}

func buildEditorURI(spec editorSpec, absPath string, line int) string {
	slash := filepath.ToSlash(absPath)
	// Ensure drive-letter paths on Windows start with a single leading slash.
	if !strings.HasPrefix(slash, "/") {
		slash = "/" + slash
	}
	return fmt.Sprintf("%s://file%s:%d:1", spec.Scheme, slash, line)
}

func launchEditor(spec editorSpec, customPath, absPath string, line int) error {
	target := fmt.Sprintf("%s:%d:1", absPath, line)
	if customPath != "" {
		var cmd *exec.Cmd
		if spec.UseGoto {
			cmd = exec.Command(customPath, "--goto", target)
		} else {
			cmd = exec.Command(customPath, target)
		}
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("launch %s (%s): %w", spec.Label, customPath, err)
		}
		return nil
	}
	// Prefer URL scheme on desktop OSes so apps installed without CLI on PATH still open cleanly
	// and without flashing a console window on Windows.
	uri := buildEditorURI(spec, absPath, line)
	if err := openURI(uri); err == nil {
		return nil
	}
	for _, cli := range spec.CLIs {
		bin, err := exec.LookPath(cli)
		if err != nil {
			continue
		}
		var cmd *exec.Cmd
		if spec.UseGoto {
			cmd = exec.Command(bin, "--goto", target)
		} else {
			cmd = exec.Command(bin, target)
		}
		if err := cmd.Start(); err == nil {
			return nil
		}
	}
	return fmt.Errorf("could not launch %s for %s", spec.Label, target)
}

func openURI(uri string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", uri)
	case "darwin":
		cmd = exec.Command("open", uri)
	default:
		cmd = exec.Command("xdg-open", uri)
	}
	return cmd.Start()
}

func (s *Server) handleOpenInEditor(w http.ResponseWriter, r *http.Request) error {
	req, err := decodeBody[openInEditorReq](w, r)
	if err != nil {
		return err
	}
	spec, ok := supportedEditors[strings.ToLower(strings.TrimSpace(req.Editor))]
	if !ok {
		return badRequestf("unsupported editor %q", req.Editor)
	}
	if err := validPath(req.Path); err != nil {
		return err
	}
	repo, err := s.repos.Open(req.Repo)
	if err != nil {
		return badRequest(err)
	}
	line := req.Line
	if line < 1 {
		line = 1
	}
	absPath := filepath.Join(repo.Path, filepath.FromSlash(req.Path))
	customPath := s.loadEditorPaths()[spec.ID]
	if err := launchEditor(spec, customPath, absPath, line); err != nil {
		return err
	}
	return writeJSON(w, map[string]any{
		"ok":     true,
		"editor": spec.ID,
		"path":   req.Path,
		"line":   line,
	})
}
