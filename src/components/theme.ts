/**
 * Browser appearance and seasonal theme preferences.
 *
 * The choice is a pure browser preference: it is stored in localStorage only,
 * never sent to the server, and needs no database schema or secrets.
 */

export const THEME_STORAGE_KEY = "short-pick-theme";
export const CHRISTMAS_OPT_OUT_KEY = "short-pick-christmas-opt-out-year";

const CHRISTMAS_TIME_ZONE = "Europe/Amsterdam";
const CHRISTMAS_LAST_DAY = 26;
const christmasDateOptions = {
  timeZone: CHRISTMAS_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
} as const;
const christmasCalendar = new Intl.DateTimeFormat("en-US", christmasDateOptions);

export type ThemeChoice = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_LIGHT_META_COLOR = "#24765d";
export const THEME_DARK_META_COLOR = "#0f1513";
export const CHRISTMAS_LIGHT_META_COLOR = "#a41430";
export const CHRISTMAS_DARK_META_COLOR = "#781020";

/** Amsterdam observes both December 25 and 26 as Christmas holidays. */
export function getChristmasSeason(date: Date): string | null {
  const [month, day, year] = christmasCalendar.format(date).split("/");
  return month === "12" && Number(day) <= CHRISTMAS_LAST_DAY ? year : null;
}

export function readChristmasOptOut(storage: Pick<Storage, "getItem"> | null): string | null {
  try {
    return storage?.getItem(CHRISTMAS_OPT_OUT_KEY) ?? null;
  } catch {
    return null;
  }
}

export function persistChristmasOptOut(storage: Pick<Storage, "setItem"> | null, year: string | null) {
  try {
    storage?.setItem(CHRISTMAS_OPT_OUT_KEY, year ?? "");
  } catch {
    // Keep the in-memory preference for the current tab.
  }
}

export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ResolvedTheme {
  if (choice === "light") return "light";
  if (choice === "dark") return "dark";
  return prefersDark ? "dark" : "light";
}

/**
 * Blocking inline script rendered before first paint. Keep it in sync with
 * resolveTheme, getChristmasSeason and applyResolvedTheme.
 */
export const THEME_INIT_SCRIPT = `(() => {
  let choice, optOut;
  try {
    choice = window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    optOut = window.localStorage.getItem(${JSON.stringify(CHRISTMAS_OPT_OUT_KEY)});
  } catch {}
  const dark = choice === "dark" || (choice !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [month, day, year] = new Intl.DateTimeFormat("en-US", ${JSON.stringify(christmasDateOptions)}).format(new Date()).split("/");
  const season = month === "12" && Number(day) <= ${CHRISTMAS_LAST_DAY};
  const christmas = season && optOut !== year;
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  root.style.colorScheme = root.dataset.theme;
  if (season) root.dataset.christmasSeason = "true";
  if (christmas) root.dataset.christmas = "true";
  const color = christmas ? (dark ? "${CHRISTMAS_DARK_META_COLOR}" : "${CHRISTMAS_LIGHT_META_COLOR}") : (dark ? "${THEME_DARK_META_COLOR}" : "${THEME_LIGHT_META_COLOR}");
  for (const meta of root.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", color);
})();`;

/**
 * Returns browser localStorage, or null when unavailable. Guards both the
 * `window.localStorage` property access and restricted contexts where even
 * touching the property throws (e.g. blocked third-party storage).
 */
export function getThemeStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    if (typeof window === "undefined") return null;
    const storage = window.localStorage;
    if (!storage) return null;
    return storage;
  } catch {
    return null;
  }
}

export function readStoredThemeChoice(storage: Pick<Storage, "getItem"> | null | undefined): ThemeChoice {
  try {
    if (!storage) return "system";
    return parseThemeChoice(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

/**
 * Persists the choice; returns false when storage is unavailable so the
 * caller keeps the in-memory choice in force for the current tab.
 */
export function persistThemeChoice(
  storage: Pick<Storage, "setItem"> | null | undefined,
  choice: ThemeChoice,
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(THEME_STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

/** Applies the resolved theme to the document; returns the resolved theme. No-op without a DOM. */
export function applyResolvedTheme(resolved: ResolvedTheme, christmasSeason = false, christmas = false): ResolvedTheme {
  if (typeof document === "undefined") return resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  if (christmasSeason) root.dataset.christmasSeason = "true";
  else delete root.dataset.christmasSeason;
  if (christmas) root.dataset.christmas = "true";
  else delete root.dataset.christmas;
  const dark = resolved === "dark";
  const color = christmas
    ? (dark ? CHRISTMAS_DARK_META_COLOR : CHRISTMAS_LIGHT_META_COLOR)
    : (dark ? THEME_DARK_META_COLOR : THEME_LIGHT_META_COLOR);
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach((meta) => meta.setAttribute("content", color));
  return resolved;
}
