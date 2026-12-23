//go:build !desktop

// Command local-review serves a local git review UI and API from a single binary.
package main

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"local-review/internal/config"
	"local-review/internal/server"
)

//go:embed all:web/dist
var embeddedWeb embed.FS

// Stamped by the release build with -ldflags "-X main.version=..."; a const or a rename
// makes that a silent no-op.
var version = "dev"

func main() {
	var (
		rootPath    = flag.String("root", ".", "path to a git repository, or to a folder containing one or more of them")
		port        = flag.Int("port", config.DefaultPort, "port to listen on")
		retention   = flag.Int("retention-days", 30, "delete draft reviews older than this many days on startup (0 or less disables pruning)")
		noOpen      = flag.Bool("no-open", false, "do not open the browser on start")
		dataDir     = flag.String("data-dir", "", "directory for local-review's data (SQLite DB); defaults to ~/.local-review")
		showVersion = flag.Bool("version", false, "print the version and exit")
	)
	flag.Parse()

	if *showVersion {
		fmt.Println("local-review", version)
		return
	}

	inst, err := server.Start(server.Options{
		Root:          *rootPath,
		Port:          *port,
		RetentionDays: *retention,
		DataDir:       *dataDir,
		StaticFS:      embeddedWeb,
		StaticPrefix:  "web/dist",
		Version:       version,
	})
	if err != nil {
		log.Fatal(err)
	}

	if !*noOpen {
		go openBrowser(inst.URL())
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	select {
	case err := <-inst.ServeErr():
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = inst.Shutdown(ctx)
		if err != nil && err != http.ErrServerClosed {
			log.Fatalf("serve: %v", err)
		}
	case s := <-sig:
		log.Printf("received %s, shutting down", s)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := inst.Shutdown(ctx); err != nil {
			log.Printf("graceful shutdown: %v", err)
		}
	}
}

func openBrowser(url string) {
	var cmd string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		cmd = "open"
	case "windows":
		cmd = "rundll32"
		args = []string{"url.dll,FileProtocolHandler"}
	default:
		cmd = "xdg-open"
	}
	args = append(args, url)
	_ = exec.Command(cmd, args...).Start()
}
