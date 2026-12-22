import { useT } from "../i18n";
import type { Comment } from "../types";
import { Chevron } from "./Chevron";

function origLabel(c: Comment): string {
  const lines = c.endLine > c.startLine ? `L${c.startLine}–${c.endLine}` : `L${c.startLine}`;
  // A rename-followed move shows the original path too.
  return c.currentFilePath ? `${c.filePath}:${lines}` : lines;
}

interface Props {
  comment: Comment;
  compact?: boolean;
  // When provided, the "outdated" badge becomes a toggle for the original-code snippet.
  onToggle?: () => void;
  expanded?: boolean;
}

export function AnchorBadge({ comment, compact = false, onToggle, expanded = false }: Props) {
  const t = useT();
  if (comment.anchorStatus === "moved") {
    const origin = origLabel(comment);
    return (
      <>
        <span className="badge badge-moved" title={t("comment.movedTitle", { origin })}>
          {t("comment.moved")}
        </span>
        {!compact && <span className="muted">{t("comment.movedWas", { origin })}</span>}
      </>
    );
  }
  if (comment.anchorStatus === "outdated") {
    if (onToggle) {
      return (
        <button
          className="badge badge-outdated badge-toggle"
          onClick={onToggle}
          aria-expanded={expanded}
          title={expanded ? t("comment.hideOriginalCode") : t("comment.showOriginalCode")}
        >
          {t("comment.outdated")}
          <Chevron open={expanded} size={8} />
        </button>
      );
    }
    return (
      <span className="badge badge-outdated" title={t("comment.outdatedTitle")}>
        {t("comment.outdated")}
      </span>
    );
  }
  return null;
}
