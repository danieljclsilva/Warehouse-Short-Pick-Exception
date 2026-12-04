"use client";

import type { ReactNode, RefObject } from "react";
import type { MessageKey } from "@/i18n/messages";

import { CaseTimeline, type CaseTimelineEvent, type CaseTimelineMessage } from "@/components/case-timeline";
import { elapsedWorkingMinutes, type WorkingHours } from "@/domain/working-hours";
import { buildErrorLogHref, errorLogBaseUrl, type ErrorLogItem } from "@/components/error-log-link";
import { useErrorLogUser, useErrorLogUserName } from "@/components/error-log-reminders";
import { removePending } from "@/components/error-log-storage";

type Translator = (key: MessageKey, values?: Record<string, string>) => string;

export function CaseDetailView({
  tr,
  id,
  tabIndex,
  panelRef,
  className = "",
  titleId,
  headingRef,
  orderNumber,
  phaseLabel,
  headingActions,
  summary,
  lines,
  linesClassName,
  showLinesHeading = false,
  afterLines,
  events,
  messages = [],
  formatTimestamp,
  timelinePagination,
  messageComposer,
  showTimeline = true,
  afterTimeline,
  errorLog,
}: {
  tr: Translator;
  id?: string;
  tabIndex?: number;
  panelRef?: RefObject<HTMLElement | null>;
  className?: string;
  titleId: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  orderNumber: string;
  phaseLabel: string;
  headingActions?: ReactNode;
  summary?: ReactNode;
  lines: ReactNode;
  linesClassName: string;
  showLinesHeading?: boolean;
  afterLines?: ReactNode;
  events: CaseTimelineEvent[];
  messages?: CaseTimelineMessage[];
  formatTimestamp: (value: string) => string;
  timelinePagination?: ReactNode;
  messageComposer?: ReactNode;
  showTimeline?: boolean;
  afterTimeline?: ReactNode;
  errorLog?: { caseId?: string; items: ReadonlyArray<ErrorLogItem> };
}) {
  const errorLogUser = useErrorLogUser();
  const errorLogUserName = useErrorLogUserName();
  const errorLogHref = errorLog ? buildErrorLogHref(errorLogBaseUrl, orderNumber, errorLog.items, errorLog.caseId, errorLogUserName) : null;
  return (
    <section
      ref={panelRef}
      id={id}
      tabIndex={tabIndex}
      className={`case-detail-view${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
    >
      <header className="case-detail-heading">
        <div>
          <p className="case-eyebrow">{tr("orderLabel")}</p>
          <h2 id={titleId} ref={headingRef} className="work-card-identifier">{orderNumber}</h2>
        </div>
        {headingActions ?? <span className="case-badges"><span className="case-phase">{phaseLabel}</span></span>}
      </header>
      {summary}
      {showLinesHeading ? <h3 className="case-detail-section-title">{tr("reportedItems")}</h3> : null}
      <div className={linesClassName} aria-label={tr("reportedItems")}>{lines}</div>
      {afterLines}
      {errorLogHref ? (
        <a className="secondary-button case-error-log-link" href={errorLogHref} target="_blank" rel="noopener noreferrer" onClick={() => { if (errorLog?.caseId) removePending(errorLogUser, errorLog.caseId); }}>{tr("openErrorLog")}</a>
      ) : null}
      {showTimeline ? (
        <section className="case-timeline-section" aria-label={tr("caseTimeline")}>
          <h3>{tr("caseTimeline")}</h3>
          <CaseTimeline events={events} messages={messages} tr={tr} formatDate={formatTimestamp} className="case-shared-timeline" />
          {timelinePagination}
          {messageComposer}
        </section>
      ) : null}
      {afterTimeline}
    </section>
  );
}

export function formatCaseElapsedTime(createdAt?: string, resolvedAt?: string | null, workingHours?: WorkingHours, now?: number) {
  if (!createdAt) return "—";
  const end = resolvedAt ? new Date(resolvedAt).getTime() : (now ?? Date.now());
  const minutes = elapsedWorkingMinutes(createdAt, end, workingHours, now ?? Date.now());
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

export function CaseSummaryCard({ tr, responsibleName, responsibleIdentifier, source, missingCount, elapsedTime }: {
  tr: Translator;
  responsibleName: string | null | undefined;
  responsibleIdentifier?: string | null;
  source?: string;
  missingCount?: number;
  elapsedTime: string;
}) {
  return (
    <section className="case-summary-card" aria-label={tr("caseDetails")}>
      <div><span>{tr("caseResponsible")}</span><strong>{responsibleName || "—"}</strong>{responsibleIdentifier ? <small>{tr("lineReporterId", { id: responsibleIdentifier })}</small> : null}</div>
      <div><span>{tr("caseSource")}</span><strong>{source ? tr(`source_${source}` as MessageKey) : "—"}</strong></div>
      <div><span>{tr("missingItemsLabel")}</span><strong>{missingCount ?? "—"}</strong></div>
      <div><span>{tr("caseElapsedTime")}</span><strong>{elapsedTime}</strong></div>
    </section>
  );
}
