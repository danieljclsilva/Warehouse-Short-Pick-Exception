import { createElement } from "react";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { ThemePicker, ThemeProvider } from "@/components/theme-picker";
import {
  CHRISTMAS_DARK_META_COLOR,
  CHRISTMAS_LIGHT_META_COLOR,
  CHRISTMAS_OPT_OUT_KEY,
  THEME_DARK_META_COLOR,
  THEME_INIT_SCRIPT,
  THEME_LIGHT_META_COLOR,
  THEME_STORAGE_KEY,
  applyResolvedTheme,
  getChristmasSeason,
  getThemeStorage,
  parseThemeChoice,
  persistThemeChoice,
  readStoredThemeChoice,
  resolveTheme,
} from "@/components/theme";

describe("parseThemeChoice", () => {
  it("accepts light, dark, and system", () => {
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("dark")).toBe("dark");
    expect(parseThemeChoice("system")).toBe("system");
  });

  it("falls back to system for missing or unexpected values", () => {
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("sepia")).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("keeps explicit light and dark choices", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("follows prefers-color-scheme for system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("Christmas season in Amsterdam", () => {
  it.each([
    ["2026-11-30T22:59:59Z", null],
    ["2026-11-30T23:00:00Z", "2026"],
    ["2026-12-26T22:59:59Z", "2026"],
    ["2026-12-26T23:00:00Z", null],
    ["2027-01-01T00:00:00Z", null],
    ["2027-12-01T00:00:00Z", "2027"],
  ])("resolves %s to %s", (instant, expected) => {
    expect(getChristmasSeason(new Date(instant))).toBe(expected);
  });
});

describe("theme storage accessors", () => {
  it("returns null without a window (server render)", () => {
    expect(getThemeStorage()).toBeNull();
  });

  it("returns null when touching window.localStorage throws", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      get() {
        throw new Error("blocked storage");
      },
    });
    try {
      expect(getThemeStorage()).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });

  it("persists the choice and reports storage failures", () => {
    const setItem = vi.fn();
    expect(persistThemeChoice({ setItem }, "dark")).toBe(true);
    expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, "dark");
    expect(persistThemeChoice(null, "dark")).toBe(false);
    expect(
      persistThemeChoice(
        {
          setItem: () => {
            throw new Error("denied");
          },
        },
        "dark",
      ),
    ).toBe(false);
  });
});

describe("readStoredThemeChoice", () => {
  it("reads the stored value and tolerates hostile storage", () => {
    expect(readStoredThemeChoice({ getItem: () => "dark" })).toBe("dark");
    expect(readStoredThemeChoice(null)).toBe("system");
    expect(
      readStoredThemeChoice({
        getItem: () => {
          throw new Error("denied");
        },
      }),
    ).toBe("system");
  });
});

describe("theme persistence contract", () => {
  it("documents the localStorage key so login and workspace stay in sync", () => {
    expect(THEME_STORAGE_KEY).toBe("short-pick-theme");
  });

  it("keeps the boot script in sync with resolveTheme outcomes", () => {
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain("(prefers-color-scheme: dark)");
    expect(THEME_INIT_SCRIPT).toContain("dataset.theme");
    expect(THEME_INIT_SCRIPT).toContain("colorScheme");
    expect(THEME_INIT_SCRIPT).toContain(THEME_LIGHT_META_COLOR);
    expect(THEME_INIT_SCRIPT).toContain(THEME_DARK_META_COLOR);
    expect(THEME_INIT_SCRIPT.length).toBeLessThan(1200);
  });

  it("applies the resolved theme to the document and theme-color meta", () => {
    const setAttribute = vi.fn();
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    const documentStub = {
      documentElement: root,
      querySelectorAll: vi.fn(() => [{ setAttribute }]),
    };
    vi.stubGlobal("document", documentStub);
    try {
      expect(applyResolvedTheme("dark")).toBe("dark");
      expect(root.dataset.theme).toBe("dark");
      expect(root.style.colorScheme).toBe("dark");
      expect(setAttribute).toHaveBeenCalledWith("content", THEME_DARK_META_COLOR);
      applyResolvedTheme("light", true, true);
      expect(root.dataset).toEqual({ theme: "light", christmasSeason: "true", christmas: "true" });
      expect(setAttribute).toHaveBeenLastCalledWith("content", CHRISTMAS_LIGHT_META_COLOR);
      applyResolvedTheme("dark", true, false);
      expect(root.dataset).toEqual({ theme: "dark", christmasSeason: "true" });
      applyResolvedTheme("dark");
      expect(root.dataset).toEqual({ theme: "dark" });
      expect(setAttribute).toHaveBeenLastCalledWith("content", THEME_DARK_META_COLOR);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("boot script behavior", () => {
  function runBootScript({ stored, prefersDark, optOut, now = "2026-11-30T10:00:00Z" }: {
    stored: string | null;
    prefersDark: boolean;
    optOut?: string;
    now?: string;
  }) {
    const dataset: Record<string, string> = {};
    const style: Record<string, string> = {};
    const metaContents: string[] = [];
    const sandbox = {
      Date: class extends Date { constructor() { super(now); } },
      window: {
        localStorage: {
          getItem: (key: string) => key === CHRISTMAS_OPT_OUT_KEY ? optOut : stored,
        },
        matchMedia: () => ({ matches: prefersDark }),
      },
      document: {
        documentElement: {
          dataset,
          style,
          querySelectorAll: () => [{ setAttribute: (_: string, value: string) => metaContents.push(value) }],
        },
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(THEME_INIT_SCRIPT, sandbox);
    return { dataset, style, metaContents };
  }

  it("applies the stored choice before paint", () => {
    const { dataset, style, metaContents } = runBootScript({ stored: "dark", prefersDark: false });
    expect(dataset.theme).toBe("dark");
    expect(style.colorScheme).toBe("dark");
    expect(metaContents).toContain(THEME_DARK_META_COLOR);
  });

  it("tracks the OS preference for system and falls back safely without storage", () => {
    const dark = runBootScript({ stored: "system", prefersDark: true });
    expect(dark.dataset.theme).toBe("dark");
    const light = runBootScript({ stored: null, prefersDark: false });
    expect(light.dataset.theme).toBe("light");
    expect(light.metaContents).toContain(THEME_LIGHT_META_COLOR);
  });

  it("defaults to the seasonal palette before paint without changing light or dark mode", () => {
    const result = runBootScript({ stored: "system", prefersDark: true, now: "2026-12-26T22:59:59Z" });
    expect(result.dataset).toEqual({ theme: "dark", christmasSeason: "true", christmas: "true" });
    expect(result.style.colorScheme).toBe("dark");
    expect(result.metaContents).toEqual([CHRISTMAS_DARK_META_COLOR]);
  });

  it("honors an opt-out for its own season and restores the regular theme at the cutoff", () => {
    const preferences = { stored: "light", prefersDark: true, optOut: "2026" };
    const optedOut = runBootScript({ ...preferences, now: "2026-12-26T22:59:59Z" });
    expect(optedOut.dataset).toEqual({ theme: "light", christmasSeason: "true" });
    expect(optedOut.metaContents).toEqual([THEME_LIGHT_META_COLOR]);
    const ended = runBootScript({ ...preferences, optOut: undefined, now: "2026-12-26T23:00:00Z" });
    expect(ended.dataset).toEqual({ theme: "light" });
    expect(ended.metaContents).toEqual([THEME_LIGHT_META_COLOR]);
    const nextSeason = runBootScript({ ...preferences, now: "2027-12-02T00:00:00Z" });
    expect(nextSeason.dataset.christmas).toBe("true");
  });

  it("never throws in restricted browsing contexts", () => {
    const sandbox = {
      window: {
        matchMedia: () => ({ matches: false }),
        documentElement: {},
      },
      document: { documentElement: { dataset: {}, style: {}, querySelectorAll: () => [] } },
    };
    Object.defineProperty(sandbox.window, "localStorage", {
      get() {
        throw new Error("denied");
      },
    });
    vm.createContext(sandbox);
    expect(() => vm.runInContext(THEME_INIT_SCRIPT, sandbox)).not.toThrow();
  });
});

describe("ThemePicker server render", () => {
  it("renders a deterministic initial selection for SSR and first client paint", () => {
    const html = renderToString(createElement(ThemeProvider, null, createElement(ThemePicker, { tr: (key) => key })));
    // Hydration-safe default: same markup on server and first client render;
    // the stored choice syncs after mount while the boot script holds paint.
    expect(html).toContain('value="system"');
    expect(html).toContain('aria-label="christmasTheme" aria-pressed="false"');
    expect(html).not.toContain('>christmasTheme<');
  });
});
