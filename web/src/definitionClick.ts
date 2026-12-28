import type { MouseEvent } from "react";

export function definitionClick(repo: string, path: string, line: number | undefined, content: string) {
  if (window.parent === window || location.search !== "?vscode") return;
  return (event: MouseEvent<HTMLTableCellElement>) => {
    if (!event.ctrlKey || event.button !== 0) return;
    event.preventDefault();
    if (!line) {
      window.parent.postMessage({ type: "oldSide" }, "*");
      return;
    }
    const cell = event.currentTarget;
    const caret = document.caretRangeFromPoint(event.clientX, event.clientY);
    if (!caret || !cell.contains(caret.startContainer)) return;
    // Range offsets and VS Code positions both count UTF-16 code units.
    const prefix = document.createRange();
    prefix.selectNodeContents(cell);
    prefix.setEnd(caret.startContainer, caret.startOffset);
    const offset = prefix.toString().length - (cell.querySelector(".sign")?.textContent?.length ?? 0);
    for (const match of content.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)) {
      const column = match.index!;
      if (column <= offset && offset <= column + match[0].length) {
        window.parent.postMessage({ type: "definition", repo, path, line, column, content }, "*");
        return;
      }
    }
  };
}
