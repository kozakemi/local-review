import { useT } from "../i18n";
import { absoluteTime, relativeTime, wasEdited } from "../time";

export function MetaTimestamps({
  author,
  createdAt,
  updatedAt,
}: {
  author: string;
  createdAt: string;
  updatedAt: string;
}) {
  const t = useT();
  return (
    <>
      <span className="meta-author">{author}</span>
      {createdAt && (
        <span className="muted" title={absoluteTime(createdAt)}>
          {relativeTime(createdAt)}
        </span>
      )}
      {wasEdited(createdAt, updatedAt) && (
        <span className="muted" title={t("comment.editedTitle", { time: absoluteTime(updatedAt) })}>
          {t("comment.edited")}
        </span>
      )}
    </>
  );
}
