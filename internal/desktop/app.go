package desktop

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"local-review/internal/config"
	"local-review/internal/server"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	defaultRetentionDays = 30
	shutdownTimeout      = 5 * time.Second
	startupWaitTimeout   = 1500 * time.Millisecond
	startupPollInterval  = 50 * time.Millisecond
)

const waitingHTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="2">
  <title>Local Review</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0f1117; color: #e5e7eb; font-family: system-ui, -apple-system, sans-serif; }
    .card { max-width: 460px; padding: 32px; border: 1px solid #262a36; border-radius: 12px; background: #161922; text-align: center; }
    h1 { margin: 0 0 12px; font-size: 20px; font-weight: 600; }
    p { margin: 0 0 16px; color: #9ca3af; font-size: 14px; line-height: 1.5; }
    button { background: #3b82f6; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 14px; cursor: pointer; }
    button:hover { background: #2563eb; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Starting Local Review&hellip;</h1>
    <p>Waiting for the local review server. If you cancelled the folder picker, restart the app or choose a repository directory to continue.</p>
    <button onclick="location.reload()">Retry</button>
  </div>
</body>
</html>
`

// App holds the Wails desktop lifecycle state and the embedded local-review HTTP server.
type App struct {
	mu       sync.RWMutex
	ctx      context.Context
	cfg      *config.Config
	dataDir  string
	staticFS fs.FS
	version  string
	srv      *server.Instance
}

// NewApp constructs an App with the loaded config (or defaults if nil).
func NewApp(cfg *config.Config, dataDir string, staticFS fs.FS, version string) *App {
	if cfg == nil {
		cfg = config.Default()
	}
	if version == "" {
		version = "dev"
	}
	return &App{
		cfg:      cfg,
		dataDir:  dataDir,
		staticFS: staticFS,
		version:  version,
	}
}

// Run loads desktop configuration and launches the Wails desktop application.
// If staticFS is nil, it falls back to locating web/dist on disk at runtime.
func Run(staticFS fs.FS, version string) error {
	cfg, err := config.Load("")
	if err != nil {
		log.Printf("load config (using defaults): %v", err)
		cfg = config.Default()
	}

	app := NewApp(cfg, "", staticFS, version)
	width, height := InitialWindowBounds(cfg)

	startState := options.Normal
	if cfg.Window.Maximized {
		startState = options.Maximised
	}

	return wails.Run(&options.App{
		Title:            "Local Review",
		Width:            width,
		Height:           height,
		MinWidth:         MinWindowWidth,
		MinHeight:        MinWindowHeight,
		WindowStartState: startState,
		BackgroundColour: &options.RGBA{R: 15, G: 17, B: 23, A: 1},
		AssetServer: &assetserver.Options{
			Handler: newProxyHandler(app),
		},
		OnStartup:     app.startup,
		OnDomReady:    app.domReady,
		OnBeforeClose: app.beforeClose,
		OnShutdown:    app.shutdown,
		Bind: []any{
			app,
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			DisableWindowIcon:    false,
		},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarDefault(),
			About: &mac.AboutInfo{
				Title:   "Local Review",
				Message: "Local git review UI and API desktop app",
			},
		},
	})
}

// startup is called by Wails when the application starts.
func (a *App) startup(ctx context.Context) {
	a.mu.Lock()
	a.ctx = ctx
	a.mu.Unlock()

	root, picked, err := SelectStartupRoot(a.cfg, func() (string, error) {
		return runtime.OpenDirectoryDialog(ctx, runtime.OpenDialogOptions{
			Title: "Select a Git Repository or Folder of Repositories",
		})
	})
	if err != nil {
		log.Printf("desktop startup directory selection: %v", err)
	}

	if root == "" {
		// Fall back gracefully to the current working directory if the user cancelled
		// the dialog, so the app still starts and the user can pick a directory later.
		if cwd, cerr := os.Getwd(); cerr == nil && IsValidRepoOrDir(cwd) {
			root = cwd
		}
	} else if picked {
		a.mu.Lock()
		a.cfg.AddRecentRepo(root)
		cfgCopy := *a.cfg
		a.mu.Unlock()
		if err := config.Save(a.dataDir, &cfgCopy); err != nil {
			log.Printf("desktop save config: %v", err)
		}
	}

	if root != "" {
		if err := a.startServer(root); err != nil {
			log.Printf("desktop start server: %v", err)
		}
	}
}

// domReady is called by Wails after the frontend DOM has finished loading.
func (a *App) domReady(ctx context.Context) {
	a.mu.RLock()
	cfg := a.cfg
	a.mu.RUnlock()

	if HasSavedPosition(cfg) && !cfg.Window.Maximized {
		runtime.WindowSetPosition(ctx, cfg.Window.X, cfg.Window.Y)
	}
	if cfg != nil && cfg.Window.Maximized {
		runtime.WindowMaximise(ctx)
	}
}

// beforeClose is called by Wails just before closing the window.
func (a *App) beforeClose(ctx context.Context) (prevent bool) {
	a.saveWindowState(ctx)
	return false
}

// shutdown is called by Wails during application termination.
func (a *App) shutdown(ctx context.Context) {
	a.saveWindowState(ctx)
	a.stopServer()
}

// SelectDirectory opens a native directory picker dialog, validates the choice,
// persists it in config, and (re)starts the local HTTP server for that root.
func (a *App) SelectDirectory() (string, error) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return "", fmt.Errorf("application context not initialized")
	}

	chosen, err := runtime.OpenDirectoryDialog(ctx, runtime.OpenDialogOptions{
		Title: "Select a Git Repository or Folder of Repositories",
	})
	if err != nil {
		return "", err
	}
	if chosen == "" {
		return "", nil
	}

	abs, err := NormalizeDir(chosen)
	if err != nil {
		return "", err
	}

	a.mu.Lock()
	a.cfg.AddRecentRepo(abs)
	cfgCopy := *a.cfg
	a.mu.Unlock()

	if err := config.Save(a.dataDir, &cfgCopy); err != nil {
		log.Printf("desktop save config after SelectDirectory: %v", err)
	}

	if err := a.startServer(abs); err != nil {
		return "", err
	}

	return abs, nil
}

// SelectExecutable opens a native file picker dialog for choosing an external editor executable.
func (a *App) SelectExecutable(title string) (string, error) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return "", fmt.Errorf("application context not initialized")
	}
	if strings.TrimSpace(title) == "" {
		title = "Select Editor Executable"
	}
	chosen, err := runtime.OpenFileDialog(ctx, runtime.OpenDialogOptions{
		Title: title,
		Filters: []runtime.FileFilter{
			{DisplayName: "Executables (*.exe;*.cmd;*.bat)", Pattern: "*.exe;*.cmd;*.bat"},
			{DisplayName: "All Files (*.*)", Pattern: "*.*"},
		},
	})
	if err != nil {
		return "", err
	}
	return chosen, nil
}

// GetServerURL returns the running local HTTP server URL (e.g. "http://127.0.0.1:7777").
func (a *App) GetServerURL() string {
	a.mu.RLock()
	srv := a.srv
	a.mu.RUnlock()
	if srv == nil {
		return ""
	}
	return srv.URL()
}

// GetConfig returns a copy of the current desktop configuration.
func (a *App) GetConfig() *config.Config {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.cfg == nil {
		return config.Default()
	}
	out := *a.cfg
	if a.cfg.RecentRepos != nil {
		out.RecentRepos = append([]string(nil), a.cfg.RecentRepos...)
	}
	return &out
}

// GetRecentRepos returns a copy of the recently opened repository paths.
func (a *App) GetRecentRepos() []string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.cfg == nil || len(a.cfg.RecentRepos) == 0 {
		return []string{}
	}
	return append([]string(nil), a.cfg.RecentRepos...)
}

// Handler returns the active server's http.Handler, or nil if not started.
func (a *App) Handler() http.Handler {
	a.mu.RLock()
	srv := a.srv
	a.mu.RUnlock()
	if srv == nil {
		return nil
	}
	return srv.Handler()
}

func (a *App) startServer(root string) error {
	a.stopServer()

	a.mu.RLock()
	port := config.DefaultPort
	if a.cfg != nil && a.cfg.Port > 0 {
		port = a.cfg.Port
	}
	staticFS := a.staticFS
	version := a.version
	a.mu.RUnlock()

	if staticFS == nil {
		staticFS = locateStaticFS()
	}

	srv, err := server.Start(server.Options{
		Root:            root,
		Port:            port,
		AllowRandomPort: true,
		RetentionDays:   defaultRetentionDays,
		DataDir:         a.dataDir,
		StaticFS:        staticFS,
		Version:         version,
	})
	if err != nil {
		return err
	}

	a.mu.Lock()
	a.srv = srv
	a.mu.Unlock()

	go func() {
		if err := <-srv.ServeErr(); err != nil && err != http.ErrServerClosed {
			log.Printf("desktop server error: %v", err)
		}
	}()

	log.Printf("desktop server listening at %s (root: %s)", srv.URL(), srv.Root())
	return nil
}

func (a *App) stopServer() {
	a.mu.Lock()
	srv := a.srv
	a.srv = nil
	a.mu.Unlock()

	if srv == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("desktop server shutdown: %v", err)
	}
}

func (a *App) saveWindowState(ctx context.Context) {
	if ctx == nil {
		return
	}
	maximized := runtime.WindowIsMaximised(ctx)
	width, height := runtime.WindowGetSize(ctx)
	x, y := runtime.WindowGetPosition(ctx)

	a.mu.Lock()
	ApplyWindowState(a.cfg, width, height, x, y, maximized)
	cfgCopy := *a.cfg
	a.mu.Unlock()

	if err := config.Save(a.dataDir, &cfgCopy); err != nil {
		log.Printf("desktop save window state: %v", err)
	}
}

// locateStaticFS looks for the built web/dist directory relative to the executable
// or current working directory.
func locateStaticFS() fs.FS {
	var candidates []string
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(exeDir, "web", "dist"),
			filepath.Join(exeDir, "dist"),
		)
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(cwd, "web", "dist"))
	}
	for _, dir := range candidates {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return os.DirFS(dir)
		}
	}
	return nil
}

// newProxyHandler forwards webview requests to the running local-review HTTP server.
// Using FlushInterval: -1 ensures Server-Sent Events (SSE) flush immediately without buffering.
func newProxyHandler(app *App) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawURL := waitForServerURL(r.Context(), app, startupWaitTimeout)
		if rawURL == "" {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"server not started; please select a repository directory"}`))
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(waitingHTML))
			return
		}

		target, err := url.Parse(rawURL)
		if err != nil {
			http.Error(w, "invalid server URL", http.StatusInternalServerError)
			return
		}

		proxy := httputil.NewSingleHostReverseProxy(target)
		// Flush immediately for streaming SSE responses.
		proxy.FlushInterval = -1

		origDirector := proxy.Director
		proxy.Director = func(req *http.Request) {
			origDirector(req)
			req.Host = target.Host
			// Preserve same-origin checks when the Wails asset server proxies locally.
			if req.Header.Get("Origin") != "" {
				req.Header.Set("Origin", rawURL)
			}
			// Disable compression on SSE event streams so chunks flush cleanly.
			if strings.Contains(req.Header.Get("Accept"), "text/event-stream") ||
				strings.HasSuffix(req.URL.Path, "/events") {
				req.Header.Del("Accept-Encoding")
			}
		}

		proxy.ServeHTTP(w, r)
	})
}

func waitForServerURL(ctx context.Context, app *App, timeout time.Duration) string {
	if u := app.GetServerURL(); u != "" {
		return u
	}
	deadline := time.Now().Add(timeout)
	ticker := time.NewTicker(startupPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ""
		case <-ticker.C:
			if u := app.GetServerURL(); u != "" {
				return u
			}
			if time.Now().After(deadline) {
				return ""
			}
		}
	}
}
