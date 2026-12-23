# Linux Desktop Build Notes

Wails v2 on Linux requires GTK3 and WebKit2GTK development headers:

- Debian / Ubuntu:
  `sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev`
  (Use `-tags webkit2_41` with `wails build` when targeting WebKit2GTK 4.1.)

- Fedora:
  `sudo dnf install -y gtk3-devel webkit2gtk4.1-devel`

The `local-review-desktop.desktop` file provides desktop menu metadata for packaging.
