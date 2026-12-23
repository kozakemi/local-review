import { useCollabMode } from "../collabMode";
import type { CommentFilter, StatusFilter, TypeFilter } from "../commentFilter";
import {
  ANY,
  NO_FILTER,
  STATUS_FILTERS,
  TYPE_FILTERS,
  isFiltered,
  queryNeedle,
} from "../commentFilter";
import type { CommentSort } from "../commentSort";
import { COMMENT_SORTS, sortTimestamp } from "../commentSort";
import { turnOf } from "../commentTurn";
import { type FileDraft, useEditedCommentIds } from "../drafts";
import { type MessageKey, useT } from "../i18n";
import type { Comment, CommentType } from "../types";
import { effectivePath } from "../types";
import { Combobox } from "./Combobox";
import { CommentPreview } from "./CommentPreview";
import { DraftList } from "./DraftList";
import { HighlightMatch } from "./HighlightMatch";
import { IconX } from "./icons";
import { SearchInput } from "./SearchInput";

const SORT_KEYS: Record<CommentSort, MessageKey> = {
  file: "commentsPanel.sortFile",
  started: "commentsPanel.sortStarted",
  activity: "commentsPanel.sortActivity",
};

const STATUS_KEYS: Record<StatusFilter, MessageKey> = {
  [ANY]: "commentsPanel.statusAny",
  open: "commentsPanel.statusOpen",
  resolved: "commentsPanel.statusResolved",
  outdated: "commentsPanel.statusOutdated",
  "awaiting-you": "commentsPanel.statusAwaitingYou",
  "awaiting-them": "commentsPanel.statusAwaitingAgent",
};

const TYPE_KEYS: Record<CommentType, MessageKey> = {
  general: "comment.typeGeneral",
  bug: "comment.typeBug",
  suggestion: "comment.typeSuggestion",
  question: "comment.typeQuestion",
  nit: "comment.typeNit",
};

interface Props {
  // Already filtered and sorted — the same list the n/p shortcuts step through.
  comments: Comment[];
  total: number;
  // Over the whole review, not the filtered list, so narrowing can't read as "nothing left to do".
  awaitingYou: number;
  sort: CommentSort;
  onSortChange: (sort: CommentSort) => void;
  filter: CommentFilter;
  onFilterChange: (filter: CommentFilter) => void;
  authors: string[];
  onJump: (id: number) => void;
  onJumpToDraft: (draft: FileDraft) => void;
  // The file list's order, which the drafts follow; the comments come already sorted.
  fileOrder: string[];
  onDelete: (id: number) => void;
}

// `comments` arrives sorted with each file's comments contiguous, so the groups are runs of one path.
function fileRuns(comments: Comment[]): { path: string; items: Comment[] }[] {
  const runs: { path: string; items: Comment[] }[] = [];
  for (const c of comments) {
    const path = effectivePath(c);
    const last = runs[runs.length - 1];
    if (last && last.path === path) last.items.push(c);
    else runs.push({ path, items: [c] });
  }
  return runs;
}

export function CommentsPanel({
  comments,
  total,
  awaitingYou,
  sort,
  onSortChange,
  filter,
  onFilterChange,
  authors,
  onJump,
  onJumpToDraft,
  fileOrder,
  onDelete,
}: Props) {
  const t = useT();
  const collabMode = useCollabMode();
  const edited = useEditedCommentIds();
  const narrowed = isFiltered(filter);
  const needle = queryNeedle(filter.query);
  // A filtered-on author whose last thread went away keeps its option, or the picker sits blank while hiding everything.
  const authorOptions =
    filter.author === ANY || authors.includes(filter.author) ? authors : [...authors, filter.author];
  const awaitingFilter = filter.status === "awaiting-you";
  const sortOptions = COMMENT_SORTS.map((o) => ({ value: o.value, label: t(SORT_KEYS[o.value]) }));
  const statusOptions = STATUS_FILTERS.map((o) => ({
    value: o.value,
    label:
      o.value === "awaiting-them" && collabMode === "team"
        ? t("commentsPanel.statusAwaitingTeam")
        : t(STATUS_KEYS[o.value]),
  }));
  const typeOptions = TYPE_FILTERS.map((o) => ({
    value: o.value,
    label: o.value === ANY ? t("commentsPanel.typeAny") : t(TYPE_KEYS[o.value]),
  }));
  return (
    <div className="comments-panel">
      <DraftList fileOrder={fileOrder} onJump={onJumpToDraft} />
      <div className="comments-panel-header">
        <div className="comments-title">
          <h2>
            {t("commentsPanel.title")}{" "}
            <span className="muted">
              ({narrowed ? t("commentsPanel.filteredCount", { shown: comments.length, total }) : total})
            </span>
          </h2>
          {/* Stays while its filter is on, even at zero, or answering the last thread strands you with the toggle gone. */}
          {(awaitingYou > 0 || awaitingFilter) && (
            <button
              className="awaiting-toggle"
              aria-pressed={awaitingFilter}
              title={t("commentsPanel.awaitingYouTitle")}
              onClick={() =>
                onFilterChange({ ...filter, status: awaitingFilter ? ANY : "awaiting-you" })
              }
            >
              {t("commentsPanel.awaitingYou", { count: awaitingYou })}
            </button>
          )}
        </div>
        {total > 0 && (
          <Combobox
            ariaLabel={t("commentsPanel.sortAriaLabel")}
            value={sort}
            options={sortOptions}
            onChange={(v) => onSortChange(v as CommentSort)}
            floating
          />
        )}
      </div>
      {total > 0 && (
        <div className="comments-search-row">
          <SearchInput
            value={filter.query}
            onChange={(query) => onFilterChange({ ...filter, query })}
            ariaLabel={t("commentsPanel.searchAriaLabel")}
            placeholder={t("commentsPanel.searchPlaceholder")}
          />
        </div>
      )}
      {total > 0 && (
        <div className="comments-filter">
          <Combobox
            ariaLabel={t("commentsPanel.filterStatusAria")}
            value={filter.status}
            options={statusOptions}
            onChange={(v) => onFilterChange({ ...filter, status: v as CommentFilter["status"] })}
            floating
          />
          <Combobox
            ariaLabel={t("commentsPanel.filterTypeAria")}
            value={filter.type}
            options={typeOptions}
            onChange={(v) => onFilterChange({ ...filter, type: v as TypeFilter })}
            floating
          />
          {authorOptions.length > 1 && (
            <Combobox
              ariaLabel={t("commentsPanel.filterAuthorAria")}
              value={filter.author}
              options={[
                { value: ANY, label: t("commentsPanel.authorAny") },
                ...authorOptions.map((a) => ({ value: a, label: a })),
              ]}
              onChange={(v) => onFilterChange({ ...filter, author: v })}
              floating
            />
          )}
          {narrowed && (
            <button className="filter-clear" onClick={() => onFilterChange(NO_FILTER)}>
              {t("common.clear")}
            </button>
          )}
        </div>
      )}
      {total === 0 && <p className="muted">{t("commentsPanel.empty")}</p>}
      {total > 0 && comments.length === 0 && (
        <p className="muted">{t("commentsPanel.noMatches")}</p>
      )}
      {fileRuns(comments).map((run) => (
        <div key={run.path} className="comment-file-group">
          <div className="comment-file-name" title={run.path}>
            <span dir="ltr">
              <HighlightMatch text={run.path} needle={needle} />
            </span>
          </div>
          {run.items.map((c) => (
            // a <button> can't nest in another, so the delete button is a sibling
            <div key={c.id} className="comment-nav-item">
              <button
                className={`comment-nav${c.resolved ? " comment-nav-resolved" : ""}${
                  c.anchorStatus === "outdated" ? " comment-nav-outdated" : ""
                }${turnOf(c) === "you" ? " comment-nav-awaiting" : ""}${
                  edited.has(c.id) ? " comment-nav-editing" : ""
                }`}
                onClick={() => onJump(c.id)}
              >
                <CommentPreview
                  comment={c}
                  inline
                  stamp={sortTimestamp(c, sort)}
                  editing={edited.has(c.id)}
                />
              </button>
              <button
                className="comment-nav-delete"
                title={t("commentsPanel.deleteComment")}
                aria-label={t("commentsPanel.deleteComment")}
                onClick={() => onDelete(c.id)}
              >
                <IconX />
              </button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
