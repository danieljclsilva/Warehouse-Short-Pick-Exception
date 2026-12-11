"use client";

import { useState } from "react";
import { useVisibilityPolling } from "./use-visibility-polling";

type Worker = { id: string; displayName: string; role: string };

export function useWorkers(purpose: "checks" | "cases", enabled: boolean) {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [failed, setFailed] = useState(false);
  useVisibilityPolling(async () => {
    try {
      const byId = new Map<string, Worker>();
      for (let page = 1; ; page++) {
        const response = await fetch(`/api/operations/workers?purpose=${purpose}&page=${page}&pageSize=100`, { cache: "no-store" });
        if (!response.ok) throw new Error("Directory unavailable");
        const data = await response.json() as { users: Worker[]; more: boolean };
        for (const worker of data.users) byId.set(worker.id, worker);
        if (!data.more) break;
      }
      setWorkers([...byId.values()]);
      setFailed(false);
    } catch { setFailed(true); }
  }, 60_000, enabled);
  return { workers, failed };
}
