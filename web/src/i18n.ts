import { useSyncExternalStore } from "react";
import { en, type MessageKey } from "./locales/en";
import { ja } from "./locales/ja";
import { zhCN } from "./locales/zh-CN";
import { LS, getString, setString } from "./storage";

export type { MessageKey };

export type Locale = "en" | "zh-CN" | "ja";
export type LocalePref = "auto" | Locale;

export const LOCALES: readonly Locale[] = ["en", "zh-CN", "ja"];
export const DEFAULT_LOCALE_PREF: LocalePref = "auto";

// Shown in each language's own script so a user can always find their way back.
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
  ja: "日本語",
};

export type MessageParams = Record<string, string | number>;
export type TranslateFn = (key: MessageKey, params?: MessageParams) => string;

const CATALOGS: Record<Locale, Record<MessageKey, string>> = {
  en,
  "zh-CN": zhCN,
  ja,
};

export function isLocale(v: unknown): v is Locale {
  return v === "en" || v === "zh-CN" || v === "ja";
}

export function isLocalePref(v: unknown): v is LocalePref {
  return v === "auto" || isLocale(v);
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return navigator.language ? [navigator.language] : [];
}

function matchLanguageTag(tag: string): Locale | null {
  const norm = tag.trim().toLowerCase().replace(/_/g, "-");
  if (norm === "zh" || norm.startsWith("zh-")) return "zh-CN";
  if (norm === "ja" || norm.startsWith("ja-")) return "ja";
  if (norm === "en" || norm.startsWith("en-")) return "en";
  return null;
}

export function detectLocale(languages: readonly string[] = browserLanguages()): Locale {
  for (const tag of languages) {
    const matched = matchLanguageTag(tag);
    if (matched !== null) return matched;
  }
  return "en";
}

export function resolveLocale(
  pref: LocalePref,
  languages: readonly string[] = browserLanguages()
): Locale {
  return pref === "auto" ? detectLocale(languages) : pref;
}

function readStoredPref(): LocalePref {
  const raw = getString(LS.locale);
  return isLocalePref(raw) ? raw : DEFAULT_LOCALE_PREF;
}

// External store owning <html lang>, following the same pattern as theme.ts and diffLayout.ts.
let pref: LocalePref = readStoredPref();
let current: Locale = resolveLocale(pref);
const listeners = new Set<() => void>();

function apply(next: Locale): void {
  current = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
  }
  for (const l of listeners) l();
}
apply(current);

if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    if (pref === "auto") {
      const next = resolveLocale(pref);
      if (next !== current) apply(next);
    }
  });
}

export function getLocalePref(): LocalePref {
  return pref;
}

export function setLocalePref(next: LocalePref): void {
  const resolved = resolveLocale(next);
  if (next === pref && resolved === current) return;
  pref = next;
  setString(LS.locale, next);
  apply(resolved);
}

export function getLocale(): Locale {
  return current;
}

// Re-reads localStorage and navigator without writing to storage (for test setup/teardown).
export function reloadLocale(): void {
  const nextPref = readStoredPref();
  const nextLocale = resolveLocale(nextPref);
  const changed = nextPref !== pref || nextLocale !== current;
  pref = nextPref;
  current = nextLocale;
  if (typeof document !== "undefined") {
    document.documentElement.lang = nextLocale;
  }
  if (changed) {
    for (const l of listeners) l();
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLocalePref(): LocalePref {
  return useSyncExternalStore(subscribe, getLocalePref);
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale);
}

function formatMessage(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const template = CATALOGS[locale][key] ?? en[key] ?? key;
  return formatMessage(template, params);
}

export function t(key: MessageKey, params?: MessageParams): string {
  return translate(current, key, params);
}

// Stable per-locale translator references so React Compiler and React.memo see a constant
// identity until the active locale actually changes.
const TRANSLATORS: Record<Locale, TranslateFn> = {
  en: (key, params) => translate("en", key, params),
  "zh-CN": (key, params) => translate("zh-CN", key, params),
  ja: (key, params) => translate("ja", key, params),
};

export function useT(): TranslateFn {
  const locale = useLocale();
  return TRANSLATORS[locale];
}
