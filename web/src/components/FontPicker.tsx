import type { FontOffsetKey, FontState, FontFamilyKey } from "../fonts";
import {
  SANS_FACE,
  codeLigaturesOn,
  firstFamilyOf,
  isBundledFace,
  isFamilyAvailable,
  ligatureSetsFor,
  ligatureSetsOffOf,
  monoFace,
  normalizeFamily,
  offsetOf,
  resetFonts,
  saveFontsAsDefault,
  setCodeLigatures,
  setLigatureSet,
  setFontFamily,
  setFontOffset,
  useFonts,
} from "../fonts";
import { findFamily, nearestFamily, normalizeName } from "../fontNames";
import { useT } from "../i18n";
import { requestLocalFonts, useLocalFonts } from "../localFonts";
import type { LocalFontsState } from "../localFonts";
import { MAX_FONT_OFFSET, MIN_FONT_OFFSET } from "../storage";
import { FontCombobox } from "./FontCombobox";
import { themeOf, useTheme } from "../theme";

// Shipped with the app, so they're offered whatever the machine has — and a face the current theme
// isn't using may not be loaded yet, which would make the probe below call it missing.
const BUNDLED: Record<FontFamilyKey, readonly string[]> = {
  monoFamily: ["Monaspace Neon", "JetBrains Mono", "ui-monospace"],
  sansFamily: ["Inter", "system-ui"],
};

// Probed against this machine before being offered: half of these are platform-specific, and a list
// that offers a Mac Consolas or a Windows SF Mono is worse than a shorter one.
const CANDIDATES: Record<FontFamilyKey, readonly string[]> = {
  monoFamily: [
    // Platform faces first: on any given machine most of the rest of this list probes away.
    "SF Mono",
    "Menlo",
    "Monaco",
    "Andale Mono",
    "Courier New",
    "Consolas",
    "Lucida Console",
    "Cascadia Code",
    "Cascadia Mono",
    "DejaVu Sans Mono",
    "Liberation Mono",
    "Bitstream Vera Sans Mono",
    "Ubuntu Mono",
    // Patched builds register under their own family names, so a base name never finds them.
    "MesloLGS NF",
    "Meslo LG S",
    "JetBrainsMono Nerd Font",
    "FiraCode Nerd Font",
    "Hack Nerd Font",
    "CaskaydiaCove Nerd Font",
    "SauceCodePro Nerd Font",
    "Fira Code",
    "Fira Mono",
    "Source Code Pro",
    "IBM Plex Mono",
    "Roboto Mono",
    "Noto Sans Mono",
    "Red Hat Mono",
    "Inconsolata",
    "Hack",
    // Iosevka usually installs per variant rather than under the bare family name.
    "Iosevka",
    "Iosevka Term",
    "Iosevka Fixed",
    "Victor Mono",
    "Geist Mono",
    "Commit Mono",
    "Maple Mono",
    "Intel One Mono",
    "0xProto",
    "Martian Mono",
    "JuliaMono",
    "Lilex",
    "Fantasque Sans Mono",
    "Recursive Mono",
    "Anonymous Pro",
    "PT Mono",
    "Space Mono",
    "Go Mono",
    "Overpass Mono",
    "Monaspace Argon",
    "Monaspace Xenon",
    "Monaspace Radon",
    "Monaspace Krypton",
    // Paid, but bought often enough to be worth a probe.
    "MonoLisa",
    "Berkeley Mono",
    "TX-02",
    "Dank Mono",
    "Operator Mono",
    "PragmataPro",
    "Input Mono",
    "Comic Code",
    "Cartograph CF",
  ],
  sansFamily: [
    "SF Pro",
    "SF Pro Text",
    "SF Pro Display",
    "Helvetica Neue",
    "Helvetica",
    "Avenir Next",
    "Segoe UI Variable",
    "Segoe UI",
    "Calibri",
    "Verdana",
    "Tahoma",
    "Trebuchet MS",
    "Arial",
    "Liberation Sans",
    "DejaVu Sans",
    "Cantarell",
    "Ubuntu",
    "Roboto",
    "Noto Sans",
    // Tuned for reading rather than for looks, which is what this chrome is for.
    "Atkinson Hyperlegible",
    "Lexend",
    "Inter Tight",
    "Inter Display",
    "Source Sans 3",
    "Source Sans Pro",
    "IBM Plex Sans",
    "Fira Sans",
    "PT Sans",
    "Public Sans",
    "Open Sans",
    "Lato",
    "Work Sans",
    "Manrope",
    "Plus Jakarta Sans",
    "Figtree",
    "Nunito Sans",
    "Rubik",
    "Karla",
    "Barlow",
    "Montserrat",
    "Poppins",
    "Geist",
  ],
};

function installedFor(fontKey: FontFamilyKey): string[] {
  return CANDIDATES[fontKey].filter(isFamilyAvailable);
}

function Suggest({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <button
      type="button"
      className="font-suggest"
      // Keeps focus off this button, so the field it is about doesn't blur under the click.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
    >
      {label}
    </button>
  );
}

// Never a word about access in a browser that can't ask for it.
function MissingNote({
  head,
  fontKey,
  local,
  nearest,
}: {
  head: string;
  fontKey: FontFamilyKey;
  local: LocalFontsState;
  nearest: string;
}) {
  const t = useT();
  const known = local.status === "granted" ? findFamily(local.families, head) : undefined;
  if (known && known.toLowerCase() !== head.toLowerCase()) {
    return (
      <span className="font-missing">
        {t("fonts.installedAs", { name: known })}{" \u2014 "}
        <Suggest label={t("fonts.useIt")} onPick={() => setFontFamily(fontKey, known)} />
      </span>
    );
  }
  if (known) {
    return local.refused.includes(normalizeName(known)) ? (
      <span className="font-missing">{t("fonts.browserRefused", { name: known })}</span>
    ) : (
      <span className="font-pending">{t("fonts.loadingFace", { name: known })}</span>
    );
  }
  // Granted but the list isn't back yet: nothing to say for a moment beats saying the wrong thing.
  if (local.status === "granted" && local.families.length === 0) return null;
  const use = nearest && (
    <>
      {" \u2014 "}
      <Suggest
        label={t("fonts.useNearest", { name: nearest })}
        onPick={() => setFontFamily(fontKey, nearest)}
      />
    </>
  );
  if (local.status === "granted") {
    return (
      <span className="font-missing">
        {t("fonts.notInstalled", { name: head })}
        {use}
      </span>
    );
  }
  return (
    <span className="font-missing">
      {t("fonts.notAvailable", { name: head })}
      {use}
      {local.status === "prompt" && (
        <>
          {" \u2014 "}
          <Suggest
            label={t("fonts.allowAccessQuestion")}
            onPick={() => void requestLocalFonts()}
          />
        </>
      )}
      {local.status === "denied" && ` \u2014 ${t("fonts.accessDenied")}`}
    </span>
  );
}

function FontField({
  fontKey,
  label,
  value,
  fallback,
  inherited,
  sample,
}: {
  fontKey: FontFamilyKey;
  label: string;
  value: string;
  fallback: string;
  inherited: boolean;
  sample?: string;
}) {
  const t = useT();
  const local = useLocalFonts();
  const invalid = value.trim() !== "" && normalizeFamily(value) === "";
  const head = invalid ? "" : firstFamilyOf(value);
  const missing = head !== "" && !isBundledFace(head) && !isFamilyAvailable(head);
  const installed = installedFor(fontKey);
  // A face CSS can't resolve is nearly always the right one under a name it isn't registered by.
  const nearest = missing
    ? nearestFamily(head, [...BUNDLED[fontKey], ...installed, ...local.families])
    : "";
  return (
    <div className="settings-row font-row">
      <span className="settings-label">{label}</span>
      <div className="font-field">
        <FontCombobox
          label={label}
          value={value}
          fallback={fallback}
          fallbackLabel={
            inherited
              ? t("fonts.defaultForAllRepos")
              : fontKey === "monoFamily"
                ? t("fonts.themeDefault")
                : t("common.default")
          }
          bundled={BUNDLED[fontKey]}
          installed={installed}
          known={local.families}
          onRequestKnown={local.status === "prompt" ? requestLocalFonts : undefined}
          fallbackVar={fontKey === "monoFamily" ? "--mono-fallback" : "--sans-fallback"}
          sample={sample}
          onChange={(v) => setFontFamily(fontKey, v)}
        />
        {invalid && <span className="font-invalid">{t("fonts.invalidFamily")}</span>}
        {missing && <MissingNote head={head} fontKey={fontKey} local={local} nearest={nearest} />}
      </div>
    </div>
  );
}

// An offset, not a size, so the readout has to say which: a bare "0" would read as a font size.
function formatOffset(px: number, defaultLabel: string): string {
  if (px === 0) return defaultLabel;
  return px > 0 ? `+${px}px` : `\u2212${-px}px`;
}

function OffsetField({
  offsetKey,
  label,
  value,
}: {
  offsetKey: FontOffsetKey;
  label: string;
  value: number;
}) {
  const t = useT();
  const text = formatOffset(value, t("common.default"));
  return (
    <div className="settings-row font-row">
      <span className="settings-label">{label}</span>
      <div className="font-slider">
        <input
          type="range"
          aria-label={label}
          aria-valuetext={text}
          min={MIN_FONT_OFFSET}
          max={MAX_FONT_OFFSET}
          step={1}
          value={value}
          onChange={(e) => setFontOffset(offsetKey, e.target.valueAsNumber)}
        />
        <span className="font-offset">{text}</span>
      </div>
    </div>
  );
}

// The groups a face divides its ligatures into, which only a face whose feature table we hold can
// answer — see fontFeatures.ts. Shown under the switch and only while it is on: they are a
// refinement of it, not a second way to reach the same off. A face that keeps every ligature in one
// `calt` gets the sentence saying so instead, or the row would just look broken on half the themes.
function LigatureGroups({ state }: { state: FontState }) {
  const t = useT();
  // The theme brings the face when nothing overrides it, so this re-reads on a theme change too.
  useTheme();
  const face = monoFace();
  const sets = ligatureSetsFor(face);
  const off = ligatureSetsOffOf(state);
  if (sets.length === 0) {
    return (
      <p className="settings-note">
        {t("fonts.ligaturesSingleFeature", { face: firstFamilyOf(face) || face })}
      </p>
    );
  }
  return (
    <div className="settings-row font-row">
      <span className="settings-label">{t("fonts.ligatureGroups")}</span>
      <div className="ligature-sets">
        {sets.map(({ tag, name }) => (
          <label key={tag} className="ligature-set">
            <input
              type="checkbox"
              checked={!off.includes(tag)}
              onChange={(e) => setLigatureSet(tag, e.target.checked)}
            />
            {name}
          </label>
        ))}
      </div>
    </div>
  );
}

// Reads and writes the font store directly, like ThemePicker: the fields hold this repo's own picks,
// and the placeholder names what an empty one falls back to — the default across repos, or the face
// the current theme brings.
export function FontPicker() {
  const t = useT();
  const state: FontState = useFonts();
  const { own, inherited } = state;
  const theme = useTheme();
  const customised = Object.keys(own).length > 0;
  return (
    <>
      <FontField
        fontKey="monoFamily"
        label={t("fonts.codeFont")}
        value={own.monoFamily ?? ""}
        fallback={inherited.monoFamily ?? themeOf(theme).mono}
        inherited={inherited.monoFamily !== undefined}
        sample="0O1lI"
      />
      <OffsetField
        offsetKey="monoOffset"
        label={t("fonts.codeFontSize")}
        value={offsetOf(state, "monoOffset")}
      />
      <FontField
        fontKey="sansFamily"
        label={t("fonts.interfaceFont")}
        value={own.sansFamily ?? ""}
        fallback={inherited.sansFamily ?? SANS_FACE}
        inherited={inherited.sansFamily !== undefined}
      />
      <OffsetField
        offsetKey="sansOffset"
        label={t("fonts.interfaceFontSize")}
        value={offsetOf(state, "sansOffset")}
      />
      <div className="settings-row font-row">
        <span className="settings-label">{t("fonts.codeLigatures")}</span>
        <input
          type="checkbox"
          aria-label={t("fonts.codeLigatures")}
          title={t("fonts.codeLigaturesTitle")}
          checked={codeLigaturesOn(state)}
          onChange={(e) => setCodeLigatures(e.target.checked)}
        />
      </div>
      {codeLigaturesOn(state) && <LigatureGroups state={state} />}
      <p className="settings-note">{t("fonts.bundledNote")}</p>
      <div className="settings-actions">
        <button className="btn" onClick={resetFonts} disabled={!customised}>
          {t("common.reset")}
        </button>
        <button
          className="btn"
          onClick={saveFontsAsDefault}
          disabled={!customised}
          title={t("fonts.setAsDefaultAllReposTitle")}
        >
          {t("fonts.setAsDefaultAllRepos")}
        </button>
      </div>
    </>
  );
}
