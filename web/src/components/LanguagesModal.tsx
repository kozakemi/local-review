import { useState } from "react";
import { useT } from "../i18n";
import {
  EXT_EXTRA,
  LANGUAGES,
  NAME_EXTRA,
  languageName,
  resolveLang,
  type LangMap,
} from "../highlight";
import { removeLangMapping, setLangMapping, useLangMap, type LangScope } from "../langMap";
import { MAX_LANG_MAPPINGS, normalizeLangKey } from "../storage";
import { Combobox, type ComboOption } from "./Combobox";
import { Modal } from "./Modal";

const OPTIONS: ComboOption[] = LANGUAGES.map(({ id, name }) => ({
  value: id,
  label: name,
  hint: id === name.toLowerCase() ? undefined : id,
}));

const BUILT_IN = Object.entries({
  ...Object.fromEntries(Object.entries(EXT_EXTRA).map(([ext, lang]) => [`.${ext}`, lang])),
  ...NAME_EXTRA,
}).sort(([a], [b]) => a.localeCompare(b));

function pattern(key: string): string {
  return key.startsWith(".") ? `*${key}` : key;
}

function samplePath(key: string): string {
  return key.startsWith(".") ? `file${key}` : key;
}

function MappingSection({
  scope,
  title,
  map,
  under,
  underLabel,
}: {
  scope: LangScope;
  title: string;
  map: LangMap;
  under: LangMap;
  underLabel: string;
}) {
  const t = useT();
  const [key, setKey] = useState("");
  const [lang, setLang] = useState("");
  const normalized = normalizeLangKey(key);
  const invalid = key.trim() !== "" && normalized === "";
  const full = map[normalized] === undefined && Object.keys(map).length >= MAX_LANG_MAPPINGS;
  const canAdd = normalized !== "" && lang !== "" && !full;
  const entries = Object.entries(map).sort(([a], [b]) => a.localeCompare(b));

  function add() {
    if (!canAdd || !setLangMapping(scope, key, lang)) return;
    setKey("");
    setLang("");
  }

  function overridden(k: string): string | null {
    return resolveLang(samplePath(k), { repo: {}, global: under });
  }

  return (
    <section className="lang-section" aria-label={title}>
      <h3 className="settings-subhead">{title}</h3>
      {entries.length === 0 ? (
        <p className="settings-note">{t("languagesModal.noMappings")}</p>
      ) : (
        <table className="lang-table">
          <tbody>
            {entries.map(([k, v]) => {
              const over = overridden(k);
              return (
                <tr key={k}>
                  <td className="lang-key">
                    <code>{pattern(k)}</code>
                    {over !== null && (
                      <span className="lang-over">
                        {t("languagesModal.overLabel", {
                          under: underLabel,
                          language: languageName(over),
                        })}
                      </span>
                    )}
                  </td>
                  <td className="lang-pick">
                    <Combobox
                      ariaLabel={t("languagesModal.languageForPattern", { pattern: pattern(k) })}
                      value={v}
                      options={OPTIONS}
                      onChange={(next) => setLangMapping(scope, k, next)}
                      floating
                    />
                  </td>
                  <td>
                    <button className="btn" onClick={() => removeLangMapping(scope, k)}>
                      {t("common.remove")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="lang-add">
        <input
          className="combobox-input lang-key-input"
          aria-label={t("languagesModal.newPatternAria", { scope: title.toLowerCase() })}
          placeholder={t("languagesModal.newPatternPlaceholder")}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
          }}
          aria-invalid={invalid}
        />
        <div className="lang-pick">
          <Combobox
            ariaLabel={t("languagesModal.newLanguageAria", { scope: title.toLowerCase() })}
            value={lang}
            options={OPTIONS}
            onChange={setLang}
            floating
          />
        </div>
        <button className="btn" onClick={add} disabled={!canAdd}>
          {map[normalized] ? t("common.replace") : t("common.add")}
        </button>
      </div>
      {invalid && (
        <p className="settings-note lang-invalid">{t("languagesModal.invalidPattern")}</p>
      )}
      {full && (
        <p className="settings-note lang-invalid">
          {t("languagesModal.maxMappings", { scope: title, max: MAX_LANG_MAPPINGS })}
        </p>
      )}
    </section>
  );
}

export function LanguagesModal({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const t = useT();
  const { repo, own, inherited } = useLangMap();
  return (
    <Modal
      onClose={onClose}
      title={t("languagesModal.title")}
      className="modal-settings"
      actions={
        <button className="btn" onClick={onBack}>
          {t("languagesModal.backToSettings")}
        </button>
      }
    >
      <div className="settings-body lang-body">
        <p className="settings-note">{t("languagesModal.intro")}</p>
        {repo !== "" && (
          <MappingSection
            scope="repo"
            title={t("languagesModal.thisRepo", { repo })}
            map={own}
            under={inherited}
            underLabel={t("languagesModal.underDefault")}
          />
        )}
        <MappingSection
          scope="global"
          title={t("languagesModal.everyRepo")}
          map={inherited}
          under={{}}
          underLabel={t("languagesModal.underBuiltIn")}
        />
        <p className="settings-note">{t("languagesModal.gitattributesNote")}</p>
        <details className="lang-builtins">
          <summary>{t("languagesModal.builtInMappings", { count: BUILT_IN.length })}</summary>
          <table className="lang-table">
            <tbody>
              {BUILT_IN.map(([k, v]) => (
                <tr key={k}>
                  <td className="lang-key">
                    <code>{pattern(k)}</code>
                  </td>
                  <td>{languageName(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </Modal>
  );
}
