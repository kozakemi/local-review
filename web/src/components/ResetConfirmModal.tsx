import { useT } from "../i18n";
import { Modal } from "./Modal";

interface Props {
  commentCount: number;
  reviewedCount: number;
  hasSummary: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

// Confirms the destructive Reset.
export function ResetConfirmModal({
  commentCount,
  reviewedCount,
  hasSummary,
  onCancel,
  onConfirm,
}: Props) {
  const t = useT();
  const comments = t(commentCount === 1 ? "resetConfirm.commentsOne" : "resetConfirm.commentsOther", {
    n: commentCount,
  });
  const files = t(
    reviewedCount === 1 ? "resetConfirm.reviewedFilesOne" : "resetConfirm.reviewedFilesOther",
    { n: reviewedCount }
  );
  return (
    <Modal onClose={onCancel} title={t("resetConfirm.title")} close="none" className="modal-sm">
      <div className="confirm-body">
        <p>
          {t(hasSummary ? "resetConfirm.bodyWithSummary" : "resetConfirm.body", {
            comments,
            files,
          })}
        </p>
      </div>
      <div className="confirm-actions">
        <button className="btn" data-autofocus onClick={onCancel}>
          {t("common.cancel")}
        </button>
        <button className="btn danger" onClick={onConfirm}>
          {t("resetConfirm.confirm")}
        </button>
      </div>
    </Modal>
  );
}
