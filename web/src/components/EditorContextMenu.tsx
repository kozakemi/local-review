import { useEffect } from "react";
import { createPortal } from "react-dom";
import { EDITORS, ensureEditorSettingsLoaded, useEditorSettings } from "../editors";
import { useT } from "../i18n";

export interface ContextMenuState {
  x: number;
  y: number;
  line: number;
}

interface Props {
  menu: ContextMenuState;
  path: string;
  onPick: (editorId: string) => void;
  onClose: () => void;
}

const MENU_WIDTH = 220;
const MENU_ITEM_H = 30;
const MENU_BASE_H = 44;

export function EditorContextMenu({ menu, path, onPick, onClose }: Props) {
  const t = useT();
  const settings = useEditorSettings();

  useEffect(() => {
    ensureEditorSettingsLoaded();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = () => onClose();
    const onScroll = () => onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);

  const enabledSet = new Set(settings.enabled);
  const visible = EDITORS.filter((ed) => enabledSet.has(ed.id));
  const estHeight = MENU_BASE_H + Math.max(visible.length, 1) * MENU_ITEM_H;

  // Position tightly next to the cursor (clamped inside the viewport).
  const left = Math.min(Math.max(4, menu.x + 2), Math.max(4, window.innerWidth - MENU_WIDTH - 4));
  const top = Math.min(Math.max(4, menu.y + 2), Math.max(4, window.innerHeight - estHeight - 4));

  // Render via portal to escape `.file-body`'s `content-visibility: auto` containing block,
  // which otherwise offsets `position: fixed` away from the mouse pointer.
  return createPortal(
    <div
      className="context-menu"
      role="menu"
      style={{ left, top }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="context-menu-head" title={`${path}:${menu.line}`}>
        {t("editor.openAtLine", { line: menu.line })}
      </div>
      {visible.length === 0 ? (
        <div className="context-menu-empty">{t("editor.noneEnabled")}</div>
      ) : (
        visible.map((ed) => (
          <button
            key={ed.id}
            role="menuitem"
            className="context-menu-item"
            onClick={() => {
              onPick(ed.id);
              onClose();
            }}
          >
            {t("editor.openIn", { editor: ed.label })}
          </button>
        ))
      )}
    </div>,
    document.body
  );
}
