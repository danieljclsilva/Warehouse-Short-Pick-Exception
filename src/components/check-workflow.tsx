"use client";

import { useWorkers } from "./use-workers";
import { mergeTimeline } from "./case-navigation";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale, MessageKey } from "@/i18n/messages";
import { LiveRefreshStatus } from "@/components/live-refresh-status";
import { ScanInput } from "@/components/scan-input";
import { hasPendingRetrievalObligation } from "@/domain/case-display-status";
import { useLiveRefresh } from "@/components/use-live-refresh";
import { PaginationControls } from "@/components/pagination-controls";
import type { CaseTimelineEvent, CaseTimelineMessage } from "@/components/case-timeline";
import type { WorkingHours } from "@/domain/working-hours";
import { CaseDetailView, CaseSummaryCard, formatCaseElapsedTime } from "@/components/case-detail-view";
import { SharedCaseLineCard, SharedInlineLocationForm } from "@/components/case-line-card";
import { CaseStatusBadge } from "@/components/case-status-badge";
import { aggregateCaseDisplayStatus } from "@/domain/case-display-status";
import { RetrievalCard, removePickup, retrievalReportKey, withSavedRetrieval, type RetrievalItem, type RetrievalPage, type SavedRetrieval } from "@/components/retrieval-card";

type Check = {
  id: string;
  caseId: string;
  lineId: string;
  orderNumber: string;
  casePhase: string;
  location: string;
  sku: string;
  quantity: number;
  status: string;
  assignedToUserId: string | null;
  claimedByUserId: string | null;
  assigneeName: string | null;
  assignedByName: string | null;
  assignedAt: string | null;
  claimedAt: string | null;
  startedAt: string | null;
  createdAt: string | null;
};
type CaseDetail = {
  id: string; orderNumber: string; phase: string; physicalState: string; physicalLocation: string | null;
  createdAt?: string; resolvedAt?: string | null; workingHours?: WorkingHours; responsibleName?: string | null; responsibleIdentifier?: string | null; source?: string; missingCount?: number;
  lines: Array<{ id: string; location: string; sku: string; quantity: number; state: string; displayStatus?: string | null; discoveredLocation: string | null; retrievalLocation?: string; retrievalState?: string | null; retrievalResponsibleUserId?: string | null; retrievalResponsibleName?: string | null; replenishmentState?: string | null; replenishmentNote?: string | null; replenishmentActorName?: string | null; responsibleName: string | null; reporterName?: string | null; reporterIdentifier?: string | null }>;
  checks: Array<{ id: string; shortPickLineId: string; status: string; assignedToUserId?: string | null; claimedByUserId?: string | null }>;
  events: Array<{ id: string; eventType: string; actorName: string | null; createdAt: string; completionCode?: string | null; discoveredLocation?: string | null; originalLocation?: string | null; taskId?: string | null; resultMessage?: string | null }>;
  eventsPagination?: { total: number; page: number; pageSize: number; totalPages: number } | null;
  messages: CaseTimelineMessage[];
};
type Props = {
  userId: string;
  locale: Locale;
  tr: (key: MessageKey, values?: Record<string, string>) => string;
  canViewAvailable: boolean;
  canClaim: boolean;
  canComplete: boolean;
  canAssign: boolean;
  canReassign: boolean;
  canRetrieve: boolean;
  canRetrieveForOthers?: boolean;
  canMessage: boolean;
  canResolveStock?: boolean;
  canRecordReplenishment?: boolean;
  canReportLocation?: boolean;
  canViewAllOpenCases?: boolean;
  focusedCaseId?: string | null;
  focusedLineId?: string | null;
  focusedNonce?: number;
  onFocusConsumed?: () => void;
  onFocusedClose?: () => void;
};

async function readJson(response: Response) {
  return (await response.json().catch(() => ({}))) as {
    code?: string; checks?: Check[]; items?: Check[]; retrievals?: RetrievalItem[]; retrieval?: SavedRetrieval; case?: CaseDetail;
    nextCursor?: string | null; total?: number; page?: number; pageSize?: number; totalPages?: number;
  };
}

function withReplenishmentProjection(caseDetail: CaseDetail): CaseDetail {
  const raw = caseDetail as CaseDetail & { lineProjections?: Array<{ lineId: string; displayStatus?: string; replenishment?: { state?: string; note?: string | null; actorName?: string | null }; nextActionCode?: string; actionOwnerName?: string | null; blockingReasonCode?: string | null }> };
  if (!raw.lineProjections) return caseDetail;
  const projectedByLineId: Record<string, { displayStatus?: string; replenishmentState?: string; replenishmentNote?: string | null; replenishmentActorName?: string | null; nextActionCode?: string; actionOwnerName?: string | null; blockingReasonCode?: string | null }> = {};
  for (const entry of raw.lineProjections) {
    if (entry && typeof entry.lineId === "string") projectedByLineId[entry.lineId] = { displayStatus: entry.displayStatus, replenishmentState: entry.replenishment?.state, replenishmentNote: entry.replenishment?.note ?? null, replenishmentActorName: entry.replenishment?.actorName ?? null, nextActionCode: entry.nextActionCode, actionOwnerName: entry.actionOwnerName ?? null, blockingReasonCode: entry.blockingReasonCode ?? null };
  }
  return { ...raw, lines: raw.lines.map((line) => {
    const projected = projectedByLineId[line.id];
    if (!projected) return line;
    return { ...line, displayStatus: projected.displayStatus ?? line.displayStatus, replenishmentState: projected.replenishmentState ?? line.replenishmentState, replenishmentNote: projected.replenishmentNote ?? line.replenishmentNote, replenishmentActorName: projected.replenishmentActorName ?? line.replenishmentActorName, nextActionCode: projected.nextActionCode, actionOwnerName: projected.actionOwnerName, blockingReasonCode: projected.blockingReasonCode } as CaseDetail["lines"][number] & { nextActionCode?: string; actionOwnerName?: string | null; blockingReasonCode?: string | null };
  }) };
}
type DetailProjection = { lineId: string; displayStatus?: string; replenishment?: { state?: string; note?: string | null; actorName?: string | null } | null; nextActionCode?: string; actionOwnerName?: string | null; blockingReasonCode?: string | null };

function rawProjections(caseDetail: CaseDetail): DetailProjection[] | null {
  const raw = caseDetail as CaseDetail & { lineProjections?: DetailProjection[] };
  return Array.isArray(raw.lineProjections) ? raw.lineProjections : null;
}
function formatCheckAge(iso: string): string {
  const elapsedMs = Date.now() - Date.parse(iso);
  const totalMinutes = Math.max(0, Math.floor(elapsedMs / 60000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 48) return `${totalHours}h ${totalMinutes % 60}m`;
  return `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`;
}

function CheckSectionPager({ tr, page, meta, onPage }: {
  tr: (key: MessageKey, values?: Record<string, string>) => string;
  page: number;
  meta: { total: number; nextCursor: string | null };
  onPage: (page: number) => void;
}) {
  const canBack = page > 1;
  const canNext = meta.nextCursor !== null;
  if (meta.total === 0) return null;
  if (!canBack && !canNext) return <p className="pagination-total" aria-live="polite">{tr("paginationTotal", { count: String(meta.total) })}</p>;
  return (
    <nav className="pagination-controls" aria-label={tr("paginationLabel")}>
      <button type="button" className="pagination-prev" onClick={() => onPage(page - 1)} disabled={!canBack}>
        {tr("paginationPrevious")}
      </button>
      <span className="pagination-total" aria-live="polite">{tr("paginationTotal", { count: String(meta.total) })}</span>
      <button type="button" className="pagination-next" onClick={() => onPage(page + 1)} disabled={!canNext}>
        {tr("paginationNext")}
      </button>
    </nav>
  );
}

export function CheckWorkflow({ userId, locale, tr, canViewAvailable, canClaim, canComplete, canAssign, canReassign, canRetrieve, canRetrieveForOthers = false, canMessage, canResolveStock = false, canRecordReplenishment = false, canReportLocation = false, canViewAllOpenCases = false, focusedCaseId, focusedLineId = null, focusedNonce, onFocusConsumed, onFocusedClose }: Props) {
  const [available, setAvailable] = useState<Check[]>([]);
  const [mine, setMine] = useState<Check[]>([]);
  const [active, setActive] = useState<Check[]>([]);
  const [availableMeta, setAvailableMeta] = useState<{ total: number; nextCursor: string | null }>({ total: 0, nextCursor: null });
  const [mineMeta, setMineMeta] = useState<{ total: number; nextCursor: string | null }>({ total: 0, nextCursor: null });
  const [activeMeta, setActiveMeta] = useState<{ total: number; nextCursor: string | null }>({ total: 0, nextCursor: null });
  const [retrievalMeta, setRetrievalMeta] = useState<RetrievalPage>({ retrievals: [], total: 0, page: 1, pageSize: 20, totalPages: 1 });
  const { retrievals } = retrievalMeta;
  const [detailTimelinePages, setDetailTimelinePages] = useState<Record<string, number>>({});
  const detailTimelineRef = useRef(detailTimelinePages);
  const [cursorStacks, setCursorStacks] = useState<{ available: Array<string | null>; mine: Array<string | null>; active: Array<string | null> }>({ available: [null], mine: [null], active: [null] });
  const [checkPages, setCheckPages] = useState({ available: 1, mine: 1, active: 1 });
  const cursorStacksRef = useRef(cursorStacks);
  useEffect(() => { cursorStacksRef.current = cursorStacks; }, [cursorStacks]);
  const checkPagesRef = useRef(checkPages);
  useEffect(() => { checkPagesRef.current = checkPages; }, [checkPages]);
  const { workers, failed: workersFailed } = useWorkers("checks", canAssign || canReassign);
  const [selectedWorkers, setSelectedWorkers] = useState<Record<string, string>>({});
  const [completionTaskId, setCompletionTaskId] = useState("");
  const [completionCode, setCompletionCode] = useState<"FOUND" | "FOUND_AT_ORIGINAL" | "NOT_FOUND" | "WRONG_LOCATION" | "OTHER">("FOUND");
  const [discoveredLocation, setDiscoveredLocation] = useState("");
  const [resultMessage, setResultMessage] = useState("");
  const [busyId, setBusyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const errorAlert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorAlert.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [message, setMessage] = useState("");
  const [reportLocationLineId, setReportLocationLineId] = useState<string | null>(null);
  const [reportLocationValue, setReportLocationValue] = useState("");
  // Success confirmations dismiss themselves; errors stay until the next action.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => { detailTimelineRef.current = detailTimelinePages; }, [detailTimelinePages]);
  const detailRef = useRef<HTMLElement | null>(null);
  const scrolledDetailId = useRef<string | null>(null);

  const retrievalPageRef = useRef(retrievalMeta.page);
  useEffect(() => { retrievalPageRef.current = retrievalMeta.page; }, [retrievalMeta.page]);
  const requests = useRef({ available: 0, mine: 0, active: 0, retrievals: 0 });
  const retrievalRevision = useRef(0);
  const loadSection = useCallback(async function readSection(scope: "available" | "mine" | "active", page: number): Promise<void> {
    const request = ++requests.current[scope];
    const history = cursorStacksRef.current[scope];
    const cursor = page > 1 ? history[page - 1] ?? null : null;
    const url = cursor
      ? `/api/checks?scope=${scope}&limit=20&cursor=${encodeURIComponent(cursor)}`
      : `/api/checks?scope=${scope}&limit=20`;
    const response = await fetch(url, { cache: "no-store" });
    const body = await readJson(response) as { checks?: Check[]; items?: Check[]; nextCursor?: string | null; total?: number };
    if (!response.ok) throw new Error(tr("checkActionFailed"));
    if (request !== requests.current[scope]) return;
    const items = body.checks || body.items || [];
    const nextCursor = body.nextCursor ?? null;
    const total = typeof body.total === "number" ? body.total : items.length;
    if (page > 1 && !items.length) return readSection(scope, 1);
    if (scope === "available") { setAvailable(items); setAvailableMeta({ total, nextCursor }); }
    if (scope === "mine") { setMine(items); setMineMeta({ total, nextCursor }); }
    if (scope === "active") { setActive(items); setActiveMeta({ total, nextCursor }); }
    setCursorStacks((current) => {
      const next = [...current[scope]];
      if (nextCursor) next[page] = nextCursor;
      else next.length = page;
      return { ...current, [scope]: next };
    });
    setCheckPages((current) => ({ ...current, [scope]: page }));
  }, [tr]);
  const loadRetrievals = useCallback(async function readRetrievals(nextPage = 1): Promise<void> {
    const request = ++requests.current.retrievals;
    const response = await fetch(`/api/retrievals?page=${nextPage}&pageSize=20`, { cache: "no-store" });
    const body = await readJson(response);
    if (!response.ok) throw new Error(tr("checkActionFailed"));
    if (request !== requests.current.retrievals) return;
    if (nextPage > 1 && !body.retrievals?.length) return readRetrievals(1);
    setRetrievalMeta({
      retrievals: body.retrievals ?? [],
      total: typeof body.total === "number" ? body.total : (body.retrievals || []).length,
      page: typeof body.page === "number" && body.page >= 1 ? body.page : nextPage,
      pageSize: typeof body.pageSize === "number" && body.pageSize >= 1 ? body.pageSize : 20,
      totalPages: typeof body.totalPages === "number" && body.totalPages >= 1 ? body.totalPages : 1,
    });
  }, [tr]);
  const load = useCallback(async () => {
    try {
      if (canViewAvailable) await loadSection("available", checkPagesRef.current.available > 0 ? checkPagesRef.current.available : 1);
      if (canComplete) await loadSection("mine", checkPagesRef.current.mine > 0 ? checkPagesRef.current.mine : 1);
      if (canReassign) await loadSection("active", checkPagesRef.current.active > 0 ? checkPagesRef.current.active : 1);
      if (canRetrieve) await loadRetrievals(retrievalPageRef.current);
      return true;
    } catch {
      return false;
    } finally {
      setLoading(false);
    }
  }, [canViewAvailable, canComplete, canReassign, canRetrieve, loadSection, loadRetrievals]);
  const closeDetail = useCallback(() => {
    setCompletionTaskId("");
    setError("");
    setDetail(null);
    setMessage("");
    setReportLocationLineId(null);
    setReportLocationValue("");
    onFocusedClose?.();
  }, [onFocusedClose]);
  const refreshLiveData = useCallback(async () => {
    if (!await load()) throw new Error("refresh failed");
    if (detail) {
      const revision = retrievalRevision.current;
      const timelinePage = detailTimelineRef.current[detail.id] ?? 1;
      const response = await fetch(`/api/cases/${encodeURIComponent(detail.id)}?page=${timelinePage}&pageSize=50`, { cache: "no-store" });
      if (response.status === 403) {
        setDetail((current) => current?.id === detail.id ? null : current);
        return;
      }
      const body = await readJson(response);
      if (revision !== retrievalRevision.current) return;
      if (!response.ok || !body.case) throw new Error("refresh failed");
      const updated = withReplenishmentProjection(body.case);
      setDetail(current => current?.id === detail.id && (current.eventsPagination?.page ?? 1) === timelinePage ? mergeTimeline(current, updated) : current);
    }
  }, [detail, load]);
  const liveState = useLiveRefresh(refreshLiveData);

  const detailId = detail?.id;
  const openDetails = useCallback(async (caseId: string, timelinePage = 1, onAccessLost?: () => void) => {
    setError("");
    try {
      const response = await fetch(`/api/cases/${caseId}?page=${timelinePage}&pageSize=50`, { cache: "no-store" });
      if (response.status === 403 && onAccessLost) { onAccessLost(); return; }
      const body = await readJson(response);
      if (!response.ok || !body.case) throw new Error(tr("caseLoadError"));
      setDetailTimelinePages((current) => ({ ...current, [caseId]: timelinePage }));
      if (detailId !== caseId) {
        setMessage("");
        setReportLocationLineId(null);
        setReportLocationValue("");
        setCompletionTaskId("");
      }
      const record = withReplenishmentProjection(body.case as CaseDetail);
      setDetail(current => mergeTimeline(current, record));
    } catch { setError(tr("caseLoadError")); }
  }, [detailId, tr]);
  const focusConsumedRef = useRef(0);
  const focusedLineRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focusedCaseId || !focusedNonce || focusConsumedRef.current === focusedNonce) return;
    focusConsumedRef.current = focusedNonce;
    void openDetails(focusedCaseId).finally(() => { onFocusConsumed?.(); });
  }, [focusedCaseId, focusedNonce, onFocusConsumed, openDetails]);
  useEffect(() => {
    if (!detail || scrolledDetailId.current === detail.id) return;
    scrolledDetailId.current = detail.id;
    const lineTarget = focusedLineId && detail.id === focusedCaseId
      ? detailRef.current?.querySelector(`[data-line-id="${CSS.escape(focusedLineId)}"]`)
      : null;
    if (lineTarget instanceof HTMLElement) {
      lineTarget.scrollIntoView({ block: "start" });
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    detailRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    detailRef.current?.focus({ preventScroll: true });
  }, [detail, focusedCaseId, focusedLineId]);
  useEffect(() => { if (!detail) scrolledDetailId.current = null; }, [detail]);

  const mutate = async (id: string, path: string, method: "POST" | "PATCH", body?: unknown) => {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(path, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await readJson(response);
      if (!response.ok) {
        setError(tr(data.code === "CHECK_CAPACITY_REACHED" ? "checkCapacityReached" : "checkActionFailed"));
        return false;
      }
      const saved = data.retrieval;
      if (saved) {
        retrievalRevision.current++;
        requests.current.retrievals++;
        setRetrievalMeta(current => removePickup(current, saved.lineId));
        setDetail(current => current && withSavedRetrieval(current, saved));
        setNotice(tr(saved.retrievalState === "FAILED" ? retrievalReportKey(saved.retrievalAlert) : "event_RETRIEVAL_CONFIRMED"));
      } else {
        setNotice(tr("checkActionSaved"));
      }
      setCompletionTaskId("");
      setDiscoveredLocation("");
      setResultMessage("");
      await load();
      if (detail) await openDetails(detail.id, detailTimelineRef.current[detail.id] ?? 1, closeDetail);
      return true;
    } catch (cause) {
      setError(tr(cause instanceof TypeError ? "submissionUnconfirmed" : "checkActionFailed"));
      return false;
    } finally {
      setBusyId("");
    }
  };

  const workerSelect = (taskId: string) => (
    <select className="check-worker-select" aria-label={tr("selectWorker")} value={selectedWorkers[taskId] || ""}
      onChange={(event) => setSelectedWorkers((current) => ({ ...current, [taskId]: event.target.value }))}>
      <option value="">{tr("selectWorker")}</option>
      {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.displayName}</option>)}
    </select>
  );
  const renderCompletion = (taskId: string) => completionTaskId === taskId ? (
        <form className="check-complete-form" onSubmit={(event) => { event.preventDefault(); void mutate(taskId, `/api/checks/${taskId}/complete`, "POST", { code: completionCode, ...(completionCode === "FOUND" ? { discoveredLocation } : {}), ...(resultMessage.trim() ? { message: resultMessage.trim() } : {}) }); }}>
          <label className="form-field"><span>{tr("completionResult")}</span><select value={completionCode} onChange={(event) => setCompletionCode(event.target.value as typeof completionCode)}>
            <option value="FOUND">{tr("foundResult")}</option><option value="FOUND_AT_ORIGINAL">{tr("foundAtOriginalOption")}</option><option value="NOT_FOUND">{tr("notFoundResult")}</option><option value="WRONG_LOCATION">{tr("wrongLocationResult")}</option><option value="OTHER">{tr("otherResult")}</option>
          </select></label>
          {completionCode === "FOUND" && <label className="form-field"><span>{tr("newLocation")}</span><ScanInput required autoCapitalize="characters" value={discoveredLocation} onChange={setDiscoveredLocation} tr={tr} scanKind="location" fieldLabel={tr("newLocation")} /></label>}
          <label className="form-field"><span>{tr("checkResultMessageLabel")}</span><input type="text" value={resultMessage} onChange={(event) => setResultMessage(event.target.value)} maxLength={500} placeholder={tr("checkResultMessagePlaceholder")} /></label>
          <div className="check-card-actions"><button type="button" className="secondary-button" onClick={() => setCompletionTaskId("")}>{tr("cancel")}</button><button type="submit" className="primary-button" disabled={Boolean(busyId)}>{tr("completeCheck")}</button></div>
        </form>
      ) : <button type="button" className="primary-button" disabled={Boolean(busyId)} onClick={() => { setCompletionTaskId(taskId); setCompletionCode("FOUND"); setDiscoveredLocation(""); setResultMessage(""); }}>{tr("completeCheck")}</button>;

  const checkCard = (check: Check, mode: "available" | "mine" | "active") => {
    const canOpenCase = mode !== "available" || canViewAllOpenCases;
    const elapsedBase = check.assignedAt ?? check.claimedAt ?? check.startedAt ?? check.createdAt;
    return <article className="check-card" key={check.id}>
      <div className="check-card-head"><strong>{tr("orderLabel")} <span className="work-card-identifier">{check.orderNumber}</span></strong><span>{check.casePhase === "STAGED" ? tr("phaseStaged") : tr("phasePicking")}</span></div>
      <p className="check-card-item"><strong className="work-card-identifier">{check.location}</strong><span><span className="work-card-identifier">{check.sku}</span> ×{check.quantity}</span></p>
      {check.assigneeName ? <p><span className="responsible-badge">{tr("checkerByName", { name: check.assigneeName })}</span></p> : null}
      {check.assignedByName ? <p className="check-card-meta">{tr("checkAssignedBy", { name: check.assignedByName })}</p> : null}
      {elapsedBase && check.status !== "AVAILABLE" ? <p className="check-card-meta">{tr(check.status === "CLAIMED" ? "checkClaimedAgo" : "checkAssignedAgo", { age: formatCheckAge(elapsedBase) })}</p> : null}
      {canOpenCase && <button className="check-detail-button" type="button" onClick={() => void openDetails(check.caseId)}>{tr("openCase")}</button>}
      {mode === "available" && canClaim && <button type="button" className="primary-button" disabled={Boolean(busyId)} onClick={() => void mutate(check.id, `/api/checks/${check.id}/claim`, "POST")}>{tr("claimCheck")}</button>}
      {mode === "available" && canAssign && <div className="check-assign-row">{workerSelect(check.id)}<button type="button" className="secondary-button" disabled={Boolean(busyId) || !selectedWorkers[check.id]} onClick={() => void mutate(check.id, `/api/checks/${check.id}/assign`, "PATCH", { userId: selectedWorkers[check.id] })}>{tr("assignCheck")}</button></div>}
      {mode === "active" && canReassign && <div className="check-assign-row">{workerSelect(check.id)}<button type="button" className="secondary-button" disabled={Boolean(busyId) || !selectedWorkers[check.id]} onClick={() => void mutate(check.id, `/api/checks/${check.id}/assign`, "PATCH", { userId: selectedWorkers[check.id] })}>{tr("reassignCheck")}</button></div>}
      {mode === "mine" && canComplete && renderCompletion(check.id)}
    </article>;
  };

  if (detail) return <div className="check-workflow">
    {error && <p ref={errorAlert} className="case-alert" role="alert">{error}</p>}
    {notice && <p className="check-notice" role="status">{notice}</p>}
    <button className="case-back-button" type="button" disabled={Boolean(busyId)} onClick={closeDetail}>‹ {tr("backToAssignments")}</button>
    <CaseDetailView
      panelRef={detailRef}
      id="check-case-detail"
      tabIndex={-1}
      className="check-detail-panel"
      titleId="check-case-title"
      tr={tr}
      orderNumber={detail.orderNumber}
      errorLog={{ caseId: detail.id, items: detail.lines.map((line) => ({ location: line.location, sku: line.sku })) }}
      phaseLabel={detail.phase === "CLOSED" ? tr("caseClosed") : detail.phase === "STAGED" ? tr("phaseStaged") : tr("phasePicking")}
      headingActions={<span className="case-badges"><CaseStatusBadge status={aggregateCaseDisplayStatus(detail.phase, detail.lines, rawProjections(detail))} tr={tr} /><span className="case-phase">{detail.phase === "CLOSED" ? tr("caseClosed") : detail.phase === "STAGED" ? tr("phaseStaged") : tr("phasePicking")}</span></span>}
      summary={<>
        {detail.physicalLocation ? <p className="case-physical-state">{detail.physicalLocation}</p> : null}
        <CaseSummaryCard tr={tr} responsibleName={detail.responsibleName} responsibleIdentifier={detail.responsibleIdentifier} source={detail.source} missingCount={detail.missingCount} elapsedTime={formatCaseElapsedTime(detail.createdAt, detail.resolvedAt ?? null, detail.workingHours)} />
      </>}
      linesClassName="check-detail-lines"
      showLinesHeading
      lines={detail.lines.map((line) => {
        const open = detail.phase !== "CLOSED";
        const pendingRetrieval = hasPendingRetrievalObligation(line);
        const ownCheck = canComplete && open && line.state === "CHECKING" && line.replenishmentState !== "WAITING"
          && !(line.replenishmentState === "COMPLETED" && pendingRetrieval)
          ? detail.checks.find((task) => task.shortPickLineId === line.id
            && (task.status === "CLAIMED" || task.status === "ASSIGNED")
            && (task.assignedToUserId ?? task.claimedByUserId) === userId)
          : undefined;
        const canRetrieveLine = canRetrieve && pendingRetrieval
          && (line.retrievalResponsibleUserId === userId || (canViewAllOpenCases && canRetrieveForOthers));
        const reportable = canReportLocation && open && !["RESOLVED", "CANCELLED"].includes(line.state);
        const submitReportLocation = (lineId: string) => { void (async () => { setBusyId(lineId); setError(""); setNotice(""); try { const response = await fetch(`/api/cases/${encodeURIComponent(detail.id)}/lines/${encodeURIComponent(lineId)}/discovered-location`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location: reportLocationValue.trim().toUpperCase() }), cache: "no-store" }); if (!response.ok) throw new Error(tr("reportLocationFailed")); setReportLocationLineId(null); setReportLocationValue(""); await load(); await openDetails(detail.id, detailTimelineRef.current[detail.id] ?? 1); setNotice(tr("reportLocationSaved")); } catch { setError(tr("reportLocationFailed")); } finally { setBusyId(""); } })(); };
        return <span key={line.id} data-line-id={line.id} ref={focusedLineId === line.id ? focusedLineRef : undefined} className="check-detail-line-anchor"><SharedCaseLineCard tr={tr} caseId={detail.id} casePhase={detail.phase} deliveryLocation={detail.physicalLocation} line={line} projections={new Map((rawProjections(detail) ?? []).map((entry) => [entry.lineId, { lineId: entry.lineId, displayStatus: entry.displayStatus ?? line.displayStatus ?? line.state, replenishment: (entry.replenishment ?? null) as { state: string; note: string | null; actorName: string | null } | null, nextActionCode: entry.nextActionCode ?? null, actionOwnerName: entry.actionOwnerName ?? null, blockingReasonCode: entry.blockingReasonCode ?? null }]))}
          actions={{ canResolveStock, canRecordReplenishment, canRetrieve: canRetrieveLine, canReportLocation, canRequestCheck: canAssign, busyId,
            onStockActionStart: () => setNotice(""),
            onSaved: async message => { await Promise.all([load(), openDetails(detail.id, detailTimelineRef.current[detail.id] ?? 1)]); setNotice(message); },
            onRetrieve: (lineId, result) => { void mutate(lineId, `/api/cases/${detail.id}/lines/${lineId}/retrieve`, "POST", { result }); },
            onRequestCheck: (lineId) => { void mutate(lineId, `/api/cases/${detail.id}/lines/${lineId}/checks`, "POST", {}).then((saved) => { if (saved) setNotice(tr("requestCheckSaved")); }); },
            reportForm: (lineId) => (reportable ? (reportLocationLineId === line.id ? <SharedInlineLocationForm tr={tr} placeholder={tr("reportLocationPlaceholder")} value={reportLocationValue} onChange={setReportLocationValue} onSubmit={() => submitReportLocation(lineId)} /> : <button type="button" className="secondary-button" onClick={() => { setReportLocationLineId(line.id); setReportLocationValue(""); }}>{tr("reportLocationAction")}</button>) : null) }} />{ownCheck ? renderCompletion(ownCheck.id) : null}</span>;
      })}
      events={detail.events as CaseTimelineEvent[]}
      messages={detail.messages}
      formatTimestamp={(value) => new Date(value).toLocaleString(locale)}
      timelinePagination={detail.eventsPagination && detail.eventsPagination.totalPages > 1 ? <PaginationControls tr={tr} variant="more" meta={detail.eventsPagination} loading={Boolean(busyId)} onPage={(next) => void openDetails(detail.id, next)} /> : null}
      messageComposer={canMessage && detail.phase !== "CLOSED" ? <form className="case-message-form" onSubmit={async (event) => { event.preventDefault(); if (!message.trim()) return; const saved = await mutate(detail.id, `/api/cases/${detail.id}/messages`, "POST", { message: message.trim() }); if (saved) setMessage(""); }}><label className="form-field"><span>{tr("caseMessageLabel")}</span><textarea value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} rows={3} required /></label><button className="primary-button" type="submit" disabled={Boolean(busyId)}>{tr("sendCaseMessage")}</button></form> : null}
    />
  </div>;
  return <div className="check-workflow">
    <div className="content-heading"><div><h1>{tr("assignments")}</h1></div><div className="live-refresh-controls"><LiveRefreshStatus state={liveState} tr={tr} /><button type="button" className="refresh-cases-button" onClick={() => { setError(""); void load().then(ok => { if (!ok) setError(tr("connectionFailed")); }); }}>{tr("refresh")}</button></div></div>
    {error && <p ref={errorAlert} className="case-alert" role="alert">{error}</p>}
    {notice && <p className="check-notice" role="status">{notice}</p>}
    {workersFailed && <p className="case-alert" role="alert">{tr("replenishmentDirectoryFailed")}</p>}
    {canComplete && <section className="check-section"><h2>{tr("myAssignedChecks")}</h2>{loading ? <p>{tr("loading")}</p> : mine.length ? <><div className="check-card-grid">{mine.map((check) => checkCard(check, "mine"))}</div><CheckSectionPager tr={tr} page={checkPages.mine} meta={mineMeta} onPage={(next) => void loadSection("mine", next).catch(() => setError(tr("caseLoadError")))} /></> : <p className="check-empty">{tr("noAssignedChecks")}</p>}</section>}
    {canRetrieve && (!loading && !retrievals.length && liveState === "fresh" ? <p className="empty-pickups">{tr("emptyRetrievals")}</p> : <section className="check-section"><h2>{tr("myRetrievals")}</h2>{loading ? <p>{tr("loading")}</p> : retrievals.length ? <><div className="check-card-grid">{retrievals.map((item) => (
      <RetrievalCard key={item.lineId} item={item} tr={tr} busy={Boolean(busyId)}
        onOpenCase={() => void openDetails(item.caseId)}
        onRetrieve={(result) => void mutate(item.lineId, `/api/cases/${item.caseId}/lines/${item.lineId}/retrieve`, "POST", { result })} />
    ))}</div><PaginationControls tr={tr} meta={retrievalMeta} loading={loading} onPage={(next) => void loadRetrievals(next).catch(() => setError(tr("caseLoadError")))} /></> : <p className="check-empty">{tr("noRetrievals")}</p>}</section>)}
    {canViewAvailable && <section className="check-section"><h2>{tr("availableChecks")}</h2>{loading ? <p>{tr("loading")}</p> : available.length ? <><div className="check-card-grid">{available.map((check) => checkCard(check, "available"))}</div><CheckSectionPager tr={tr} page={checkPages.available} meta={availableMeta} onPage={(next) => void loadSection("available", next).catch(() => setError(tr("caseLoadError")))} /></> : <p className="check-empty">{tr("noAvailableChecks")}</p>}</section>}
    {canReassign && <section className="check-section"><h2>{tr("activeChecks")}</h2>{loading ? <p>{tr("loading")}</p> : active.length ? <><div className="check-card-grid">{active.map((check) => checkCard(check, "active"))}</div><CheckSectionPager tr={tr} page={checkPages.active} meta={activeMeta} onPage={(next) => void loadSection("active", next).catch(() => setError(tr("caseLoadError")))} /></> : <p className="check-empty">{tr("noActiveChecks")}</p>}</section>}
  </div>;
}
