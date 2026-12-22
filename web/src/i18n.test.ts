import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  detectLocale,
  getLocale,
  getLocalePref,
  reloadLocale,
  resolveLocale,
  setLocalePref,
  t,
  useLocale,
  useLocalePref,
  useT,
} from "./i18n";
import { LS } from "./storage";

function setNavigatorLanguages(languages: readonly string[], language = languages[0] ?? "") {
  Object.defineProperty(navigator, "languages", { value: languages, configurable: true });
  Object.defineProperty(navigator, "language", { value: language, configurable: true });
}

describe("detectLocale / resolveLocale", () => {
  it("maps zh prefixes to zh-CN", () => {
    expect(detectLocale(["zh"])).toBe("zh-CN");
    expect(detectLocale(["zh-CN"])).toBe("zh-CN");
    expect(detectLocale(["zh-Hans"])).toBe("zh-CN");
    expect(detectLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(detectLocale(["zh_TW"])).toBe("zh-CN");
  });

  it("maps ja prefixes to ja", () => {
    expect(detectLocale(["ja"])).toBe("ja");
    expect(detectLocale(["ja-JP"])).toBe("ja");
  });

  it("maps en prefixes to en and respects preference order", () => {
    expect(detectLocale(["en"])).toBe("en");
    expect(detectLocale(["en-US", "ja-JP"])).toBe("en");
    expect(detectLocale(["fr-FR", "ja-JP"])).toBe("ja");
    expect(detectLocale(["de-DE", "zh-Hans"])).toBe("zh-CN");
  });

  it("falls back to en for unknown or empty language lists", () => {
    expect(detectLocale(["fr-FR", "de-DE"])).toBe("en");
    expect(detectLocale([])).toBe("en");
  });

  it("resolveLocale honours explicit locale over browser languages", () => {
    expect(resolveLocale("ja", ["en-US"])).toBe("ja");
    expect(resolveLocale("en", ["zh-CN"])).toBe("en");
    expect(resolveLocale("auto", ["zh-Hans"])).toBe("zh-CN");
  });
});

describe("locale store and persistence", () => {
  it("defaults to auto and detects from navigator.languages", () => {
    setNavigatorLanguages(["zh-CN", "en-US"]);
    reloadLocale();
    expect(getLocalePref()).toBe("auto");
    expect(getLocale()).toBe("zh-CN");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("falls back to navigator.language when navigator.languages is empty", () => {
    setNavigatorLanguages([], "ja-JP");
    reloadLocale();
    expect(getLocale()).toBe("ja");
    expect(document.documentElement.lang).toBe("ja");
  });

  it("persists manual override in lr.locale and updates document.documentElement.lang", () => {
    setLocalePref("ja");
    expect(getLocalePref()).toBe("ja");
    expect(getLocale()).toBe("ja");
    expect(localStorage.getItem(LS.locale)).toBe("ja");
    expect(document.documentElement.lang).toBe("ja");

    setLocalePref("zh-CN");
    expect(getLocalePref()).toBe("zh-CN");
    expect(getLocale()).toBe("zh-CN");
    expect(localStorage.getItem(LS.locale)).toBe("zh-CN");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("falls back to auto when localStorage holds an invalid value", () => {
    localStorage.setItem(LS.locale, "fr-FR");
    setNavigatorLanguages(["ja-JP"]);
    reloadLocale();
    expect(getLocalePref()).toBe("auto");
    expect(getLocale()).toBe("ja");
  });

  it("reacts to languagechange events only when preference is auto", () => {
    setNavigatorLanguages(["en-US"]);
    reloadLocale();
    expect(getLocale()).toBe("en");

    setNavigatorLanguages(["ja-JP"]);
    window.dispatchEvent(new Event("languagechange"));
    expect(getLocale()).toBe("ja");

    setLocalePref("en");
    setNavigatorLanguages(["zh-CN"]);
    window.dispatchEvent(new Event("languagechange"));
    expect(getLocale()).toBe("en");
  });
});

describe("translation and hooks", () => {
  it("interpolates {param} placeholders and leaves unknown placeholders intact", () => {
    expect(t("time.minutesAgo", { n: 5 })).toBe("5m ago");
    expect(t("app.deletedComment", { id: 42 })).toBe("Deleted comment #42");
    expect(t("explorer.reviewedProgress", { reviewed: 3, total: 10 })).toBe("3/10 reviewed");
    expect(t("time.minutesAgo", {})).toBe("{n}m ago");
  });

  it("updates useLocalePref, useLocale, and useT when setLocalePref is called", () => {
    const { result } = renderHook(() => ({
      pref: useLocalePref(),
      locale: useLocale(),
      t: useT(),
    }));
    expect(result.current.pref).toBe("auto");
    expect(result.current.locale).toBe("en");
    const enT = result.current.t;
    expect(enT("common.close")).toBe("Close");

    act(() => {
      setLocalePref("ja");
    });
    expect(result.current.pref).toBe("ja");
    expect(result.current.locale).toBe("ja");
    expect(result.current.t).not.toBe(enT);

    act(() => {
      setLocalePref("en");
    });
    expect(result.current.t).toBe(enT);
  });
});
