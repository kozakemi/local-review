// Package desktop holds small, platform-agnostic helpers for the Wails desktop shell.
package desktop

import (
	"fmt"
	"os"
	"path/filepath"

	"local-review/internal/config"
	"local-review/internal/git"
)

const (
	DefaultWindowWidth  = 1280
	DefaultWindowHeight = 800
	MinWindowWidth      = 800
	MinWindowHeight     = 600
)

// IsValidRepoOrDir reports whether p points to an existing directory.
func IsValidRepoOrDir(p string) bool {
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && info.IsDir()
}

// IsGitRepo reports whether p is a git repository.
func IsGitRepo(p string) bool {
	return IsValidRepoOrDir(p) && git.IsRepo(p)
}

// NormalizeDir resolves p to an absolute path and verifies it is an existing directory.
func NormalizeDir(p string) (string, error) {
	if p == "" {
		return "", fmt.Errorf("directory path is empty")
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return "", fmt.Errorf("resolve directory %q: %w", p, err)
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", fmt.Errorf("stat directory %s: %w", abs, err)
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", abs)
	}
	return abs, nil
}

// InitialWindowBounds returns validated initial window width and height from cfg.
func InitialWindowBounds(cfg *config.Config) (width, height int) {
	width = DefaultWindowWidth
	height = DefaultWindowHeight
	if cfg == nil {
		return width, height
	}
	if cfg.Window.Width >= MinWindowWidth {
		width = cfg.Window.Width
	}
	if cfg.Window.Height >= MinWindowHeight {
		height = cfg.Window.Height
	}
	return width, height
}

// HasSavedPosition reports whether cfg contains a non-default window position.
func HasSavedPosition(cfg *config.Config) bool {
	if cfg == nil {
		return false
	}
	return cfg.Window.X != 0 || cfg.Window.Y != 0
}

// ApplyWindowState updates cfg.Window while guarding against zero/invalid dimensions.
func ApplyWindowState(cfg *config.Config, width, height, x, y int, maximized bool) {
	if cfg == nil {
		return
	}
	cfg.Window.Maximized = maximized
	// Only persist geometry when not maximized so restoring keeps the unmaximized bounds.
	if !maximized {
		if width >= MinWindowWidth {
			cfg.Window.Width = width
		}
		if height >= MinWindowHeight {
			cfg.Window.Height = height
		}
		cfg.Window.X = x
		cfg.Window.Y = y
	}
}

// SelectStartupRoot picks the initial root directory from cfg.LastRepo, falling back
// to prompt() when missing or invalid. It returns the chosen path, whether the user
// picked a new directory via prompt, and any error encountered.
func SelectStartupRoot(cfg *config.Config, prompt func() (string, error)) (string, bool, error) {
	if cfg != nil && IsValidRepoOrDir(cfg.LastRepo) {
		abs, err := NormalizeDir(cfg.LastRepo)
		if err == nil {
			return abs, false, nil
		}
	}
	if prompt == nil {
		return "", false, nil
	}
	chosen, err := prompt()
	if err != nil {
		return "", false, err
	}
	if chosen == "" {
		return "", false, nil
	}
	abs, err := NormalizeDir(chosen)
	if err != nil {
		return "", false, err
	}
	return abs, true, nil
}
