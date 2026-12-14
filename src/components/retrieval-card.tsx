"use client";

import type { RetrievalAlert } from "@/domain/case-display-status";
import type { MessageKey } from "@/i18n/messages";
import type { SharedTranslator } from "@/components/case-line-card";
import type { PageMeta } from "@/components/pagination-controls";

export type SavedRetrieval = {
  caseId: string;
  lineId: string;
  retrievalState: "FAILED" | "RETRIEVED";
  lineState: string;
  retrievalAlert: RetrievalAlert;
};

export function retrievalReportKey(alert?: RetrievalAlert): MessageKey {
  if (alert === "TEAM_LEADER") return "retrievalLeaderNotified";
  if (alert === "TEAM") return "retrievalTeamNotified";
  return "retrievalReportSaved";
}

// Apply the committed response even if the subsequent case refresh fails.
export function withSavedRetrieval<T extends { id: string; lines: { id: string }[]; lineProjections?: { lineId: string }[] }>(record: T, saved: SavedRetrieval): T {
  if (record.id !== saved.caseId) return record;
  const displayStatus = saved.retrievalState === "FAILED" ? "RETRIEVAL_FAILED" : "RETRIEVED";
  return {
    ...record,
    lines: record.lines.map(line => line.id !== saved.lineId ? line : {
      ...line, state: saved.lineState, retrievalState: saved.retrievalState, retrievalAlert: saved.retrievalAlert, displayStatus,
    }),
    lineProjections: record.lineProjections?.map(entry => entry.lineId === saved.lineId ? { ...entry, displayStatus } : entry),
  };
}

export type RetrievalItem = {
  caseId: string;
  lineId: string;
  orderNumber: string;
  casePhase: string;
  physicalLocation: string | null;
  discoveredLocation: string | null;
  retrievalLocation: string;
  sku: string;
  quantity: number;
  retrievalState: string;
};

export type RetrievalPage = PageMeta & { retrievals: RetrievalItem[] };

export function removePickup(page: RetrievalPage, lineId: string): RetrievalPage {
  const retrievals = page.retrievals.filter(item => item.lineId !== lineId);
  if (retrievals.length === page.retrievals.length) return page;
  const total = page.total - 1;
  return { ...page, retrievals, total, totalPages: Math.max(1, Math.ceil(total / page.pageSize)) };
}

export function RetrievalCard({ item, tr, busy, onOpenCase, onRetrieve }: {
  item: RetrievalItem;
  tr: SharedTranslator;
  busy: boolean;
  onOpenCase: () => void;
  onRetrieve: (result: "RETRIEVED" | "FAILED") => void;
}) {
  if (item.retrievalState === "FAILED") return null;
  return (
    <article className="check-card">
      <div className="check-card-head">
        <strong>{tr("orderLabel")} <span className="work-card-identifier">{item.orderNumber}</span></strong>
        <span>{tr("retrievalPending")}</span>
      </div>
      <p className="check-card-item">
        <strong><span className="work-card-identifier">{tr("collectFrom", { location: item.retrievalLocation })}</span></strong>
        <span><span className="work-card-identifier">{item.sku}</span> ×{item.quantity}</span>
      </p>
      {item.casePhase === "STAGED" && item.physicalLocation && (
        <p className="check-card-meta">{tr("retrievalDropOff", { location: item.physicalLocation })}</p>
      )}
      <button className="check-detail-button" type="button" disabled={busy} onClick={onOpenCase}>{tr("openCase")}</button>
      <div className="check-card-actions">
        <button className="secondary-button" type="button" disabled={busy} onClick={() => onRetrieve("FAILED")}>{tr("reportRetrievalFailed")}</button>
        <button className="primary-button" type="button" disabled={busy} onClick={() => onRetrieve("RETRIEVED")}>{tr("confirmRetrieved")}</button>
      </div>
    </article>
  );
}
