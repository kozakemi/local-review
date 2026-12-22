import { type MessageKey, useT } from "../i18n";
import { absoluteTime, relativeTime } from "../time";
import type { Comment, CommentType } from "../types";
import { lineLabel } from "../types";
import { AnchorBadge } from "./AnchorBadge";
import { CommentCount } from "./CommentCount";
import { IconCheck } from "./icons";
import { Markdown } from "./Markdown";

const COMMENT_TYPE_KEYS: Record<CommentType, MessageKey> = {
  general: "comment.typeGeneral",
  bug: "comment.typeBug",
  suggestion: "comment.typeSuggestion",
  question: "comment.typeQuestion",
  nit: "comment.typeNit",
};

// The compact read-only comment, shared by the pane and the #-ref popover; never linkifies
// nested refs, so a preview can't spawn another preview.
export function CommentPreview({
  comment,
  inline = false,
  stamp,
  editing = false,
}: {
  comment: Comment;
  inline?: boolean;
  // The timestamp the pane is sorted on, so the order explains itself; empty under the file sort.
  stamp?: string;
  editing?: boolean;
}) {
  const t = useT();
  return (
    <>
      <div className="comment-meta">
        <span className="muted meta-id">#{comment.id}</span>
        <span className={`badge badge-${comment.type}`}>{t(COMMENT_TYPE_KEYS[comment.type])}</span>
        <span className="muted">{lineLabel(comment)}</span>
        <AnchorBadge comment={comment} compact />
        {comment.resolved && (
          <span className="muted meta-icon" title={t("comment.resolved")}>
            <IconCheck />
          </span>
        )}
        {(comment.replies?.length ?? 0) > 0 && <CommentCount n={comment.replies.length} label="reply" />}
        {editing && (
          <span className="comment-editing" title={t("comment.editingTitle")}>
            {t("comment.editing")}
          </span>
        )}
        {stamp && (
          <span className="muted comment-nav-time" title={absoluteTime(stamp)}>
            {relativeTime(stamp)}
          </span>
        )}
      </div>
      {comment.body ? (
        <Markdown className="comment-preview md-body" source={comment.body} inline={inline} />
      ) : (
        <div className="comment-preview">
          <em className="muted">{t("comment.empty")}</em>
        </div>
      )}
    </>
  );
}
