import { useT, type TranslateFn } from "../i18n";
import { Combobox, type ComboOption } from "./Combobox";
import { DiffStatBadge } from "./DiffStatBadge";
import { IconFolder, IconRefresh, IconSettings, IconTrash } from "./icons";
import { ViewToggle } from "./ViewToggle";
import type { DiffStat } from "../diffStats";
import type { Review, Side } from "../types";

import type { CollabMode } from "../collabMode";
import type { CompareMode } from "../useReview";

// Repo/head/base pickers + the diff-view controls + reload.
export interface Selection {
  repo: string;
  repoOptions: ComboOption[];
  onRepoChange: (v: string) => void;
  compareMode?: CompareMode;
  onCompareModeChange?: (v: CompareMode) => void;
  commitBranch?: string;
  commitBranchOptions?: ComboOption[];
  onCommitBranchChange?: (v: string) => void;
  commitBase?: string;
  commitBaseOptions?: ComboOption[];
  onCommitBaseChange?: (v: string) => void;
  commitHead?: string;
  commitHeadOptions?: ComboOption[];
  onCommitHeadChange?: (v: string) => void;
  collabMode?: CollabMode;
  onCollabModeChange?: (v: CollabMode) => void;
  head: string;
  headOptions: ComboOption[];
  onHeadChange: (v: string) => void;
  base: string;
  baseOptions: ComboOption[];
  onBaseChange: (v: string) => void;
  baseRelevant: boolean;
  from: string;
  fromOptions: ComboOption[];
  onFromChange: (v: string) => void;
  commitCount: number;
  headIsCurrent: boolean;
  // The base resolves to head, so the committed range is empty by construction.
  baseIsHead: boolean;
  side: Side;
  onSideChange: (v: Side) => void;
  loading: boolean;
  onReload: () => void;
}

// Only two or more own commits give the from picker a choice; a held pick stays live as the way back to All.
function fromRelevant(s: Selection): boolean {
  return s.commitCount > 1 || s.from !== "all";
}
function fromDisabledTitle(s: Selection, t: TranslateFn): string | undefined {
  if (fromRelevant(s)) return undefined;
  return s.commitCount === 0
    ? t("topBar.fromDisabledNoCommits")
    : t("topBar.fromDisabledOneCommit");
}

// merge-base(head, head) is head, so Committed is empty by construction; useReview already
// forces an uncommitted side, so this dims the option the reviewer can no longer be on.
function sideOptions(
  s: Selection,
  t: TranslateFn
): { value: Side; label: string; title: string; disabled?: boolean }[] {
  return [
    {
      value: "head",
      label: t("topBar.sideCommitted"),
      disabled: s.baseIsHead,
      title: s.baseIsHead
        ? t("topBar.sideCommittedDisabledTitle", { head: s.head })
        : t("topBar.sideCommittedTitle"),
    },
    { value: "index", label: t("topBar.sideStaged"), title: t("topBar.sideStagedTitle") },
    {
      value: "worktree",
      label: t("topBar.sideWorkingTree"),
      title: t("topBar.sideWorkingTreeTitle"),
    },
  ];
}

export interface TopBarActions {
  onShowPrompts: () => void;
  onShowExport: () => void;
  onReset: () => void;
  onShowSettings: () => void;
  onOpenFolder?: () => void;
}

// Review status shown on the right (only when a review is open).
export interface TopBarStatus {
  review: Review | null;
  shortSha?: string;
  baseSha: string;
  // Files the diff itself changes, never the synthetic cards: this is the number compared with a git client.
  fileCount: number;
  stat: DiffStat;
  openCommentCount: number;
  canReset: boolean;
}

interface Props {
  selection: Selection;
  actions: TopBarActions;
  status: TopBarStatus;
}

// Both ends spelled out, since no control says what they resolve to — nor that a picked "from"
// commit's own changes are included (the before side is its parent).
function rangeLines(s: Selection, st: TopBarStatus, t: TranslateFn): string {
  if (s.compareMode === "commit") {
    const fromSha = (s.commitBase || st.baseSha).slice(0, 7);
    const toSha = (s.commitHead || st.shortSha || "").slice(0, 7);
    return `${t("topBar.rangeFrom", { from: t("topBar.rangeExactCommit", { sha: fromSha }) })}\n${t("topBar.rangeTo", { to: t("topBar.rangeExactCommit", { sha: toSha }) })}`;
  }
  const sha = st.baseSha ? `${st.baseSha.slice(0, 7)} — ` : "";
  const from =
    s.from === "all"
      ? t("topBar.rangeMergeBase", {
          sha,
          base: s.base || t("topBar.rangeMainBranch"),
          head: s.head,
        })
      : t("topBar.rangeCommitParent", { sha, commit: s.from.slice(0, 7) });
  const to =
    s.side === "worktree"
      ? t("topBar.rangeWorkingTree")
      : s.side === "index"
        ? t("topBar.rangeIndex")
        : st.shortSha
          ? t("topBar.rangeHeadAt", { head: s.head, sha: st.shortSha })
          : s.head;
  return `${t("topBar.rangeFrom", { from })}\n${t("topBar.rangeTo", { to })}`;
}

function compareTitle(s: Selection, st: TopBarStatus, t: TranslateFn): string {
  const filesChanged = t(
    st.fileCount === 1 ? "topBar.filesChangedOne" : "topBar.filesChangedOther",
    { n: st.fileCount }
  );
  return `${rangeLines(s, st, t)}\n${filesChanged}`;
}

// Same range, plus what the count excludes: the synthetic cards for files opened only to comment on.
function fileCountTitle(s: Selection, st: TopBarStatus, t: TranslateFn): string {
  return `${compareTitle(s, st, t)}\n${t("topBar.fileCountExcludedNote")}`;
}

// The top toolbar: the selection cluster, the review's readout and actions, and the settings gear.
export function TopBar({ selection: s, actions, status }: Props) {
  const t = useT();
  const isCommitMode = s.compareMode === "commit";
  const isTeamMode = s.collabMode === "team";
  const reloadDisabled = isCommitMode
    ? s.loading || !s.repo || !s.commitBase || !s.commitHead
    : s.loading || !s.repo || !s.head;
  const modeOptions: { value: CompareMode; label: string; title: string }[] = [
    {
      value: "branch",
      label: t("topBar.modeBranches"),
      title: t("topBar.modeBranchesTitle"),
    },
    {
      value: "commit",
      label: t("topBar.modeCommits"),
      title: t("topBar.modeCommitsTitle"),
    },
  ];
  const collabOptions: { value: CollabMode; label: string; title: string }[] = [
    {
      value: "agent",
      label: t("topBar.collabAgent"),
      title: t("topBar.collabAgentTitle"),
    },
    {
      value: "team",
      label: t("topBar.collabTeam"),
      title: t("topBar.collabTeamTitle"),
    },
  ];
  return (
    <header className="topbar">
      <div className="topbar-side">
        <a
          className="logo"
          href="https://github.com/rosenbjerg/local-review"
          target="_blank"
          rel="noopener noreferrer"
        >
          local-review
        </a>
        {actions.onOpenFolder && (
          <button
            className="btn btn-icon"
            onClick={actions.onOpenFolder}
            title={t("topBar.openFolderTitle")}
            aria-label={t("topBar.openFolder")}
          >
            <IconFolder size={14} />
          </button>
        )}
      </div>
      {/* Three visual groups: mode | repo & branch context | diff range (with reload). */}
      <div className="topbar-center">
        {s.onCompareModeChange && (
          <>
            <div className="topbar-group">
              <ViewToggle
                ariaLabel={t("topBar.compareMode")}
                value={s.compareMode ?? "branch"}
                options={modeOptions}
                onChange={s.onCompareModeChange}
                disabled={s.loading || !s.repo}
              />
            </div>
            <span className="topbar-divider" aria-hidden="true" />
          </>
        )}
        <div className="crumbs">
          {s.repoOptions.length === 1 ? (
            <span className="crumb-static">{s.repo}</span>
          ) : (
            <Combobox
              ariaLabel={t("topBar.repository")}
              value={s.repo}
              options={s.repoOptions}
              onChange={s.onRepoChange}
              disabled={s.loading}
              emptyText={t("topBar.noneFound")}
            />
          )}
          <span className="crumb-sep" aria-hidden="true">
            /
          </span>
          {isCommitMode ? (
            <>
              <span className="range-word" title={t("topBar.commitBranchTitle")}>
                {t("topBar.commitBranchLabel")}
              </span>
              <Combobox
                ariaLabel={t("topBar.commitBranch")}
                value={s.commitBranch ?? s.head}
                options={s.commitBranchOptions ?? s.headOptions}
                onChange={(v) => s.onCommitBranchChange?.(v)}
                disabled={s.loading}
                emptyText={t("topBar.noneFound")}
              />
            </>
          ) : (
            <>
              <Combobox
                ariaLabel={t("topBar.headBranch")}
                value={s.head}
                options={s.headOptions}
                onChange={s.onHeadChange}
                disabled={s.loading}
              />
              <span className="range-word" title={t("topBar.branchVsTitle")}>
                {t("topBar.branchVsLabel")}
              </span>
              <Combobox
                ariaLabel={t("topBar.baseBranch")}
                value={s.base}
                options={s.baseOptions}
                onChange={s.onBaseChange}
                disabled={s.loading || !s.baseRelevant}
              />
            </>
          )}
        </div>
        <span className="topbar-divider" aria-hidden="true" />
        {/* The range as a phrase: "before … → after …" for commits, "from … to …" for branches. */}
        <div className="topbar-group range">
          {isCommitMode ? (
            <>
              <span className="range-word" title={t("topBar.commitBeforeTitle")}>
                {t("topBar.commitBeforeLabel")}
              </span>
              <Combobox
                ariaLabel={t("topBar.baseCommit")}
                value={s.commitBase ?? ""}
                options={s.commitBaseOptions ?? []}
                onChange={(v) => s.onCommitBaseChange?.(v)}
                disabled={s.loading}
                emptyText={t("topBar.noneFound")}
              />
              <span className="crumb-sep" aria-hidden="true">
                →
              </span>
              <span className="range-word" title={t("topBar.commitAfterTitle")}>
                {t("topBar.commitAfterLabel")}
              </span>
              <Combobox
                ariaLabel={t("topBar.headCommit")}
                value={s.commitHead ?? ""}
                options={s.commitHeadOptions ?? []}
                onChange={(v) => s.onCommitHeadChange?.(v)}
                disabled={s.loading}
                emptyText={t("topBar.noneFound")}
              />
            </>
          ) : (
            <>
              <span className="range-word" title={t("topBar.fromTitle")}>
                {t("topBar.from")}
              </span>
              <span title={fromDisabledTitle(s, t)}>
                <Combobox
                  ariaLabel={t("topBar.diffFrom")}
                  value={s.from}
                  options={s.fromOptions}
                  onChange={s.onFromChange}
                  disabled={s.loading || !fromRelevant(s)}
                  rangePreview
                />
              </span>
              <span className="range-word" title={t("topBar.toTitle")}>
                {t("topBar.to")}
              </span>
              <span title={s.headIsCurrent ? undefined : t("topBar.sideUnavailableTitle")}>
                <ViewToggle
                  ariaLabel={t("topBar.diffSide")}
                  value={s.side}
                  options={sideOptions(s, t)}
                  onChange={s.onSideChange}
                  disabled={s.loading || !s.headIsCurrent}
                />
              </span>
            </>
          )}
          <button
            className={`btn btn-icon${s.loading ? " is-loading" : ""}`}
            onClick={s.onReload}
            disabled={reloadDisabled}
            title={s.loading ? t("common.loading") : t("topBar.reloadTitle")}
            aria-label={t("topBar.reload")}
            aria-busy={s.loading}
          >
            <IconRefresh />
          </button>
        </div>
      </div>
      <div className="topbar-side topbar-side-end">
        {status.review && (
          <>
            {/* Only the count: the sha and side are already on screen; what the ends resolve to is its title. */}
            <div className="topbar-readout">
              <span title={fileCountTitle(s, status, t)}>
                {t(status.fileCount === 1 ? "topBar.fileCountOne" : "topBar.fileCountOther", {
                  n: status.fileCount,
                })}
              </span>
              <DiffStatBadge stat={status.stat} title={t("topBar.diffStatTitle")} />
            </div>
            <div className="topbar-group">
              {s.onCollabModeChange && (
                <ViewToggle
                  ariaLabel={t("topBar.collabMode")}
                  value={s.collabMode ?? "agent"}
                  options={collabOptions}
                  onChange={s.onCollabModeChange}
                />
              )}
              {isTeamMode ? (
                <span
                  className="muted"
                  style={{ fontSize: "var(--text-sm)", whiteSpace: "nowrap" }}
                  title={t("topBar.teamSyncTitle")}
                >
                  {t("topBar.teamSyncBadge")}
                </span>
              ) : (
                <button
                  className="btn"
                  onClick={actions.onShowPrompts}
                  title={t("topBar.agentPromptsTitle")}
                >
                  {t("topBar.agentPrompts")}
                </button>
              )}
              <button
                className="btn"
                onClick={actions.onShowExport}
                title={t("topBar.exportTitle")}
              >
                {t("topBar.export", { count: status.openCommentCount })}
              </button>
              {/* `.btn.danger` outranks `.btn-icon` on color, so the destructive one stays red, not muted. */}
              <button
                className="btn btn-icon danger"
                onClick={actions.onReset}
                disabled={!status.canReset}
                title={t("topBar.resetReviewTitle")}
                aria-label={t("topBar.resetReview")}
              >
                <IconTrash />
              </button>
            </div>
          </>
        )}
        <button
          className="btn btn-icon"
          onClick={actions.onShowSettings}
          title={t("topBar.settingsTitle")}
          aria-label={t("topBar.settings")}
        >
          <IconSettings />
        </button>
      </div>
    </header>
  );
}
