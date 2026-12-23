// Command desktop runs the local-review desktop application built with Wails v2.
package main

import (
	"log"

	"local-review/internal/desktop"
)

// Stamped at build time via -ldflags "-X main.version=...".
var version = "dev"

func main() {
	if err := desktop.Run(nil, version); err != nil {
		log.Fatalf("wails run: %v", err)
	}
}
