import { afterEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { getCollabMode, reloadCollabMode, setCollabMode, syncCollabMode } from "./collabMode";
import { LS } from "./storage";

vi.mock("./api", () => ({
  api: {
    getCollabMode: vi.fn().mockResolvedValue({ mode: "agent" }),
    setCollabMode: vi.fn().mockResolvedValue({ mode: "agent" }),
  },
}));

afterEach(() => {
  localStorage.clear();
  reloadCollabMode();
  vi.clearAllMocks();
});

test("defaults to agent mode", () => {
  localStorage.clear();
  reloadCollabMode();
  expect(getCollabMode()).toBe("agent");
});

test("persists team mode, notifies backend, and restores on reload", () => {
  setCollabMode("team");
  expect(getCollabMode()).toBe("team");
  expect(localStorage.getItem(LS.collabMode)).toBe("team");
  expect(api.setCollabMode).toHaveBeenCalledWith("team");

  // Invalid stored values fall back to agent.
  localStorage.setItem(LS.collabMode, "bogus");
  reloadCollabMode();
  expect(getCollabMode()).toBe("agent");

  localStorage.setItem(LS.collabMode, "team");
  reloadCollabMode();
  expect(getCollabMode()).toBe("team");
});

test("syncCollabMode pushes stored team mode or pulls backend mode", async () => {
  localStorage.setItem(LS.collabMode, "team");
  reloadCollabMode();
  syncCollabMode();
  expect(api.setCollabMode).toHaveBeenCalledWith("team");

  vi.clearAllMocks();
  localStorage.clear();
  reloadCollabMode();
  vi.mocked(api.getCollabMode).mockResolvedValueOnce({ mode: "team" });
  syncCollabMode();
  await Promise.resolve();
  expect(api.getCollabMode).toHaveBeenCalledOnce();
  expect(getCollabMode()).toBe("team");
  expect(localStorage.getItem(LS.collabMode)).toBe("team");
});
