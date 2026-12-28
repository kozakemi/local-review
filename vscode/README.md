# Local Review for Windows x64

Install the VSIX in VS Code, open a trusted local Git repository, and run
**Local Review: Open Review** from the command palette. Git must be on PATH.
Ctrl+click a symbol on a new or unchanged line to open its definition beside the review.
For C/C++ enable a definition provider such as clangd and configure the project's include paths and macros.

Navigation uses the current workspace and checks the clicked line. Matching lines in other revisions
can still resolve differently. Old-side navigation and remote workspaces are unsupported.
The bundled server uses a random loopback port and the default local-review database.
Browser preferences tied to the port may reset between sessions.
