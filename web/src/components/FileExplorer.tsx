import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "../api";
import { fileStat } from "../diffStats";
import { useT } from "../i18n";
import { type Comment, type FileDiff, effectivePath } from "../types";
import { Chevron } from "./Chevron";
import { DiffStatBadge } from "./DiffStatBadge";
import { HighlightMatch } from "./HighlightMatch";
import { IconChevronLeft, IconPlus } from "./icons";
import { SearchInput } from "./SearchInput";

interface Props {
  files: FileDiff[];
  comments: Comment[];
  reviewed: Set<string>;
  selected: string | null;
  onSelect: (path: string) => void;
  onToggleReviewed: (path: string, reviewed: boolean) => void;
  onToggleFolder: (paths: string[], reviewed: boolean) => void;
  onAddFile: () => void;
  onCollapse: () => void;
  searchRef?: RefObject<HTMLInputElement>;
  repo?: string;
  headRef?: string;
  onOpenWorkspaceFile?: (path: string) => void;
}

const WORKSPACE_MATCH_LIMIT = 100;

const STATUS_MARK: Record<string, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  unchanged: "U",
};

type FileNode = { kind: "file"; name: string; path: string; file: FileDiff };
type DirNode = { kind: "dir"; name: string; path: string; children: TreeNode[] };
type TreeNode = FileNode | DirNode;

function buildTree(files: FileDiff[]): TreeNode[] {
  const root: DirNode = { kind: "dir", name: "", path: "", children: [] };
  for (const f of files) {
    const path = f.newPath || f.oldPath;
    const parts = path.split("/");
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      const dirPath = parts.slice(0, i + 1).join("/");
      let next = cur.children.find((c): c is DirNode => c.kind === "dir" && c.name === name);
      if (!next) {
        next = { kind: "dir", name, path: dirPath, children: [] };
        cur.children.push(next);
      }
      cur = next;
    }
    cur.children.push({ kind: "file", name: parts[parts.length - 1], path, file: f });
  }
  sortDir(root);
  return root.children.map((c) => (c.kind === "dir" ? compress(c) : c));
}

export function orderedFiles(files: FileDiff[]): FileDiff[] {
  const out: FileDiff[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      if (n.kind === "dir") walk(n.children);
      else out.push(n.file);
    }
  };
  walk(buildTree(files));
  return out;
}

function sortDir(dir: DirNode) {
  dir.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const c of dir.children) if (c.kind === "dir") sortDir(c);
}

function compress(dir: DirNode): DirNode {
  let d = dir;
  while (d.children.length === 1 && d.children[0].kind === "dir") {
    const only = d.children[0] as DirNode;
    d = { kind: "dir", name: `${d.name}/${only.name}`, path: only.path, children: only.children };
  }
  d.children = d.children.map((c) => (c.kind === "dir" ? compress(c) : c));
  return d;
}

// Every file path under a folder node — during a search, just the visible matches.
function collectFilePaths(node: DirNode): string[] {
  const out: string[] = [];
  const walk = (n: TreeNode) => {
    if (n.kind === "file") out.push(n.path);
    else n.children.forEach(walk);
  };
  walk(node);
  return out;
}

export function FileExplorer({
  files,
  comments,
  reviewed,
  selected,
  onSelect,
  onToggleReviewed,
  onToggleFolder,
  onAddFile,
  onCollapse,
  searchRef,
  repo,
  headRef,
  onOpenWorkspaceFile,
}: Props) {
  const t = useT();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const activeRowRef = useRef<HTMLDivElement>(null);
  const [wsCache, setWsCache] = useState<{ key: string; files: string[] } | null>(null);
  const [wsLoadingKey, setWsLoadingKey] = useState<string | null>(null);

  // Instant + "nearest", so it only nudges when off-screen and never animates per scroll-spy step.
  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  // Memoised on purpose: the scroll spy re-renders this on every scroll frame, and this is O(diff).
  const statByFile = useMemo(
    () => new Map(files.map((f) => [f.newPath || f.oldPath, fileStat(f)])),
    [files]
  );

  // Same reason as statByFile. Only files the diff changed, never the synthetic `unchanged`
  // cards — the population the topbar's count names, so the two agree.
  const changedFiles = useMemo(
    () => files.filter((f) => f.status !== "unchanged"),
    [files]
  );
  const openedCount = files.length - changedFiles.length;

  const countByFile = new Map<string, number>();
  for (const c of comments) {
    if (c.resolved) continue;
    // The effective path, so a rename-moved comment counts under the file it renders in.
    const p = effectivePath(c);
    countByFile.set(p, (countByFile.get(p) ?? 0) + 1);
  }

  // buildTree only creates folders for the files it's given, so the result is the matches plus ancestors.
  const q = query.trim().toLowerCase();
  const searching = q !== "";
  const wsKey = repo && headRef ? `${repo}\0${headRef}` : "";
  const wsEnabled = !!wsKey && !!onOpenWorkspaceFile;
  const wsFiles = wsEnabled && wsCache?.key === wsKey ? wsCache.files : null;
  const wsLoading = wsEnabled && searching && wsLoadingKey === wsKey && !wsFiles;

  const wsCacheKey = wsCache?.key ?? "";
  // Lazily load the full repo file list once the user starts searching.
  useEffect(() => {
    if (!wsEnabled || !searching || wsCacheKey === wsKey) return;
    let cancelled = false;
    setWsLoadingKey(wsKey);
    api
      .files(repo!, headRef!)
      .then((r) => {
        if (!cancelled) {
          setWsCache({ key: wsKey, files: r.files ?? [] });
          setWsLoadingKey((cur) => (cur === wsKey ? null : cur));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWsCache({ key: wsKey, files: [] });
          setWsLoadingKey((cur) => (cur === wsKey ? null : cur));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [wsEnabled, searching, wsKey, wsCacheKey, repo, headRef]);

  const presentPaths = new Set(files.map((f) => f.newPath || f.oldPath));

  const shown = searching
    ? files.filter((f) => (f.newPath || f.oldPath).toLowerCase().includes(q))
    : files;
  const allWorkspaceMatches =
    searching && wsFiles
      ? wsFiles.filter((p) => !presentPaths.has(p) && p.toLowerCase().includes(q))
      : [];
  const workspaceMatches = allWorkspaceMatches.slice(0, WORKSPACE_MATCH_LIMIT);
  const totalMatches = shown.length + allWorkspaceMatches.length;
  const tree = buildTree(shown);
  const reviewedCount = changedFiles.filter((f) => reviewed.has(f.newPath || f.oldPath)).length;

  function jumpToFirstMatch() {
    if (!searching) return;
    if (shown.length > 0) {
      const first = shown[0];
      onSelect(first.newPath || first.oldPath);
    } else if (workspaceMatches.length > 0 && onOpenWorkspaceFile) {
      onOpenWorkspaceFile(workspaceMatches[0]);
    }
  }

  function toggle(path: string) {
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  }

  function folderStats(node: DirNode): { total: number; reviewed: number } {
    let total = 0;
    let rev = 0;
    // `total = total + 1` rather than `total++`: the compiler can't lower an UpdateExpression
    // on a local captured by a lambda, and bails out of the whole component if it meets one.
    const walk = (n: TreeNode) => {
      if (n.kind === "file") {
        total = total + 1;
        if (reviewed.has(n.path)) rev = rev + 1;
      } else {
        n.children.forEach(walk);
      }
    };
    walk(node);
    return { total, reviewed: rev };
  }

  function renderNodes(nodes: TreeNode[], depth: number): ReactNode[] {
    const out: ReactNode[] = [];
    for (const n of nodes) {
      const indent = { paddingLeft: depth * 12 + 8 };
      if (n.kind === "dir") {
        // While searching, force every surviving folder open (ignore collapse).
        const isCollapsed = !searching && collapsed.has(n.path);
        const stats = folderStats(n);
        const done = stats.total > 0 && stats.reviewed === stats.total;
        out.push(
          <div
            key={`d:${n.path}`}
            className="tree-row tree-dir"
            style={indent}
            role="button"
            tabIndex={0}
            aria-expanded={!isCollapsed}
            aria-label={t("explorer.folderAriaLabel", {
              name: n.name,
              reviewed: stats.reviewed,
              total: stats.total,
            })}
            onClick={() => toggle(n.path)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggle(n.path);
              }
            }}
          >
            <input
              type="checkbox"
              checked={done}
              ref={(el) => {
                // Partial → indeterminate; can't be set via a JSX attribute.
                if (el) el.indeterminate = stats.reviewed > 0 && stats.reviewed < stats.total;
              }}
              title={t("explorer.markFolderReviewed")}
              aria-label={t("explorer.markFolderReviewedAria", { name: n.name })}
              onChange={(e) => onToggleFolder(collectFilePaths(n), e.target.checked)}
              onClick={(e) => e.stopPropagation()}
            />
            <Chevron open={!isCollapsed} size={10} className="tree-chevron" />
            <span className={`tree-folder${done ? " reviewed" : ""}`}>
              <HighlightMatch text={n.name} needle={q} />
            </span>
            <span className="muted tree-progress">
              {stats.reviewed}/{stats.total}
            </span>
          </div>
        );
        if (!isCollapsed) out.push(...renderNodes(n.children, depth + 1));
      } else {
        const isReviewed = reviewed.has(n.path);
        const count = countByFile.get(n.path) ?? 0;
        const stat = statByFile.get(n.path);
        out.push(
          <div
            key={`f:${n.path}`}
            ref={selected === n.path ? activeRowRef : undefined}
            className={`tree-row explorer-item${selected === n.path ? " active" : ""}${
              isReviewed ? " reviewed" : ""
            }`}
            style={indent}
          >
            <input
              type="checkbox"
              checked={isReviewed}
              title={t("explorer.markFileReviewed")}
              onChange={(e) => onToggleReviewed(n.path, e.target.checked)}
              onClick={(e) => e.stopPropagation()}
            />
            <button className="explorer-name" title={n.path} onClick={() => onSelect(n.path)}>
              <span className={`fstat fstat-${n.file.status}`}>
                {STATUS_MARK[n.file.status] ?? "M"}
              </span>
              <span className="fname">
                <HighlightMatch text={n.name} needle={q} />
              </span>
            </button>
            {stat && <DiffStatBadge stat={stat} />}
            {count > 0 && <span className="explorer-count">{count}</span>}
          </div>
        );
      }
    }
    return out;
  }

  return (
    <div className="explorer">
      <div className="explorer-sticky">
        <div className="explorer-head">
          <span>{t("explorer.title")}</span>
          <span className="spacer" />
          <span
            className="muted"
            title={
              searching
                ? undefined
                : openedCount > 0
                  ? t("explorer.reviewedTitleWithOpened", {
                      reviewed: reviewedCount,
                      total: changedFiles.length,
                      opened: openedCount,
                    })
                  : t("explorer.reviewedTitle", {
                      reviewed: reviewedCount,
                      total: changedFiles.length,
                    })
            }
          >
            {searching
              ? t(totalMatches === 1 ? "explorer.matchCountOne" : "explorer.matchCountOther", {
                  n: totalMatches,
                })
              : t("explorer.reviewedProgress", {
                  reviewed: reviewedCount,
                  total: changedFiles.length,
                })}
          </span>
          <button
            className="btn btn-icon explorer-add"
            onClick={onAddFile}
            title={t("explorer.addFileTitle")}
            aria-label={t("explorer.addFile")}
          >
            <IconPlus />
          </button>
          <button
            className="btn btn-icon pane-collapse"
            onClick={onCollapse}
            title={t("explorer.hidePanelTitle")}
            aria-label={t("explorer.hidePanel")}
            aria-expanded
          >
            <IconChevronLeft />
          </button>
        </div>
        <div
          className="explorer-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={changedFiles.length}
          aria-valuenow={reviewedCount}
          aria-label={t("explorer.progressAriaLabel")}
        >
          <div
            className="explorer-progress-fill"
            style={{
              width: changedFiles.length
                ? `${(reviewedCount / changedFiles.length) * 100}%`
                : "0%",
            }}
          />
        </div>
        <div className="explorer-search-row">
          <SearchInput
            inputRef={searchRef}
            value={query}
            onChange={setQuery}
            ariaLabel={t("explorer.searchAriaLabel")}
            placeholder={t("explorer.searchPlaceholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                jumpToFirstMatch();
              }
            }}
          />
        </div>
      </div>
      <div className="explorer-list">
        {searching && shown.length === 0 && !wsLoading && workspaceMatches.length === 0 ? (
          <div className="explorer-empty muted">
            {t("explorer.noFilesMatch", { query: query.trim() })}
          </div>
        ) : (
          <>
            {renderNodes(tree, 0)}
            {searching && wsLoading && (
              <div className="explorer-empty muted">{t("explorer.workspaceLoading")}</div>
            )}
            {searching && workspaceMatches.length > 0 && (
              <div className="explorer-workspace-section">
                <div className="tree-row muted" style={{ paddingLeft: 8, fontSize: "var(--text-xs)" }}>
                  {t("explorer.otherWorkspaceFiles", { n: allWorkspaceMatches.length })}
                </div>
                {workspaceMatches.map((path) => (
                  <div
                    key={`ws:${path}`}
                    className={`tree-row explorer-item${selected === path ? " active" : ""}`}
                    style={{ paddingLeft: 8 }}
                  >
                    <button
                      className="explorer-name"
                      title={path}
                      onClick={() => onOpenWorkspaceFile?.(path)}
                    >
                      <span className="fstat fstat-unchanged">U</span>
                      <span className="fname">
                        <HighlightMatch text={path} needle={q} />
                      </span>
                    </button>
                  </div>
                ))}
                {allWorkspaceMatches.length > workspaceMatches.length && (
                  <div className="explorer-empty muted" style={{ padding: "4px 8px" }}>
                    {t("explorer.moreMatches", {
                      n: workspaceMatches.length,
                      total: allWorkspaceMatches.length,
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
