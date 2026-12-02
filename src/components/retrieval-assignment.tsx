"use client";

import { useEffect, useState } from "react";
import type { SharedTranslator } from "@/components/case-line-card";
import { PaginationControls, type PageMeta } from "@/components/pagination-controls";

type AssigneePage = PageMeta & { users: Array<{ id: string; displayName: string }> };

export function RetrievalAssignment({ tr, caseId, lineId, busy, onAssign }: {
  tr: SharedTranslator;
  caseId: string;
  lineId: string;
  busy: boolean;
  onAssign: (path: string, userId: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<AssigneePage | null>(null);
  const [failed, setFailed] = useState(false);
  const [userId, setUserId] = useState("");
  const path = `/api/cases/${caseId}/lines/${lineId}/retrieval-assignment`;

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    void fetch(`${path}?page=${page}`, { cache: "no-store", signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Cannot load retrieval workers");
        const data = await response.json() as AssigneePage;
        if (!request.signal.aborted) setResult(data);
      })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [open, page, path]);

  const reset = (nextPage: number) => {
    setPage(nextPage);
    setUserId("");
    setResult(null);
    setFailed(false);
  };
  if (!open) return <button className="secondary-button" type="button" disabled={busy} onClick={() => { reset(1); setOpen(true); }}>{tr("assignRetrieval")}</button>;
  return <form className="check-complete-form" onSubmit={(event) => {
    event.preventDefault();
    if (!busy && userId) void onAssign(path, userId).then((saved) => { if (saved) setOpen(false); });
  }}>
    {failed ? <p role="alert">{tr("retrievalAssigneesLoadFailed")}</p> : !result ? <p role="status">{tr("loadingCases")}</p> : result.users.length === 0 ? <p>{tr("noRetrievalAssignees")}</p> : (
      <>
        <label className="form-field">
          <span>{tr("selectWorker")}</span>
          <select required disabled={busy} value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">{tr("selectWorker")}</option>
            {result.users.map((user) => <option key={user.id} value={user.id}>{user.displayName}</option>)}
          </select>
        </label>
        {result.totalPages > 1 && <PaginationControls tr={tr} meta={result} onPage={reset} loading={busy} />}
      </>
    )}
    <div className="check-card-actions">
      <button className="secondary-button" type="button" disabled={busy} onClick={() => setOpen(false)}>{tr("cancel")}</button>
      {result?.users.length ? <button className="primary-button" type="submit" disabled={busy || !userId}>{tr(busy ? "saving" : "assignRetrieval")}</button> : null}
    </div>
  </form>;
}
