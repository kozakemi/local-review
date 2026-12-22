import { getLocale, t } from "./i18n";

export function relativeTime(iso: string): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const secs = Math.round((Date.now() - then) / 1000);
  if (secs < 45) return t("time.justNow");
  const mins = Math.round(secs / 60);
  if (mins < 60) return t("time.minutesAgo", { n: mins });
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return t("time.hoursAgo", { n: hrs });
  const days = Math.round(hrs / 24);
  if (days < 7) return t("time.daysAgo", { n: days });
  return new Date(iso).toLocaleDateString(getLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function absoluteTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString(getLocale()) : "";
}

// updated_at moves only on a body/type edit (resolve doesn't bump it), so updatedAt > createdAt means edited.
export function wasEdited(createdAt: string, updatedAt: string): boolean {
  if (!createdAt || !updatedAt) return false;
  const c = new Date(createdAt).getTime();
  const u = new Date(updatedAt).getTime();
  if (!Number.isFinite(c) || !Number.isFinite(u)) return false;
  return u > c;
}

// Day-granular on purpose: same-day repos sort alphabetically, so "2h ago" above "5h ago" would read as a broken sort.
// Parsed as local — Date("2026-09-02") is UTC midnight, i.e. the day before west of Greenwich.
export function relativeDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return "";
  const then = new Date(y, m - 1, d);
  if (!Number.isFinite(then.getTime())) return "";
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - then.getTime()) / 86400000);
  if (days <= 0) return t("time.today");
  if (days === 1) return t("time.yesterday");
  if (days < 7) return t("time.daysAgo", { n: days });
  return then.toLocaleDateString(getLocale(), { year: "numeric", month: "short", day: "numeric" });
}
