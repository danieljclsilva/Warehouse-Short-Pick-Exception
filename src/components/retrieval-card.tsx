"use client";

import type { SharedTranslator } from "@/components/case-line-card";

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

export function RetrievalCard({ item, tr, busy, onOpenCase, onRetrieve }: {
  item: RetrievalItem;
  tr: SharedTranslator;
  busy: boolean;
  onOpenCase: () => void;
  onRetrieve: (result: "RETRIEVED" | "FAILED") => void;
}) {
  return (
    <article className="check-card">
      <div className="check-card-head">
        <strong>{tr("orderLabel")} <span className="work-card-identifier">{item.orderNumber}</span></strong>
        <span>{tr(item.retrievalState === "FAILED" ? "retrievalFailed" : "retrievalPending")}</span>
      </div>
      <p className="check-card-item">
        <strong>{item.discoveredLocation ? `${tr("newLocation")} · ` : ""}<span className="work-card-identifier">{item.retrievalLocation}</span></strong>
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
