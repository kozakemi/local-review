import { useEffect, useState } from "react";
import { api } from "../api";
import { useCollabMode } from "../collabMode";
import { useT } from "../i18n";
import { LS, getBool, setBool } from "../storage";
import { CopyButton } from "./CopyButton";
import { Markdown } from "./Markdown";
import { Modal } from "./Modal";
import { ViewToggle } from "./ViewToggle";

interface Props {
  reviewId: number;
  onClose: () => void;
}

export function ExportModal({ reviewId, onClose }: Props) {
  const t = useT();
  const collabMode = useCollabMode();
  const isTeamMode = collabMode === "team";
  const [markdown, setMarkdown] = useState("");
  const [filename, setFilename] = useState("review.md");
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"preview" | "raw">("preview");
  const [instructions, setInstructions] = useState(() => getBool(LS.exportInstructions));
  const includeInstructions = isTeamMode ? false : instructions;

  useEffect(() => {
    // `ignore` drops an out-of-order response: the instructions checkbox refires this.
    let ignore = false;
    api
      .export(reviewId, includeInstructions)
      .then((r) => {
        if (ignore) return;
        setError(null);
        setMarkdown(r.markdown);
        setFilename(r.filename);
      })
      .catch((e) => {
        if (!ignore) setError((e as Error).message);
      });
    return () => {
      ignore = true;
    };
  }, [reviewId, includeInstructions]);

  function download() {
    const blob = new Blob([markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      onClose={onClose}
      title={t("exportModal.title")}
      controls={
        <ViewToggle
          ariaLabel={t("exportModal.viewAria")}
          value={view}
          onChange={setView}
          options={[
            { value: "preview", label: t("exportModal.preview") },
            { value: "raw", label: t("exportModal.raw") },
          ]}
        />
      }
      actions={
        <>
          {isTeamMode ? (
            <span className="muted" style={{ fontSize: "var(--text-sm)", marginRight: "auto" }}>
              {t("exportModal.teamNote")}
            </span>
          ) : (
            <label
              className="checkbox"
              title={t("exportModal.agentReplyInstructionsTitle")}
            >
              <input
                type="checkbox"
                checked={instructions}
                onChange={(e) => {
                  setInstructions(e.target.checked);
                  setBool(LS.exportInstructions, e.target.checked);
                }}
              />
              {t("exportModal.agentReplyInstructions")}
            </label>
          )}
          <CopyButton
            className="btn copy-btn"
            text={markdown}
            idleLabel={t("exportModal.copyMarkdown")}
          />
          <button className="btn btn-primary" onClick={download}>
            {t("exportModal.downloadMd")}
          </button>
        </>
      }
    >
      {error ? (
        <p className="error">{error}</p>
      ) : view === "preview" ? (
        <Markdown className="markdown-body" source={markdown} softBreaks={false} />
      ) : (
        <pre className="markdown-preview">{markdown}</pre>
      )}
    </Modal>
  );
}
