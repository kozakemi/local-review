import { useSyncExternalStore } from "react";
import { api } from "./api";

export interface EditorInfo {
  id: string;
  label: string;
  placeholder: string;
}

export const EDITORS: EditorInfo[] = [
  { id: "vscode", label: "VS Code", placeholder: "code / C:\\...\\Code.exe" },
  { id: "cursor", label: "Cursor", placeholder: "cursor / C:\\...\\Cursor.exe" },
  { id: "trae", label: "Trae", placeholder: "trae / C:\\...\\Trae.exe" },
  {
    id: "antigravity",
    label: "Antigravity IDE",
    placeholder: "antigravity / C:\\...\\Antigravity.exe",
  },
  { id: "windsurf", label: "Windsurf", placeholder: "windsurf / C:\\...\\Windsurf.exe" },
  { id: "zed", label: "Zed", placeholder: "zed / C:\\...\\Zed.exe" },
];

export const DEFAULT_ENABLED_EDITORS = ["vscode", "cursor", "trae", "antigravity"];

export interface EditorSettings {
  paths: Record<string, string>;
  enabled: string[];
}

let state: EditorSettings = {
  paths: {},
  enabled: DEFAULT_ENABLED_EDITORS,
};
let loaded = false;
const listeners = new Set<() => void>();

function notify() {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getEditorSettings(): EditorSettings {
  return state;
}

export function ensureEditorSettingsLoaded(): void {
  if (loaded) return;
  loaded = true;
  api
    .getEditorPaths()
    .then((r) => {
      state = {
        paths: r.paths ?? {},
        enabled: r.enabled ?? DEFAULT_ENABLED_EDITORS,
      };
      notify();
    })
    .catch(() => {
      loaded = false;
    });
}

export function saveEditorSettings(next: EditorSettings): Promise<EditorSettings> {
  state = next;
  notify();
  return api.setEditorPaths(next.paths, next.enabled).then((r) => {
    state = {
      paths: r.paths ?? {},
      enabled: r.enabled ?? next.enabled,
    };
    notify();
    return state;
  });
}

export function useEditorSettings(): EditorSettings {
  return useSyncExternalStore(subscribe, getEditorSettings);
}
