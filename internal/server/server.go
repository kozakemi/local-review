// Package server manages the shared local-review HTTP server and SQLite lifecycle.
package server

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"local-review/internal/api"
	"local-review/internal/config"
	"local-review/internal/git"
	"local-review/internal/store"
)

const dbFileName = "local-review.db"

// Options configures a local-review server instance.
type Options struct {
	// Root is the path to a git repository or a folder containing one or more repositories.
	Root string
	// Port is the loopback TCP port to bind. 0 picks an OS-assigned ephemeral port.
	Port int
	// AllowRandomPort falls back to 127.0.0.1:0 when the requested non-zero Port is unavailable.
	AllowRandomPort bool
	// RetentionDays prunes stale draft reviews older than this many days on startup.
	// Values <= 0 disable draft pruning.
	RetentionDays int
	// DataDir overrides the data directory (defaults to ~/.local-review).
	DataDir string
	// StaticFS optionally serves the built web frontend (e.g., an embed.FS).
	StaticFS fs.FS
	// StaticPrefix is an optional subdirectory inside StaticFS (e.g., "web/dist").
	StaticPrefix string
	// Version is used in startup log messages; defaults to "dev".
	Version string
}

// Instance represents a running local-review HTTP server and its backing store.
type Instance struct {
	root       string
	dbPath     string
	addr       string
	url        string
	port       int
	handler    http.Handler
	srv        *http.Server
	store      *store.Store
	cancelBase context.CancelFunc
	serveErr   chan error
	closeOnce  sync.Once
	closeErr   error
}

// Start opens the SQLite store, optionally prunes stale drafts, mounts API and static
// routes, binds 127.0.0.1:<port>, and starts serving in a background goroutine.
func Start(opts Options) (*Instance, error) {
	if opts.Root == "" {
		opts.Root = "."
	}
	if opts.Version == "" {
		opts.Version = "dev"
	}

	absRoot, err := filepath.Abs(opts.Root)
	if err != nil {
		return nil, fmt.Errorf("resolve root path: %w", err)
	}
	if info, err := os.Stat(absRoot); err != nil || !info.IsDir() {
		return nil, fmt.Errorf("%s is not a directory", absRoot)
	}

	dataDir, err := config.ResolveDataDir(opts.DataDir)
	if err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dataDir, dbFileName)

	st, err := store.Open(dbPath)
	if err != nil {
		return nil, fmt.Errorf("open store (%s): %w", dbPath, err)
	}

	// A non-positive retention would put the cutoff at/after now and wipe every draft.
	if opts.RetentionDays <= 0 {
		log.Print("retention-days <= 0: draft pruning disabled")
	} else if n, err := st.PruneDrafts(time.Duration(opts.RetentionDays) * 24 * time.Hour); err != nil {
		log.Printf("prune drafts: %v", err)
	} else if n > 0 {
		log.Printf("pruned %d stale draft review(s)", n)
	}

	mux := http.NewServeMux()
	api.New(absRoot, st).Routes(mux)
	if opts.StaticFS != nil {
		mountStatic(mux, opts.StaticFS, opts.StaticPrefix)
	}

	// WithSameOrigin sits inside the logger so a refused write is logged like any other 4xx.
	handler := api.WithErrorLogging(api.WithSameOrigin(mux))

	ln, err := listenLoopback(opts.Port, opts.AllowRandomPort)
	if err != nil {
		_ = st.Close()
		return nil, err
	}

	tcpAddr, ok := ln.Addr().(*net.TCPAddr)
	var port int
	var addr string
	if ok {
		port = tcpAddr.Port
		addr = fmt.Sprintf("127.0.0.1:%d", port)
	} else {
		addr = ln.Addr().String()
	}
	url := "http://" + addr

	if git.IsRepo(absRoot) {
		log.Printf("local-review %s serving the repository at %s", opts.Version, absRoot)
	} else {
		log.Printf("local-review %s serving repositories in %s", opts.Version, absRoot)
	}
	log.Printf("db: %s", dbPath)
	log.Printf("listening on %s", url)

	baseCtx, cancelBase := context.WithCancel(context.Background())
	srv := &http.Server{
		Handler:     handler,
		BaseContext: func(net.Listener) context.Context { return baseCtx },
		// No ReadTimeout/WriteTimeout: those would abort the long-lived SSE streams.
		ReadHeaderTimeout: 10 * time.Second,
	}

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- srv.Serve(ln)
	}()

	return &Instance{
		root:       absRoot,
		dbPath:     dbPath,
		addr:       addr,
		url:        url,
		port:       port,
		handler:    handler,
		srv:        srv,
		store:      st,
		cancelBase: cancelBase,
		serveErr:   serveErr,
	}, nil
}

func listenLoopback(port int, allowRandom bool) (net.Listener, error) {
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	ln, err := net.Listen("tcp", addr)
	if err == nil {
		return ln, nil
	}
	if allowRandom && port != 0 {
		log.Printf("port %d unavailable (%v), falling back to an ephemeral port", port, err)
		lnFallback, fallbackErr := net.Listen("tcp", "127.0.0.1:0")
		if fallbackErr == nil {
			return lnFallback, nil
		}
		return nil, fmt.Errorf("listen on %s: %w (fallback failed: %v)", addr, err, fallbackErr)
	}
	return nil, fmt.Errorf("listen on %s: %w", addr, err)
}

func mountStatic(mux *http.ServeMux, staticFS fs.FS, prefix string) {
	sub := staticFS
	if prefix != "" {
		var err error
		sub, err = fs.Sub(staticFS, prefix)
		if err != nil {
			log.Printf("static assets unavailable: %v", err)
			return
		}
	}
	fileServer := http.FileServer(http.FS(sub))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// An unknown /api/* path must 404 as JSON, not fall through to index.html.
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":"not found"}`))
			return
		}
		// path.Clean, not filepath.Clean: the io/fs lookup is slash-separated even on Windows.
		if _, err := fs.Stat(sub, path.Clean(strings.TrimPrefix(r.URL.Path, "/"))); err == nil || r.URL.Path == "/" {
			fileServer.ServeHTTP(w, r)
			return
		}
		r.URL.Path = "/"
		fileServer.ServeHTTP(w, r)
	})
}

// Addr returns the bound loopback address (e.g. "127.0.0.1:7777").
func (i *Instance) Addr() string { return i.addr }

// URL returns the base HTTP URL (e.g. "http://127.0.0.1:7777").
func (i *Instance) URL() string { return i.url }

// Port returns the bound TCP port.
func (i *Instance) Port() int { return i.port }

// Root returns the absolute served root path.
func (i *Instance) Root() string { return i.root }

// DBPath returns the SQLite database file path.
func (i *Instance) DBPath() string { return i.dbPath }

// Handler returns the wrapped HTTP handler (with error logging and same-origin guard).
func (i *Instance) Handler() http.Handler { return i.handler }

// ServeErr returns a channel that receives the terminal error from http.Server.Serve.
func (i *Instance) ServeErr() <-chan error { return i.serveErr }

// Shutdown cancels in-flight request contexts (so SSE streams return immediately),
// gracefully shuts down the HTTP server, and closes the SQLite store.
func (i *Instance) Shutdown(ctx context.Context) error {
	i.closeOnce.Do(func() {
		// Cancel request contexts first so SSE streams return at once; DB writes use
		// context.Background, so no mutation is cut short.
		i.cancelBase()
		shutdownErr := i.srv.Shutdown(ctx)
		closeErr := i.store.Close()
		i.closeErr = errors.Join(shutdownErr, closeErr)
	})
	return i.closeErr
}
