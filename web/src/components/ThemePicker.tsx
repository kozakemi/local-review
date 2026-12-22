import type { ComboOption } from "./Combobox";
import { Combobox } from "./Combobox";
import { useT } from "../i18n";
import { THEMES, isThemePref, resolveTheme, setThemePref, useThemePref } from "../theme";

// Reads and writes the theme store directly, since the theme isn't review state; shows the stored
// *preference*, not the resolved theme, so "System" stays visibly selected. Every row carries its own
// theme id, which is what paints it in that theme's colours.
export function ThemePicker() {
  const t = useT();
  const pref = useThemePref();
  const options: ComboOption[] = [
    {
      value: "system",
      label: t("settings.themeSystem"),
      hint: t("settings.themeSystemHint"),
      swatch: resolveTheme("system"),
    },
    ...THEMES.map((theme) => ({ value: theme.id, label: theme.label, swatch: theme.id })),
  ];
  return (
    <Combobox
      ariaLabel={t("settings.theme")}
      value={pref}
      options={options}
      floating
      onChange={(v) => {
        if (isThemePref(v)) setThemePref(v);
      }}
    />
  );
}
