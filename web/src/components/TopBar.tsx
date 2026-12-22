import { useT, type TranslateFn } from "../i18n";
import { Combobox, type ComboOption } from "./Combobox";
import { DiffStatBadge } from "./DiffStatBadge";
import { IconRefresh, IconSettings, IconTrash } from "./icons";
import { ViewToggle } from "./ViewToggle";
import type { DiffStat } from "../diffStats";
import type { Review, Side } from "../types";

// Repo/head/base pickers + the diff-view controls + reload.
export interface Selection {
  repo: string;
  repoOptions: ComboOption[];
  onRepoChange: (v: string) => void;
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
      </div>
      {/* The selection wraps as one cluster, so a narrow window folds it onto its own line. */}
      <div className="topbar-center">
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
          <Combobox
            ariaLabel={t("topBar.headBranch")}
            value={s.head}
            options={s.headOptions}
            onChange={s.onHeadChange}
            disabled={s.loading}
          />
          <span className="crumb-sep" aria-hidden="true">
            →
          </span>
          <Combobox
            ariaLabel={t("topBar.baseBranch")}
            value={s.base}
            options={s.baseOptions}
            onChange={s.onBaseChange}
            disabled={s.loading || !s.baseRelevant}
          />
        </div>
        {/* The range as a phrase, "from … to …": neither knob names a ref, so it sits apart from the crumbs. */}
        <div className="topbar-group range">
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
          <button
            className={`btn btn-icon${s.loading ? " is-loading" : ""}`}
            onClick={s.onReload}
            disabled={s.loading || !s.repo || !s.head}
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
              <button
                className="btn"
                onClick={actions.onShowPrompts}
                title={t("topBar.agentPromptsTitle")}
              >
                {t("topBar.agentPrompts")}
              </button>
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
