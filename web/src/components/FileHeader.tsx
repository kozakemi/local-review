import type { DiffStat } from "../diffStats";
import type { Layout } from "../diffRows";
import { type MessageKey, useT } from "../i18n";
import type { FileStatus } from "../types";
import { Chevron } from "./Chevron";
import { CommentCount } from "./CommentCount";
import { CopyButton } from "./CopyButton";
import { DiffStatBadge } from "./DiffStatBadge";
import { ViewToggle } from "./ViewToggle";

const FILE_STATUS_KEYS: Record<FileStatus, MessageKey> = {
  added: "fileHeader.statusAdded",
  modified: "fileHeader.statusModified",
  deleted: "fileHeader.statusDeleted",
  renamed: "fileHeader.statusRenamed",
  unchanged: "fileHeader.statusUnchanged",
};

interface Props {
  status: FileStatus;
  path: string;
  stat: DiffStat;
  generated: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  openCount: number;
  reviewed: boolean;
  onToggleReviewed: (reviewed: boolean) => void;
  svg: boolean;
  svgAsImage: boolean;
  onSvgAsImage: (asImage: boolean) => void;
  markdown: boolean;
  mdRendered: boolean;
  onMdRendered: (rendered: boolean) => void;
  showModeToggle: boolean;
  mode: "changed" | "full";
  onSwitchMode: (mode: "changed" | "full") => void;
  showLayoutToggle: boolean;
  layout: Layout;
  onLayout: (layout: Layout) => void;
}

// The file card's header row: collapse, status + path, counts, reviewed checkbox, and the view toggles.
export function FileHeader({
  status,
  path,
  stat,
  generated,
  collapsed,
  onToggleCollapsed,
  openCount,
  reviewed,
  onToggleReviewed,
  svg,
  svgAsImage,
  onSvgAsImage,
  markdown,
  mdRendered,
  onMdRendered,
  showModeToggle,
  mode,
  onSwitchMode,
  showLayoutToggle,
  layout,
  onLayout,
}: Props) {
  const t = useT();
  const toggleLabel = collapsed ? t("fileHeader.expandFile") : t("fileHeader.collapseFile");
  return (
    <div className="file-header">
      <button
        className="file-toggle"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        <Chevron open={!collapsed} />
      </button>
      <span className={`status status-${status}`}>{t(FILE_STATUS_KEYS[status])}</span>
      <span className="file-path" title={path}>
        {path}
      </span>
      <CopyButton
        icon
        className="btn-icon copy-icon"
        idleLabel={t("fileHeader.copyPath")}
        title={t("fileHeader.copyPathTitle")}
        text={path}
      />
      {generated && (
        <span className="gen-badge" title={t("fileHeader.generatedTitle")}>
          {t("fileHeader.generated")}
        </span>
      )}
      <DiffStatBadge stat={stat} />
      {openCount > 0 && <CommentCount n={openCount} />}
      <label className="viewed-check" title={t("fileHeader.markAsReviewed")}>
        <input type="checkbox" checked={reviewed} onChange={(e) => onToggleReviewed(e.target.checked)} />
        {t("fileHeader.reviewed")}
      </label>
      {svg && (
        <ViewToggle
          ariaLabel={t("fileHeader.svgView")}
          value={svgAsImage ? "image" : "text"}
          onChange={(v) => onSvgAsImage(v === "image")}
          options={[
            { value: "text", label: t("fileHeader.svgText") },
            { value: "image", label: t("fileHeader.svgImage") },
          ]}
        />
      )}
      {markdown && (
        <ViewToggle
          ariaLabel={t("fileHeader.markdownView")}
          value={mdRendered ? "rendered" : "code"}
          onChange={(v) => onMdRendered(v === "rendered")}
          options={[
            { value: "code", label: t("fileHeader.markdownCode") },
            { value: "rendered", label: t("fileHeader.markdownRendered") },
          ]}
        />
      )}
      {showLayoutToggle && (
        <ViewToggle
          ariaLabel={t("fileHeader.diffLayout")}
          value={layout}
          onChange={onLayout}
          options={[
            { value: "unified", label: t("fileHeader.layoutUnified") },
            {
              value: "split",
              label: t("fileHeader.layoutSplit"),
              disabled: mode === "full",
              title: mode === "full" ? t("fileHeader.splitDisabledFull") : undefined,
            },
          ]}
        />
      )}
      {showModeToggle && (
        <ViewToggle
          ariaLabel={t("fileHeader.diffView")}
          value={mode}
          onChange={onSwitchMode}
          options={[
            { value: "changed", label: t("fileHeader.modeChanged") },
            { value: "full", label: t("fileHeader.modeFull") },
          ]}
        />
      )}
    </div>
  );
}
