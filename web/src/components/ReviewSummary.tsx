import { useState } from "react";
import { useCollabMode } from "../collabMode";
import { type DraftRef, draftKey, getDraft } from "../drafts";
import { useT } from "../i18n";
import { CommentComposer } from "./CommentComposer";
import { IconChevronRight } from "./icons";
import { Markdown } from "./Markdown";

interface Props {
  summary: string;
  onSave: (summary: string) => Promise<boolean>;
  onCollapse: () => void;
}

const draft: DraftRef = { key: draftKey.summary(), target: { kind: "summary" } };

// The review's overall note: what the export leads with.
export function ReviewSummary({ summary, onSave, onCollapse }: Props) {
  const t = useT();
  const collabMode = useCollabMode();
  const [editing, setEditing] = useState(() => !!getDraft(draft.key));

  const collapse = (
    <button
      className="btn btn-icon pane-collapse"
      onClick={onCollapse}
      title={t("summary.hideCommentsPanelTitle")}
      aria-label={t("summary.hideCommentsPanel")}
      aria-expanded
    >
      <IconChevronRight />
    </button>
  );

  // The composer's `.composer` root is what the global shortcuts stand down for.
  if (editing) {
    return (
      <div className="review-summary">
        <div className="review-summary-head">
          {collapse}
          <h2>{t("summary.title")}</h2>
        </div>
        <CommentComposer
          hideType
          // No empty guard: clearing the box is how you delete the summary.
          allowEmpty
          initialBody={summary}
          draft={draft}
          submitLabel={t("common.save")}
          placeholder={t(collabMode === "team" ? "summary.placeholderTeam" : "summary.placeholder")}
          onCancel={() => setEditing(false)}
          onSubmit={async (body) => {
            const saved = await onSave(body);
            if (saved) setEditing(false);
            return saved;
          }}
        />
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="review-summary">
        <div className="review-summary-head">
          {collapse}
          <button className="link review-summary-add" onClick={() => setEditing(true)}>
            {t("summary.addSummary")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="review-summary">
      <div className="review-summary-head">
        {collapse}
        <h2>{t("summary.title")}</h2>
        <span className="spacer" />
        <button className="link" onClick={() => setEditing(true)}>
          {t("common.edit")}
        </button>
      </div>
      <Markdown className="review-summary-body md-body" source={summary} />
    </div>
  );
}
