import { useState, type ReactNode } from "react";
import { api } from "../api";
import { useT } from "../i18n";
import type { Comment, CommentType, FileDiff, Side } from "../types";
import { FileComments } from "./FileComments";

// One side of the pair. The blob can 404 (a comment outliving a renamed image); callers key it
// on src + file status, so a view-axis toggle or the file reappearing retries the load.
function ImageSide({
  label,
  src,
  alt,
  absent,
}: {
  label: string;
  src: string;
  alt: string;
  absent: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="image-side">
      <figcaption>{label}</figcaption>
      {failed ? (
        <div className="binary-note">{absent}</div>
      ) : (
        <img src={src} alt={alt} onError={() => setFailed(true)} />
      )}
    </figure>
  );
}

interface Props {
  file: FileDiff;
  repo: string;
  headRef: string;
  baseRef: string;
  side: Side;
  asImage: boolean;
  comments: Comment[];
  renderThread: (c: Comment) => ReactNode;
  onSubmitFileComment: (body: string, type: CommentType) => Promise<boolean>;
}

// The media view of a file: a before/after image pair when previewable, plus file-level comments.
export function MediaView({
  file,
  repo,
  headRef,
  baseRef,
  side,
  asImage,
  comments,
  renderThread,
  onSubmitFileComment,
}: Props) {
  const t = useT();
  const showBefore = file.status !== "added" && file.oldPath && baseRef;
  const showAfter = file.status !== "deleted" && file.newPath;
  const beforeSrc = api.blobURL(repo, file.oldPath, baseRef);
  const afterSrc = api.blobURL(repo, file.newPath, headRef, side);
  const afterSide =
    side === "index" ? t("diff.sideIndex") : side === "worktree" ? t("diff.sideWorkingTree") : headRef;
  return (
    <div className="media-body">
      {asImage ? (
        <div className="image-diff">
          {showBefore && (
            <ImageSide
              key={`${file.status}:${beforeSrc}`}
              label={t("media.before")}
              src={beforeSrc}
              alt={t("media.altBefore", { path: file.oldPath })}
              absent={t("media.absentBase")}
            />
          )}
          {showAfter && (
            <ImageSide
              key={`${file.status}:${afterSrc}`}
              label={t("media.after")}
              src={afterSrc}
              alt={t("media.altAfter", { path: file.newPath })}
              absent={t("media.absentAfter", { side: afterSide })}
            />
          )}
        </div>
      ) : (
        <div className="binary-note">{t("media.binaryNoPreview")}</div>
      )}
      <FileComments
        path={file.newPath || file.oldPath}
        comments={comments}
        renderThread={renderThread}
        onSubmit={onSubmitFileComment}
      />
    </div>
  );
}
