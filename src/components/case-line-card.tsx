"use client";

import type { MessageKey } from "@/i18n/messages";
import { CaseStatusBadge } from "@/components/case-status-badge";
import { CaseTimeline, type CaseTimelineEvent, type CaseTimelineMessage } from "@/components/case-timeline";
import { ReplenishmentForm } from "@/components/replenishment-form";
import { ScanInput } from "@/components/scan-input";
import { retrievalReportKey } from "@/components/retrieval-card";
import { hasPendingRetrievalObligation, type RetrievalAlert } from "@/domain/case-display-status";

export type SharedTranslator = (key: MessageKey, values?: Record<string, string>) => string;

export type SharedCaseLine = {
  id: string;
  version?: number;
  resolutionCode?: string | null;
  location: string;
  sku: string;
  quantity: number;
  state: string;
  discoveredLocation?: string | null;
  retrievalLocation?: string;
  retrievalState?: string | null;
  retrievalAlert?: RetrievalAlert;
  replenishmentState?: string | null;
  replenishmentNote?: string | null;
  replenishmentActorName?: string | null;
  retrievalResponsibleName?: string | null;
  responsibleName?: string | null;
  reporterName?: string | null;
  reporterIdentifier?: string | null;
  displayStatus?: string | null;
};

export type SharedLineProjection = {
  lineId: string;
  displayStatus: string;
  replenishment?: { state: string; note?: string | null; actorName?: string | null; at?: string | null } | null;
  nextActionCode?: string | null;
  actionOwnerName?: string | null;
  blockingReasonCode?: string | null;
};

export type SharedLineActions = {
  canRecordReplenishment: boolean;
  canResolveStock?: boolean;
  canRetrieve: boolean;
  canReportLocation: boolean;
  canRequestCheck?: boolean;
  busyId: string;
  onStockActionStart?: () => void;
  onSaved: (message: string) => void | Promise<void>;
  onRetrieve: (lineId: string, result: "RETRIEVED" | "FAILED") => void;
  onRequestCheck?: (lineId: string) => void | Promise<void>;
  reportForm: (lineId: string) => React.ReactNode;
};

function lineStatus(line: SharedCaseLine, projections: Map<string, SharedLineProjection>): string {
  return projections.get(line.id)?.displayStatus ?? line.displayStatus ?? line.state;
}

export function SharedCaseLineCard({
  tr,
  caseId,
  casePhase,
  line,
  projections,
  actions,
  showRetrievalNotRequired = true,
  deliveryLocation,
  additionalDetails,
}: {
  tr: SharedTranslator;
  caseId: string;
  casePhase: string;
  line: SharedCaseLine;
  projections: Map<string, SharedLineProjection>;
  actions: SharedLineActions;
  showRetrievalNotRequired?: boolean;
  deliveryLocation?: string | null;
  additionalDetails?: React.ReactNode;
}) {
  const status = line.resolutionCode === "NO_STOCK" ? "NO_STOCK" : lineStatus(line, projections);
  const projection = projections.get(line.id);
  const replenishment = (projection?.replenishment?.state ?? line.replenishmentState ?? "NONE").toUpperCase();
  const replenishmentNote = projection?.replenishment?.note ?? line.replenishmentNote ?? null;
  const replenishmentActor = projection?.replenishment?.actorName ?? line.replenishmentActorName ?? null;
  const retrieval = (line.retrievalState ?? "NOT_REQUIRED").toUpperCase();
  const isClosed = casePhase === "CLOSED";
  const isTerminal = line.state === "RESOLVED" || line.state === "CANCELLED" || isClosed;
  // Completed replenishment materializes a pending physical-retrieval obligation
  // even when the main line state is not FOUND (checked by actual metadata).
  const retrievalPending = !isClosed && actions.canRetrieve
    && hasPendingRetrievalObligation({ state: line.state, retrievalState: retrieval, replenishmentState: replenishment });
  const reported = retrievalPending && retrieval === "FAILED";
  const pickup = line.retrievalLocation ?? line.discoveredLocation ?? line.location;
  const dropOff = casePhase === "STAGED" && deliveryLocation
    ? <p className="retrieval-instructions">{tr("retrievalDropOff", { location: deliveryLocation })}</p> : null;
  const waiting = replenishment === "WAITING" && !isTerminal;
  const showWriter = (actions.canRecordReplenishment || actions.canResolveStock) && !isTerminal;
  const report = actions.canReportLocation && !isTerminal && !waiting && actions.reportForm(line.id);
  const requestCheck = !isTerminal && (actions.canRequestCheck ?? false) && projection?.nextActionCode === "REQUEST_CHECK"
    && line.state === "OPEN" && replenishment === "NONE";
  return (
    <div className={retrievalPending ? "retrieval-line" : undefined}>
      <div className="shared-case-line-heading">
        <div className="shared-case-line-product">
          {!reported && <strong className="work-card-identifier">{retrievalPending ? tr("collectFrom", { location: pickup }) : line.location}</strong>}
          <span className="shared-case-line-sku"><span className="work-card-identifier">{line.sku}</span> ×{line.quantity}</span>
        </div>
        <CaseStatusBadge kind="line" status={status} retrievalState={line.retrievalState} tr={tr} />
      </div>
      {!retrievalPending && !waiting && status !== "NO_STOCK" && line.discoveredLocation ? <p className="case-discovered-location">{tr("newLocation" as MessageKey)}: <strong className="work-card-identifier">{line.discoveredLocation}</strong></p> : null}
      {!waiting && line.responsibleName && !line.retrievalResponsibleName ? <p><span className="responsible-badge">{tr(line.state === "CHECKING" ? "checkerByName" : "ownerByName", { name: line.responsibleName })}</span></p> : null}
      {!waiting && !reported && line.retrievalResponsibleName ? <p><span className="responsible-badge">{tr("retrieverByName", { name: line.retrievalResponsibleName })}</span></p> : null}
      {additionalDetails}
      {replenishment !== "NONE" ? <p className="replenishment-badge" data-state={replenishment}>{tr(`replenishmentState${replenishment}` as MessageKey)}{!retrievalPending && replenishmentNote ? ` · ${replenishmentNote}` : ""}{replenishmentActor ? ` · ${replenishmentActor}` : ""}</p> : null}
      {retrievalPending && (reported || line.discoveredLocation || replenishmentNote) && (
        <details className="retrieval-details" key={pickup}>
          <summary>{tr("retrievalDetails")}</summary>
          {reported && line.retrievalResponsibleName && <p>{tr("lineRetriever")}: {line.retrievalResponsibleName}</p>}
          {(reported || pickup !== line.location) && <p>{tr("lineOriginalLocation")}: {line.location}</p>}
          {reported && line.discoveredLocation && <p>{tr("lineKnownNewLocation")}: {line.discoveredLocation}</p>}
          {replenishmentNote && <p>{tr("replenishmentNoteLabel")}: {replenishmentNote}</p>}
        </details>
      )}
      {showRetrievalNotRequired && !showWriter && !waiting && !isTerminal && retrieval === "NOT_REQUIRED" && casePhase !== "STAGED" ? <p className="retrieval-badge" data-state="NOT_REQUIRED">{tr("retrievalNotRequired")}</p> : null}
      {showWriter ? (
        <ReplenishmentForm key={line.version} tr={tr} caseId={caseId} lineId={line.id} sku={line.sku}
          location={line.location} discoveredLocation={line.discoveredLocation} pickupLocation={pickup} version={line.version}
          currentState={replenishment} canRecord={actions.canRecordReplenishment}
          canResolve={Boolean(actions.canResolveStock)} canReportLocation={actions.canReportLocation}
          onStockActionStart={actions.onStockActionStart} onSaved={actions.onSaved}>
          {report}
        </ReplenishmentForm>
      ) : report}
      {requestCheck && actions.onRequestCheck ? (
        <div className="check-card-actions">
          <button className="secondary-button" type="button" disabled={Boolean(actions.busyId)} onClick={() => void actions.onRequestCheck?.(line.id)}>{tr("requestAnotherCheck")}</button>
        </div>
      ) : null}
      {reported ? <>
        <p className="retrieval-report">{tr(retrievalReportKey(line.retrievalAlert))}</p>
        <details className="retrieval-details">
          <summary>{tr("retrievalCollectedLater")}</summary>
          {dropOff}
          <button className="primary-button" type="button" disabled={Boolean(actions.busyId)} onClick={() => actions.onRetrieve(line.id, "RETRIEVED")}>{tr("confirmRetrieved")}</button>
        </details>
      </> : retrievalPending && <>
        {dropOff}
        <div className="check-card-actions">
          <button className="secondary-button" type="button" disabled={Boolean(actions.busyId)} onClick={() => actions.onRetrieve(line.id, "FAILED")}>{tr("reportRetrievalFailed")}</button>
          <button className="primary-button" type="button" disabled={Boolean(actions.busyId)} onClick={() => actions.onRetrieve(line.id, "RETRIEVED")}>{tr("confirmRetrieved")}</button>
        </div>
      </>}
    </div>
  );
}

export function SharedInlineLocationForm({ tr, placeholder, value, onChange, onSubmit }: {
  tr: SharedTranslator;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <form
      className="check-complete-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label className="form-field">
        <span>{tr("reportLocationAction")}</span>
        <ScanInput required autoCapitalize="characters" value={value} onChange={onChange} tr={tr} scanKind="location" fieldLabel={tr("reportLocationAction")} placeholder={placeholder} />
      </label>
      <button type="submit" className="secondary-button">{tr("reportLocationAction")}</button>
    </form>
  );
}

export function SharedCaseTimeline({ tr, events, messages, formatDate, className }: {
  tr: SharedTranslator;
  events: CaseTimelineEvent[];
  messages: CaseTimelineMessage[];
  formatDate: (value: string) => string;
  className: string;
}) {
  return <CaseTimeline events={events} messages={messages} tr={tr} formatDate={formatDate} className={className} />;
}
