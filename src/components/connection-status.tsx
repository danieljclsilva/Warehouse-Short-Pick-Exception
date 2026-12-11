"use client";

import { createContext, useCallback, useContext, useEffect, useId, useState } from "react";
import type { Locale, MessageKey } from "@/i18n/messages";

type Source = { ok: boolean; last: number | null };
type Report = (id: string, ok: boolean | null) => void;
export const ConnectionContext = createContext<Report>(() => {});

export function useConnectionSources() {
  const [sources, setSources] = useState<Record<string, Source>>({});
  const report = useCallback<Report>((id, ok) => {
    const now = Date.now();
    setSources(previous => {
      const next = { ...previous };
      if (ok === null) delete next[id];
      else next[id] = { ok, last: ok ? now : previous[id]?.last ?? null };
      return next;
    });
  }, []);
  return { sources, report };
}

export function useConnectionReporter(enabled: boolean) {
  const report = useContext(ConnectionContext);
  const id = useId();
  useEffect(() => {
    if (enabled) return () => report(id, null);
  }, [enabled, id, report]);
  return useCallback((ok: boolean) => report(id, ok), [id, report]);
}

export function ConnectionStatus({ sources, locale, tr }: {
  sources: Record<string, Source>;
  locale: Locale;
  tr: (key: MessageKey, values?: Record<string, string>) => string;
}) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, []);
  const live = Object.entries(sources).filter(([id]) => id !== "badge").map(([, source]) => source);
  const feeds = live.length ? live : Object.values(sources);
  const stale = feeds.some(feed => !feed.ok);
  const last = feeds.length ? Math.min(...feeds.map(feed => feed.last ?? 0)) : 0;
  const time = last ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(last) : "";
  const state = offline ? tr("offlineStatus") : stale ? tr("syncDelayed") : !last ? tr("syncPending") : "";
  return <span className="connection-status" data-stale={offline || stale}>
    {state && <span role="status">{state}</span>}
    {last > 0 && <span>{tr("lastSync", { time })}</span>}
  </span>;
}
