import { useSyncExternalStore } from "react";
import { api } from "./api";
import { LS, getString, setString } from "./storage";

export type CollabMode = "agent" | "team";

function parseCollabMode(raw: string): CollabMode {
  return raw === "team" ? "team" : "agent";
}

let current: CollabMode = parseCollabMode(getString(LS.collabMode));
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

export function getCollabMode(): CollabMode {
  return current;
}

export function setCollabMode(next: CollabMode): void {
  if (next === current) return;
  current = next;
  setString(LS.collabMode, next);
  notify();
  api.setCollabMode(next).catch(() => {});
}

// Re-reads localStorage without calling the backend (for test setup/teardown).
export function reloadCollabMode(): void {
  const next = parseCollabMode(getString(LS.collabMode));
  if (next === current) return;
  current = next;
  notify();
}

// Initial sync on app load: if localStorage already has "team", push it to the backend;
// otherwise read the backend's persisted mode so both sides agree.
export function syncCollabMode(): void {
  if (current === "team") {
    api.setCollabMode("team").catch(() => {});
    return;
  }
  api
    .getCollabMode()
    .then((r) => {
      const next = parseCollabMode(r.mode);
      if (next !== current) {
        current = next;
        setString(LS.collabMode, next);
        notify();
      }
    })
    .catch(() => {});
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useCollabMode(): CollabMode {
  return useSyncExternalStore(subscribe, getCollabMode);
}
