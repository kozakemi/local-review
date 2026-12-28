import { useEffect, useState } from "react";
import { setCollabMode, useCollabMode } from "../collabMode";
import { canSelectExecutable, selectExecutable } from "../desktop";
import { setDefaultLayout, useDefaultLayout } from "../diffLayout";
import {
  EDITORS,
  ensureEditorSettingsLoaded,
  saveEditorSettings,
  useEditorSettings,
} from "../editors";
import {
  LOCALES,
  LOCALE_NAMES,
  detectLocale,
  isLocalePref,
  setLocalePref,
  useLocalePref,
  useT,
} from "../i18n";
import { useLangMap } from "../langMap";
import { Combobox } from "./Combobox";
import { FontPicker } from "./FontPicker";
import { Modal } from "./Modal";
import { ThemePicker } from "./ThemePicker";
import { ViewToggle } from "./ViewToggle";
import { MOD_KEY } from "../util";

// The toolbar's non-review controls — appearance, shortcut list, repo link — behind the gear, or `?`.
export function SettingsModal({
  onClose,
  onEditLanguages,
}: {
  onClose: () => void;
  onEditLanguages: () => void;
}) {
  const t = useT();
  const localePref = useLocalePref();
  const collabMode = useCollabMode();
  const layout = useDefaultLayout();
  const langs = useLangMap();
  const repoMappings = Object.keys(langs.own).length;
  const globalMappings = Object.keys(langs.inherited).length;
  const editorSettings = useEditorSettings();
  const [editorPaths, setEditorPaths] = useState<Record<string, string>>(editorSettings.paths);
  const [editorsSaved, setEditorsSaved] = useState(false);

  useEffect(() => {
    ensureEditorSettingsLoaded();
  }, []);

  useEffect(() => {
    setEditorPaths(editorSettings.paths);
  }, [editorSettings.paths]);

  function flashSaved() {
    setEditorsSaved(true);
    window.setTimeout(() => setEditorsSaved(false), 1500);
  }

  function persistEditors(nextPaths: Record<string, string>, nextEnabled: string[]) {
    saveEditorSettings({ paths: nextPaths, enabled: nextEnabled })
      .then(() => flashSaved())
      .catch(() => {});
  }
  return (
    <Modal onClose={onClose} title={t("settings.title")} close="autofocus" className="modal-settings">
      <div className="settings-body">
        {/* One grid, so every label meets its control on the same edge. The rows are
            `display: contents` — see the note in styles.css. */}
        <div className="settings-form">
          <div className="settings-row">
            <span className="settings-label">{t("settings.language")}</span>
            <Combobox
              ariaLabel={t("settings.languageAria")}
              value={localePref}
              floating
              options={[
                {
                  value: "auto",
                  label: `${t("settings.languageAuto")} (${LOCALE_NAMES[detectLocale()]})`,
                  hint: t("settings.languageAutoHint"),
                },
                ...LOCALES.map((loc) => ({
                  value: loc,
                  label: LOCALE_NAMES[loc],
                })),
              ]}
              onChange={(v) => {
                if (isLocalePref(v)) setLocalePref(v);
              }}
            />
          </div>
          <div className="settings-row">
            <span className="settings-label">{t("settings.collabMode")}</span>
            <ViewToggle
              ariaLabel={t("settings.collabModeAria")}
              value={collabMode}
              onChange={setCollabMode}
              options={[
                { value: "agent", label: t("topBar.collabAgent") },
                { value: "team", label: t("topBar.collabTeam") },
              ]}
            />
          </div>
          <p className="settings-note">{t("settings.collabModeNote")}</p>
          <h3 className="settings-subhead">{t("settings.appearanceHeading")}</h3>
          <div className="settings-row">
            <span className="settings-label">{t("settings.theme")}</span>
            <ThemePicker />
          </div>
          <FontPicker />
          <h3 className="settings-subhead">{t("settings.diffsHeading")}</h3>
          <div className="settings-row">
            <span className="settings-label">{t("settings.layout")}</span>
            <ViewToggle
              ariaLabel={t("settings.layoutAria")}
              value={layout}
              onChange={setDefaultLayout}
              options={[
                { value: "unified", label: t("fileHeader.layoutUnified") },
                { value: "split", label: t("fileHeader.layoutSplit") },
              ]}
            />
          </div>
          <p className="settings-note">{t("settings.layoutNote")}</p>
          <div className="settings-row">
            <span className="settings-label">{t("settings.syntaxLanguages")}</span>
            <div className="settings-actions">
              <button className="btn" onClick={onEditLanguages}>
                {t("settings.mapFilesToLanguages")}
              </button>
            </div>
          </div>
          <p className="settings-note">
            {repoMappings + globalMappings === 0
              ? t("settings.languagesNoteEmpty")
              : t("settings.languagesNoteCounts", {
                  repoCount: repoMappings,
                  globalCount: globalMappings,
                })}
          </p>
          <h3 className="settings-subhead">
            {t("settings.editorsHeading")}
            {editorsSaved && (
              <span className="muted" style={{ marginLeft: 8, fontWeight: 400, fontSize: "var(--text-xs)" }}>
                {t("settings.editorsSaved")}
              </span>
            )}
          </h3>
          {EDITORS.map((ed) => {
            const isEnabled = editorSettings.enabled.includes(ed.id);
            return (
              <div className="settings-row" key={ed.id}>
                <label
                  className="settings-label"
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                >
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={(e) => {
                      const nextEnabled = e.target.checked
                        ? [...editorSettings.enabled, ed.id]
                        : editorSettings.enabled.filter((id) => id !== ed.id);
                      persistEditors(editorPaths, nextEnabled);
                    }}
                  />
                  <span>{ed.label}</span>
                </label>
                <div style={{ display: "flex", gap: 6, width: "100%", alignItems: "center" }}>
                  <input
                    type="text"
                    className="input"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-xs)",
                    }}
                    value={editorPaths[ed.id] ?? ""}
                    placeholder={ed.placeholder}
                    aria-label={ed.label}
                    disabled={!isEnabled}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditorPaths((prev) => ({ ...prev, [ed.id]: val }));
                    }}
                    onBlur={() => persistEditors(editorPaths, editorSettings.enabled)}
                  />
                  {canSelectExecutable() && (
                    <button
                      type="button"
                      className="btn"
                      disabled={!isEnabled}
                      onClick={() => {
                        selectExecutable(ed.label)
                          .then((chosen) => {
                            if (!chosen) return;
                            const nextPaths = { ...editorPaths, [ed.id]: chosen };
                            setEditorPaths(nextPaths);
                            persistEditors(nextPaths, editorSettings.enabled);
                          })
                          .catch(() => {});
                      }}
                    >
                      {t("settings.browse")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <p className="settings-note">{t("settings.editorsNote")}</p>
        </div>

        <div className="settings-cols">
          <section className="settings-col">
            <h3 className="settings-subhead">{t("settings.shortcutsHeading")}</h3>
            <table className="shortcuts">
              <tbody>
                <tr>
                  <td>
                    <kbd>j</kbd> / <kbd>k</kbd>
                  </td>
                  <td>{t("settings.shortcutNextPrevFile")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>n</kbd> / <kbd>p</kbd>
                  </td>
                  <td>{t("settings.shortcutNextPrevComment")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>v</kbd>
                  </td>
                  <td>{t("settings.shortcutMarkReviewed")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>e</kbd>
                  </td>
                  <td>{t("settings.shortcutExport")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>r</kbd>
                  </td>
                  <td>{t("settings.shortcutReload")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>/</kbd>
                  </td>
                  <td>{t("settings.shortcutSearchFiles")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>[</kbd> / <kbd>]</kbd>
                  </td>
                  <td>{t("settings.shortcutTogglePanels")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>?</kbd>
                  </td>
                  <td>{t("settings.shortcutToggleSettings")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>Esc</kbd>
                  </td>
                  <td>{t("settings.shortcutEsc")}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="settings-col">
            <h3 className="settings-subhead">{t("settings.reviewingHeading")}</h3>
            <table className="shortcuts">
              <tbody>
                <tr>
                  <td>{t("settings.reviewClickLine")}</td>
                  <td>{t("settings.reviewClickLineDesc")}</td>
                </tr>
                <tr>
                  <td>{t("settings.reviewDragShift")}</td>
                  <td>{t("settings.reviewDragShiftDesc")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>{MOD_KEY}</kbd>+<kbd>Enter</kbd>
                  </td>
                  <td>{t("settings.reviewSubmitDesc")}</td>
                </tr>
                <tr>
                  <td>{t("settings.reviewSelectWord")}</td>
                  <td>{t("settings.reviewSelectWordDesc")}</td>
                </tr>
                <tr>
                  <td>
                    <kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd>
                  </td>
                  <td>{t("settings.reviewNextPrevOccDesc")}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>

        <a
          className="settings-link"
          href="https://github.com/rosenbjerg/local-review"
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
            <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"></path>
          </svg>
          {t("settings.githubLink")}
        </a>
      </div>
    </Modal>
  );
}
