import { describe, expect, it } from "vitest";
import { setLocalePref } from "./i18n";
import { absoluteTime, relativeDay, relativeTime } from "./time";

// The date the repo picker's order rests on, formatted the way it's ordered: by day.
const dayOffset = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("relativeDay", () => {
  // Load-bearing: a YYYY-MM-DD string goes through Date() as *UTC* midnight, which
  // is the previous local day anywhere west of Greenwich — so today's own date would
  // read "yesterday" for most of the Americas. relativeDay parses the parts as local.
  it("calls today's date today, in the local timezone", () => {
    expect(relativeDay(dayOffset(0))).toBe("today");
  });

  it("names the recent days", () => {
    expect(relativeDay(dayOffset(1))).toBe("yesterday");
    expect(relativeDay(dayOffset(3))).toBe("3d ago");
    expect(relativeDay(dayOffset(6))).toBe("6d ago");
  });

  // Past a week the count stops being readable, so it falls back to the date itself.
  it("falls back to an absolute date beyond a week", () => {
    const out = relativeDay("2024-03-04");
    expect(out).not.toMatch(/ago|today|yesterday/);
    expect(out).toContain("2024");
  });

  // An undated repo (or a value the server couldn't produce) must render as no hint
  // at all, not "Invalid Date".
  it("returns nothing for a missing or unparseable date", () => {
    for (const bad of ["", "not-a-date", "2024", "2024-03"]) {
      expect(relativeDay(bad)).toBe("");
    }
  });

  it("formats absolute dates using the active locale", () => {
    setLocalePref("ja");
    const jaDate = relativeDay("2024-03-04");
    expect(jaDate).toContain("2024");
    setLocalePref("en");
    const enDate = relativeDay("2024-03-04");
    expect(enDate).toContain("2024");
    expect(jaDate).not.toBe(enDate);
  });
});

describe("relativeTime / absoluteTime", () => {
  it("formats recent timestamps", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 5_000).toISOString())).toBe("just now");
    expect(relativeTime(new Date(now - 5 * 60_000).toISOString())).toBe("5m ago");
    expect(relativeTime(new Date(now - 3 * 3600_000).toISOString())).toBe("3h ago");
    expect(relativeTime(new Date(now - 2 * 86400_000).toISOString())).toBe("2d ago");
  });

  it("formats absoluteTime with the active locale", () => {
    const iso = "2024-03-04T12:30:00.000Z";
    expect(absoluteTime(iso)).toContain("2024");
    expect(absoluteTime("")).toBe("");
  });
});
