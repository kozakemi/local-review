import type { MouseEvent as ReactMouseEvent } from "react";

import { useT } from "../i18n";
import { IconChevronLeft, IconChevronRight, IconX } from "./icons";

interface Props {
  term: string;
  count: number;
  index: number;
  // The origin file shows changed lines only, so matches elsewhere in it aren't rendered.
  changedOnly: boolean;
  onNext: () => void;
  onPrev: () => void;
  onShowFullFile: () => void;
  onClear: () => void;
}

// A press would collapse the text selection, and an empty selection dismisses the highlight these act on.
const keepSelection = (e: ReactMouseEvent) => e.preventDefault();

export function FindBar({
  term,
  count,
  index,
  changedOnly,
  onNext,
  onPrev,
  onShowFullFile,
  onClear,
}: Props) {
  const t = useT();
  return (
    <div className="find-bar">
      <span className="find-term" title={term}>
        {term}
      </span>
      <span className="find-count" role="status">
        {count === 0 ? t("common.noMatches") : t("findBar.matchOf", { current: index + 1, total: count })}
      </span>
      <button
        className="btn btn-icon"
        onMouseDown={keepSelection}
        onClick={onPrev}
        disabled={count === 0}
        title={t("findBar.prevMatchTitle")}
        aria-label={t("findBar.prevMatch")}
      >
        <IconChevronLeft />
      </button>
      <button
        className="btn btn-icon"
        onMouseDown={keepSelection}
        onClick={onNext}
        disabled={count === 0}
        title={t("findBar.nextMatchTitle")}
        aria-label={t("findBar.nextMatch")}
      >
        <IconChevronRight />
      </button>
      {changedOnly && (
        <button
          className="btn"
          onMouseDown={keepSelection}
          onClick={onShowFullFile}
          title={t("findBar.searchFullFileTitle")}
        >
          {t("findBar.searchFullFile")}
        </button>
      )}
      <span className="spacer" />
      <button
        className="btn btn-icon"
        onMouseDown={keepSelection}
        onClick={onClear}
        title={t("findBar.clearTitle")}
        aria-label={t("findBar.clearHighlight")}
      >
        <IconX />
      </button>
    </div>
  );
}
