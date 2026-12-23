//go:build desktop

// Command local-review-desktop builds the Wails v2 desktop application from the
// repository root with `wails build -tags desktop`.
package main

import (
	"embed"
	"io/fs"
	"log"

	"local-review/internal/desktop"
)

//go:embed all:web/dist
var embeddedWeb embed.FS

// Stamped at build time via -ldflags "-X main.version=...".
var version = "dev"

func main() {
	staticFS, err := fs.Sub(embeddedWeb, "web/dist")
	if err != nil {
		log.Printf("embedded static assets unavailable: %v", err)
	}
	if err := desktop.Run(staticFS, version); err != nil {
		log.Fatalf("wails run: %v", err)
	}
}
