"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageKey } from "@/i18n/messages";
import {
  applyResolvedTheme,
  CHRISTMAS_OPT_OUT_KEY,
  getChristmasSeason,
  getThemeStorage,
  parseThemeChoice,
  persistChristmasOptOut,
  persistThemeChoice,
  readChristmasOptOut,
  readStoredThemeChoice,
  resolveTheme,
  THEME_STORAGE_KEY,
  type ThemeChoice,
} from "./theme";

const DARK_MODE_QUERY = "(prefers-color-scheme: dark)";

const ThemeContext = createContext<{
  choice: ThemeChoice;
  christmas: boolean;
  changeAppearance: (choice: ThemeChoice) => void;
  toggleChristmas: () => void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // The head script applies the root attributes before the controls hydrate.
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [christmas, setChristmas] = useState(false);
  const preference = useRef<{ choice: ThemeChoice; optOut: string | null }>({ choice: "system", optOut: null });

  const syncTheme = useCallback(() => {
    const { choice, optOut } = preference.current;
    const season = getChristmasSeason(new Date());
    const enabled = season !== null && season !== optOut;
    applyResolvedTheme(resolveTheme(choice, window.matchMedia(DARK_MODE_QUERY).matches), season !== null, enabled);
    setChoice(choice);
    setChristmas(enabled);
  }, []);

  useEffect(() => {
    const storage = getThemeStorage();
    preference.current = { choice: readStoredThemeChoice(storage), optOut: readChristmasOptOut(storage) };
    const media = window.matchMedia(DARK_MODE_QUERY);
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== storage) return;
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        preference.current.choice = readStoredThemeChoice(storage);
      }
      if (event.key === CHRISTMAS_OPT_OUT_KEY || event.key === null) {
        preference.current.optOut = readChristmasOptOut(storage);
      }
      syncTheme();
    };

    let timer: number;
    const checkCalendar = () => {
      syncTheme();
      // Amsterdam midnight lands on a whole UTC minute. Re-align after each tick.
      timer = window.setTimeout(checkCalendar, 60_000 - (Date.now() % 60_000));
    };
    checkCalendar();
    media.addEventListener("change", syncTheme);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", syncTheme);
    document.addEventListener("visibilitychange", syncTheme);
    return () => {
      window.clearTimeout(timer);
      media.removeEventListener("change", syncTheme);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", syncTheme);
      document.removeEventListener("visibilitychange", syncTheme);
    };
  }, [syncTheme]);

  const changeAppearance = (next: ThemeChoice) => {
    preference.current.choice = next;
    persistThemeChoice(getThemeStorage(), next);
    syncTheme();
  };

  const toggleChristmas = () => {
    const season = getChristmasSeason(new Date());
    if (season) {
      preference.current.optOut = preference.current.optOut === season ? null : season;
      persistChristmasOptOut(getThemeStorage(), preference.current.optOut);
    }
    syncTheme();
  };

  return <ThemeContext.Provider value={{ choice, christmas, changeAppearance, toggleChristmas }}>{children}</ThemeContext.Provider>;
}

export function ThemePicker({ tr }: { tr: (key: MessageKey) => string }) {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("ThemePicker must be rendered inside ThemeProvider");

  return (
    <>
      <button
        type="button"
        className="christmas-toggle"
        aria-label={tr("christmasTheme")}
        aria-pressed={theme.christmas}
        title={tr("christmasTheme")}
        onClick={theme.toggleChristmas}
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path className="christmas-tree-boughs" d="m12 3.5-4.5 6h2.2l-4.5 5.1h2.5L4 19h16l-3.7-4.4h2.5l-4.5-5.1h2.2L12 3.5Z" />
          <path d="M12 19v3" />
          <g className="christmas-tree-ornaments" fill="currentColor" stroke="none">
            <path d="m12 0 .65 1.4 1.55.19-1.13 1.05.29 1.55L12 3.45l-1.36.74.29-1.55L9.8 1.59l1.55-.19L12 0Z" />
            <circle cx="11" cy="9.8" r=".95" />
            <circle cx="14.6" cy="13.1" r="1" />
            <circle cx="9" cy="16.15" r="1.1" />
          </g>
        </svg>
      </button>
      <label className="theme-field">
        <span>{tr("theme")}</span>
        <select value={theme.choice} onChange={(event) => theme.changeAppearance(parseThemeChoice(event.target.value))} aria-label={tr("theme")}>
          <option value="light">{tr("themeLight")}</option>
          <option value="dark">{tr("themeDark")}</option>
          <option value="system">{tr("themeSystem")}</option>
        </select>
      </label>
    </>
  );
}
