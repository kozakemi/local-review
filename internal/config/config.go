// Package config persists desktop and application settings as JSON.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const (
	// DefaultPort is the default TCP port for the local HTTP server.
	DefaultPort = 7777
	// MaxRecentRepos is the maximum number of recent repositories kept in MRU order.
	MaxRecentRepos = 10
	// ConfigFileName is the config JSON filename inside the data directory.
	ConfigFileName = "config.json"

	defaultWindowWidth  = 1280
	defaultWindowHeight = 800
)

// WindowState stores the desktop window size, position, and maximized flag.
type WindowState struct {
	Width     int  `json:"width,omitempty"`
	Height    int  `json:"height,omitempty"`
	X         int  `json:"x,omitempty"`
	Y         int  `json:"y,omitempty"`
	Maximized bool `json:"maximized,omitempty"`
}

// Config holds persisted local-review settings.
type Config struct {
	LastRepo    string      `json:"lastRepo,omitempty"`
	RecentRepos []string    `json:"recentRepos,omitempty"`
	Window      WindowState `json:"window"`
	Language    string      `json:"language,omitempty"`
	Port        int         `json:"port,omitempty"`
}

// Default returns a Config initialized with sensible defaults.
func Default() *Config {
	return &Config{
		RecentRepos: []string{},
		Window: WindowState{
			Width:  defaultWindowWidth,
			Height: defaultWindowHeight,
		},
		Port: DefaultPort,
	}
}

// ResolveDataDir resolves dir (defaulting to ~/.local-review), expands a leading ~,
// converts to an absolute path, and ensures the directory exists.
func ResolveDataDir(dir string) (string, error) {
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fmt.Errorf("resolve home directory: %w", err)
		}
		dir = filepath.Join(home, ".local-review")
	} else {
		dir = expandHome(dir)
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", fmt.Errorf("resolve data dir %q: %w", dir, err)
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", fmt.Errorf("create data dir %s: %w", abs, err)
	}
	return abs, nil
}

func expandHome(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, strings.TrimPrefix(p, "~"))
		}
	}
	return p
}

// Path returns the full path to config.json inside the resolved dataDir.
func Path(dataDir string) (string, error) {
	dir, err := ResolveDataDir(dataDir)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, ConfigFileName), nil
}

// Load reads config.json from dataDir. If the file does not exist, Default() is returned.
func Load(dataDir string) (*Config, error) {
	p, err := Path(dataDir)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Default(), nil
		}
		return nil, fmt.Errorf("read config %s: %w", p, err)
	}
	cfg := Default()
	if err := json.Unmarshal(data, cfg); err != nil {
		return nil, fmt.Errorf("parse config %s: %w", p, err)
	}
	cfg.normalize()
	return cfg, nil
}

// Save writes cfg atomically as indented JSON to config.json inside dataDir.
func Save(dataDir string, cfg *Config) error {
	if cfg == nil {
		return errors.New("config must not be nil")
	}
	p, err := Path(dataDir)
	if err != nil {
		return err
	}
	copyCfg := *cfg
	if cfg.RecentRepos != nil {
		copyCfg.RecentRepos = append([]string(nil), cfg.RecentRepos...)
	}
	copyCfg.normalize()

	data, err := json.MarshalIndent(&copyCfg, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal config: %w", err)
	}
	data = append(data, '\n')

	dir := filepath.Dir(p)
	tmp, err := os.CreateTemp(dir, ".config-*.json.tmp")
	if err != nil {
		return fmt.Errorf("create temp config file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpPath) }

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("write temp config file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return fmt.Errorf("close temp config file: %w", err)
	}
	if err := os.Rename(tmpPath, p); err != nil {
		cleanup()
		return fmt.Errorf("replace config file %s: %w", p, err)
	}
	return nil
}

// AddRecentRepo sets LastRepo to repo and moves it to the front of RecentRepos,
// deduplicating and capping the list at MaxRecentRepos.
func (c *Config) AddRecentRepo(repo string) {
	repo = strings.TrimSpace(repo)
	if repo == "" {
		return
	}
	repo = filepath.Clean(repo)
	c.LastRepo = repo

	next := make([]string, 0, len(c.RecentRepos)+1)
	next = append(next, repo)
	for _, r := range c.RecentRepos {
		cleaned := filepath.Clean(strings.TrimSpace(r))
		if cleaned == "" || cleaned == "." || cleaned == repo {
			continue
		}
		next = append(next, cleaned)
		if len(next) >= MaxRecentRepos {
			break
		}
	}
	c.RecentRepos = next
}

// RemoveRecentRepo removes repo from RecentRepos and updates LastRepo if it matched.
func (c *Config) RemoveRecentRepo(repo string) {
	repo = strings.TrimSpace(repo)
	if repo == "" {
		return
	}
	repo = filepath.Clean(repo)

	next := make([]string, 0, len(c.RecentRepos))
	for _, r := range c.RecentRepos {
		cleaned := filepath.Clean(strings.TrimSpace(r))
		if cleaned == "" || cleaned == "." || cleaned == repo {
			continue
		}
		next = append(next, cleaned)
	}
	c.RecentRepos = next
	if filepath.Clean(strings.TrimSpace(c.LastRepo)) == repo {
		if len(next) > 0 {
			c.LastRepo = next[0]
		} else {
			c.LastRepo = ""
		}
	}
}

func (c *Config) normalize() {
	if c.Port <= 0 {
		c.Port = DefaultPort
	}
	if c.Window.Width <= 0 {
		c.Window.Width = defaultWindowWidth
	}
	if c.Window.Height <= 0 {
		c.Window.Height = defaultWindowHeight
	}
	seen := make(map[string]bool, len(c.RecentRepos))
	dedup := make([]string, 0, len(c.RecentRepos))
	for _, r := range c.RecentRepos {
		cleaned := strings.TrimSpace(r)
		if cleaned == "" {
			continue
		}
		cleaned = filepath.Clean(cleaned)
		if seen[cleaned] {
			continue
		}
		seen[cleaned] = true
		dedup = append(dedup, cleaned)
		if len(dedup) >= MaxRecentRepos {
			break
		}
	}
	c.RecentRepos = dedup
}
