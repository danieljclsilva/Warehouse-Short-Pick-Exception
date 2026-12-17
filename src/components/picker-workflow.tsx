"use client";

import { mergeTimeline, syncCaseUrl } from "./case-navigation";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale, MessageKey } from "@/i18n/messages";
import { ScanInput } from "@/components/scan-input";
import { useLiveRefresh } from "@/components/use-live-refresh";
import type { CaseTimelineEvent, CaseTimelineMessage } from "@/components/case-timeline";
import type { WorkingHours } from "@/domain/working-hours";
import { CaseDetailView, CaseSummaryCard, formatCaseElapsedTime } from "@/components/case-detail-view";
import { ErrorLogPrompt, ErrorLogReminderStrip, type ErrorLogPromptEntry } from "@/components/error-log-reminders";
import { SharedCaseLineCard } from "@/components/case-line-card";
import { PaginationControls, type PageMeta } from "@/components/pagination-controls";
import { RetrievalCard, removePickup, retrievalReportKey, withSavedRetrieval, type RetrievalPage, type SavedRetrieval } from "@/components/retrieval-card";
import { hasPendingRetrievalObligation } from "@/domain/case-display-status";

type ShortPickLine = { id: string; location: string; sku: string; quantity: number; state: string; displayStatus?: string | null; discoveredLocation?: string | null; retrievalLocation?: string; retrievalState?: string; retrievalResponsibleUserId?: string | null; replenishmentState?: string | null; replenishmentNote?: string | null };
type OrderCase = {
  id: string;
  orderNumber: string;
  phase: string;
  physicalState: string;
  physicalLocation?: string | null;
  stagingLocation?: string;
  createdAt: string;
  resolvedAt?: string | null;
  workingHours?: WorkingHours;
  pickingUserId?: string | null;
  currentCaseResponsibleUserId?: string | null;
  responsibleName?: string | null;
  responsibleIdentifier?: string | null;
  source?: string;
  missingCount?: number;
  lines: ShortPickLine[];
  lineProjections?: Array<{ lineId: string; displayStatus?: string; replenishment?: { state?: string; note?: string | null } }>;
  events?: CaseTimelineEvent[];
  eventsPagination?: { total: number; page: number; pageSize: number; totalPages: number } | null;
  messages?: CaseTimelineMessage[];
};
type OpenCaseTab = { id: string; orderNumber: string };
type PriorCase = { id: string; createdAt: string; phase: string };
type ApiError = { code?: string; error?: string; case?: OrderCase & { lines?: ShortPickLine[] }; history?: PriorCase[]; line?: ShortPickLine };

type PickerWorkflowProps = {
  userId: string;
  locale: Locale;
  tr: (key: MessageKey, values?: Record<string, string>) => string;
  canReportShortPick: boolean;
  /** Enables tabs for switching between the picker’s open cases. */
  canViewOwnCases?: boolean;
  canOverrideDuplicateLine: boolean;
  canStage: boolean;
  canConfirmRetrieval: boolean;
  canClose: boolean;
  /** Explicit RECORD_REPLENISHMENT grant: normally false, but a granted picker gets the shared writer. */
  canResolveStock?: boolean;
  canRecordReplenishment?: boolean;
  canReportLocation?: boolean;
  canViewMessages?: boolean;
  canAddMessages?: boolean;
  focusedCaseId?: string | null;
  focusedLineId?: string | null;
  focusedNonce?: number;
  focusFromNotification?: boolean;
  onFocusConsumed?: () => void;
  onFocusedClose?: () => void;
};

function formatDate(value: string, locale: Locale) {
  const locales: Record<Locale, string> = { en: "en-GB", nl: "nl-NL", pl: "pl-PL", es: "es-ES" };
  return new Intl.DateTimeFormat(locales[locale], { dateStyle: "medium" }).format(new Date(value));
}

function formatTimestamp(value: string, locale: Locale) {
  const locales: Record<Locale, string> = { en: "en-GB", nl: "nl-NL", pl: "pl-PL", es: "es-ES" };
  return new Intl.DateTimeFormat(locales[locale], { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}


function phaseLabel(phase: string, tr: PickerWorkflowProps["tr"]) {
  const keys: Record<string, MessageKey> = { PICKING: "phasePicking", STAGED: "phaseStaged", CLOSED: "caseClosed" };
  return tr(keys[phase] ?? "caseOpen");
}

function physicalStateLabel(state: string, tr: PickerWorkflowProps["tr"]) {
  const keys: Record<string, MessageKey> = {
    WITH_PICKER: "physicalWithPicker", SHORT_PICK_HOLD: "physicalShortPickHold",
    OTHER_KNOWN_LOCATION: "physicalOtherLocation", UNKNOWN: "physicalUnknown",
  };
  return tr(keys[state] ?? "physicalUnknown");
}

async function readBody(response: Response) {
  return (await response.json().catch(() => ({}))) as ApiError & { kind?: string; normalizedOrderNumber?: string; history?: PriorCase[]; cases?: OpenCaseTab[]; case?: OrderCase; line?: ShortPickLine };
}
function withReplenishmentFolded(caseData: OrderCase): OrderCase {
  const entries = caseData.lineProjections ?? [];
  if (entries.length === 0) return caseData;
  const byLineId: Record<string, { displayStatus?: string; state?: string; note?: string | null } | undefined> = {};
  for (const entry of entries) byLineId[entry.lineId] = { displayStatus: entry.displayStatus, ...entry.replenishment };
  return {
    ...caseData,
    lines: (caseData.lines ?? []).map((line) => {
      const projected = byLineId[line.id];
      if (!projected) return line;
      return {
        ...line,
        displayStatus: projected.displayStatus ?? line.displayStatus,
        replenishmentState: projected.state ?? line.replenishmentState,
        replenishmentNote: projected.note ?? line.replenishmentNote ?? null,
      };
    }),
  };
}

function LocationReportForm({ tr, caseId, lineId, onReported }: {
  tr: PickerWorkflowProps["tr"];
  caseId: string;
  lineId: string;
  onReported: () => void | Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const location = value.trim();
    if (!location || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/lines/${encodeURIComponent(lineId)}/discovered-location`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location: location.toUpperCase() }),
      });
      if (!response.ok) throw new Error(tr("reportLocationFailed" as MessageKey));
      setValue("");
      await onReported();
    } catch (cause) {
      setError(cause instanceof TypeError ? tr("submissionUnconfirmed") : tr("reportLocationFailed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="location-report-form" onSubmit={submit}>
      <label className="form-field">
        <span>{tr("reportLocationAction" as MessageKey)}</span>
        <ScanInput value={value} onChange={setValue} placeholder={tr("reportLocationPlaceholder" as MessageKey)} required tr={tr} scanKind="location" fieldLabel={tr("reportLocationAction" as MessageKey)} />
      </label>
      {error ? <p className="case-alert" role="alert">{error}</p> : null}
      <button type="submit" className="secondary-button" disabled={busy || !value.trim()}>
        {tr("reportLocationAction" as MessageKey)}
      </button>
    </form>
  );
}

export function PickerWorkflow({ locale, tr, userId, canReportShortPick, canViewOwnCases = false, canOverrideDuplicateLine, canStage, canConfirmRetrieval, canClose, canResolveStock = false, canRecordReplenishment = false, canReportLocation = false, canViewMessages = false, canAddMessages = false, focusedCaseId, focusedLineId = null, focusedNonce, focusFromNotification, onFocusConsumed, onFocusedClose }: PickerWorkflowProps) {
  const [timelinePages, setTimelinePages] = useState<Record<string, number>>({});
  const [openCaseTabs, setOpenCaseTabs] = useState<OpenCaseTab[]>([]);
  const [openCasesLoading, setOpenCasesLoading] = useState(canViewOwnCases);
  const [tabsFailed, setTabsFailed] = useState(false);
  const openCaseRequest = useRef(0);
  const [retrievalPage, setRetrievalPage] = useState<RetrievalPage | null>(null);
  const [retrievalLoadFailed, setRetrievalLoadFailed] = useState(false);
  const requestedRetrievalPage = useRef(1);
  const retrievalRequest = useRef(0);
  const retrievalRevision = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorAlert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorAlert.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const [orderNumber, setOrderNumber] = useState("");
  // A new report and an existing case cannot both own the line form.
  const [selection, setSelection] = useState<
    | { kind: "new"; orderNumber: string; historicalIds: string[] }
    | { kind: "existing"; record: OrderCase }
    | null
  >(null);
  const activeCase = selection?.kind === "existing" ? selection.record : null;
  const pendingOrder = selection?.kind === "new" ? selection.orderNumber : "";
  const confirmedHistoricalCaseIds = selection?.kind === "new" ? selection.historicalIds : [];
  const [history, setHistory] = useState<PriorCase[]>([]);
  const [normalizedOrder, setNormalizedOrder] = useState("");
  const [historyDraftOrder, setHistoryDraftOrder] = useState("");
  const [showLineForm, setShowLineForm] = useState(false);
  const [location, setLocation] = useState("");
  const [sku, setSku] = useState("");
  const [quantityText, setQuantity] = useState("1");
  const quantity = Number(quantityText);
  const [duplicateLine, setDuplicateLine] = useState<ShortPickLine | null>(null);
  const [stageConfirm, setStageConfirm] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [lineError, setLineError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [caseMessage, setCaseMessage] = useState("");
  const [errorLogPrompt, setErrorLogPrompt] = useState<ErrorLogPromptEntry | null>(null);
  // Success confirmations dismiss themselves; errors stay until the next action.
  useEffect(() => {
    if (!actionNotice) return;
    const timer = window.setTimeout(() => setActionNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [actionNotice]);

  const activeCaseId = activeCase?.id;
  const fetchOpenCaseTabs = useCallback(async () => {
    const tabs = new Map<string, OpenCaseTab>();
    for (let page = 1; ; page++) {
      const response = await fetch(`/api/picker/cases?page=${page}&pageSize=100`, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error(tr("caseLoadError"));
      const body = await response.json() as PageMeta & { cases: OpenCaseTab[] };
      for (const { id, orderNumber } of body.cases) tabs.set(id, { id, orderNumber });
      if (page >= body.totalPages || !body.cases.length) return [...tabs.values()];
    }
  }, [tr]);
  const loadOpenCaseTabs = useCallback(async (background = false) => {
    if (!canViewOwnCases) return;
    const request = ++openCaseRequest.current;
    try {
      const tabs = await fetchOpenCaseTabs();
      if (request === openCaseRequest.current) {
        setOpenCaseTabs(tabs);
        setTabsFailed(false);
      }
    } catch (cause) {
      if (request !== openCaseRequest.current) return;
      setTabsFailed(true);
      if (background) throw cause;
    } finally {
      if (request === openCaseRequest.current) setOpenCasesLoading(false);
    }
  }, [canViewOwnCases, fetchOpenCaseTabs]);
  useLiveRefresh(() => loadOpenCaseTabs(true), 5_000, canViewOwnCases);
  const refreshLiveData = useCallback(async () => {
    if (activeCaseId) {
      const revision = retrievalRevision.current;
      const timelinePage = timelinePages[activeCaseId] ?? 1;
      const response = await fetch(`/api/cases/${encodeURIComponent(activeCaseId)}?page=${timelinePage}&pageSize=50`, { credentials: "same-origin", cache: "no-store" });
      const body = await readBody(response);
      if (revision !== retrievalRevision.current) return;
      if (!response.ok || !body.case) throw new Error(tr("caseLoadError"));
      const updated = withReplenishmentFolded(body.case);
      setSelection(current => current?.kind === "existing" && current.record.id === activeCaseId
        && (current.record.eventsPagination?.page ?? 1) === timelinePage
        ? { kind: "existing", record: mergeTimeline(current.record, updated) } : current);
    }
  }, [activeCaseId, timelinePages, tr]);
  useLiveRefresh(refreshLiveData, 5_000, Boolean(activeCase));

  const loadRetrievals = useCallback(async (page: number) => {
    requestedRetrievalPage.current = page;
    const request = ++retrievalRequest.current;
    const fetchPage = async (target: number) => {
      const response = await fetch(`/api/retrievals?page=${target}&pageSize=20`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load retrievals");
      return await response.json() as RetrievalPage;
    };
    try {
      let data = await fetchPage(page);
      if (request !== retrievalRequest.current) return;
      if (page > data.totalPages) data = await fetchPage(data.totalPages);
      if (request !== retrievalRequest.current) return;
      requestedRetrievalPage.current = data.page;
      setRetrievalPage(data);
      setRetrievalLoadFailed(false);
    } catch (cause) {
      if (request !== retrievalRequest.current) return;
      setRetrievalLoadFailed(true);
      throw cause;
    }
  }, []);
  const refreshRetrievals = useCallback(() => loadRetrievals(requestedRetrievalPage.current), [loadRetrievals]);
  useLiveRefresh(refreshRetrievals, 5_000, canConfirmRetrieval);

  const clearDrafts = useCallback(() => {
    setLocation("");
    setSku("");
    setQuantity("1");
    setDuplicateLine(null);
    setLineError("");
    setShowLineForm(false);
    setCaseMessage("");
    setStageConfirm(false);
    setHistory([]);
    setHistoryDraftOrder("");
    setActionNotice("");
  }, []);

  const prepareCase = (number: string, historicalIds: string[], preserveDraft = false) => {
    if (!preserveDraft) clearDrafts();
    setOrderNumber("");
    syncCaseUrl(null);
    setSelection({ kind: "new", orderNumber: number, historicalIds });
    setHistory([]);
    setHistoryDraftOrder("");
    setShowLineForm(true);
    setDuplicateLine(null);
  };

  const openCase = useCallback(async (id: string, timelinePage = 1) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(id)}?page=${timelinePage}&pageSize=50`, { credentials: "same-origin", cache: "no-store" });
      const body = await readBody(response);
      if (!response.ok || !body.case) throw new Error(tr("caseLoadError"));
      setTimelinePages((current) => ({ ...current, [id]: timelinePage }));
      const record = withReplenishmentFolded(body.case);
      syncCaseUrl(id);
      setSelection(current => ({
        kind: "existing",
        record: mergeTimeline(current?.kind === "existing" ? current.record : null, record),
      }));
      if (id !== activeCaseId) {
        clearDrafts();
        setOrderNumber("");
      }
      await loadOpenCaseTabs();
    } catch (cause) {
      setError(cause instanceof TypeError ? tr("connectionFailed") : tr("caseLoadError"));
    } finally {
      setBusy(false);
    }
  }, [activeCaseId, clearDrafts, loadOpenCaseTabs, tr]);
  const focusConsumedRef = useRef(0);
  const [focusOverlayNonce, setFocusOverlayNonce] = useState(0);
  const focusedLineRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focusedCaseId || !focusedNonce || focusConsumedRef.current === focusedNonce) return;
    focusConsumedRef.current = focusedNonce;
    queueMicrotask(() => { if (focusFromNotification) setFocusOverlayNonce(focusedNonce); });
    void openCase(focusedCaseId).finally(() => { onFocusConsumed?.(); });
  }, [focusedCaseId, focusedNonce, focusFromNotification, onFocusConsumed, openCase]);
  useEffect(() => {
    if (!focusedLineId || !activeCase || activeCase.id !== focusedCaseId) return;
    focusedLineRef.current?.scrollIntoView({ block: "nearest" });
  }, [focusedLineId, focusedCaseId, activeCase]);
  const focusOverlay = focusOverlayNonce !== 0;
  const stageOrder = async () => {
    if (!activeCase) return;
    setBusy(true); setError(""); setActionNotice("");
    try {
      const response = await fetch(`/api/cases/${activeCase.id}/stage`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmedPhysicalPlacement: true }) });
      if (!response.ok) throw new Error(tr("checkActionFailed"));
      await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1);
      setActionNotice(tr("stagingSuccess"));
    } catch (cause) { setError(cause instanceof TypeError ? tr("submissionUnconfirmed") : tr("checkActionFailed")); }
    finally { setBusy(false); setStageConfirm(false); }
  };

  const confirmLineRetrieval = async (caseId: string, lineId: string, result: "RETRIEVED" | "FAILED") => {
    if (busy) return;
    setBusy(true); setError(""); setActionNotice("");
    try {
      const response = await fetch(`/api/cases/${caseId}/lines/${lineId}/retrieve`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ result }) });
      if (!response.ok) throw new Error(tr("caseActionFailed"));
      const { retrieval } = await response.json() as { retrieval: SavedRetrieval };
      retrievalRevision.current++;
      setSelection(current => current?.kind === "existing"
        ? { ...current, record: withSavedRetrieval(current.record, retrieval) } : current);
      setRetrievalPage(current => current && removePickup(current, lineId));
      setActionNotice(tr(result === "RETRIEVED" ? "event_RETRIEVAL_CONFIRMED" : retrievalReportKey(retrieval.retrievalAlert)));
      await Promise.allSettled([refreshRetrievals(), activeCaseId === caseId ? refreshLiveData() : Promise.resolve()]);
    } catch (cause) {
      setError(tr(cause instanceof TypeError ? "submissionUnconfirmed" : "caseActionFailed"));
      await refreshRetrievals().catch(() => {});
    }
    finally { setBusy(false); }
  };

  const closeResolvedCase = async () => {
    if (!activeCase) return;
    setBusy(true); setError(""); setActionNotice("");
    try {
      const response = await fetch(`/api/cases/${activeCase.id}/close`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error(tr("caseActionFailed"));
      await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1);
      await loadOpenCaseTabs();
      setActionNotice(tr("caseClosedNotice"));
    } catch (cause) { setError(cause instanceof TypeError ? tr("submissionUnconfirmed") : tr("caseActionFailed")); }
    finally { setBusy(false); }
  };

  const submitCaseMessage = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = caseMessage.trim();
    if (!activeCase || !message || busy || !canAddMessages) return;
    setBusy(true); setError(""); setActionNotice("");
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(activeCase.id)}/messages`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      if (!response.ok) throw new Error(tr("caseActionFailed"));
      setCaseMessage("");
      await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1);
      setActionNotice(tr("caseMessageSent"));
    } catch (cause) { setError(cause instanceof TypeError ? tr("submissionUnconfirmed") : tr("caseActionFailed")); }
    finally { setBusy(false); }
  };

  const submitOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLookupFailed(false);
    const normalized = orderNumber.trim();
    if (!/^\d+$/.test(normalized)) {
      setError(tr("orderDigitsOnly"));
      return;
    }
    setBusy(true);
    setError("");
    setActionNotice("");
    setHistory([]);
    setHistoryDraftOrder("");
    try {
      const response = await fetch("/api/cases/lookup", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: normalized }),
      });
      const body = await readBody(response);
      if (body.code === "OPEN_CASE_NOT_ACCESSIBLE") {
        setError(tr("orderAlreadyReportedRestricted", { orderNumber: normalized }));
        return;
      }
      if (!response.ok) throw new Error(tr("caseLookupError"));
      syncCaseUrl(body.kind === "OPEN" && body.case ? body.case.id : null);
      if (body.kind === "OPEN" && body.case) {
        const record = withReplenishmentFolded(body.case);
        setTimelinePages(current => ({ ...current, [record.id]: 1 }));
        setSelection({ kind: "existing", record });
        clearDrafts();
        setOrderNumber("");
        setActionNotice(tr("existingOpenCaseFound", { orderNumber: body.case.orderNumber }));
        await loadOpenCaseTabs();
      } else if (body.kind === "HISTORY") {
        clearDrafts();
        setSelection(null);
        setNormalizedOrder(body.normalizedOrderNumber || normalized);
        setHistory(body.history || []);
      } else {
        prepareCase(body.normalizedOrderNumber || normalized, []);
      }
    } catch (cause) {
      setLookupFailed(true);
      setError(cause instanceof TypeError ? tr("connectionFailed") : tr("caseLookupError"));
    } finally {
      setBusy(false);
    }
  };

  const createCase = async () => {
    const response = await fetch("/api/cases", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderNumber: pendingOrder, confirmedHistoricalCaseIds, firstLine: { location, sku, quantity } }),
    });
    const body = await readBody(response);
    if (body.code === "OPEN_CASE_NOT_ACCESSIBLE") {
      setSelection(null);
      clearDrafts();
      setError(tr("orderAlreadyReportedRestricted", { orderNumber: pendingOrder }));
      return;
    }
    if (response.status === 409 && body.code === "OPEN_CASE_EXISTS" && body.case) {
      setSelection({ kind: "existing", record: withReplenishmentFolded(body.case) });
      setOrderNumber("");
      setHistory([]);
      setShowLineForm(true);
      setActionNotice(tr("existingOpenCaseFound", { orderNumber: body.case.orderNumber }));
      await loadOpenCaseTabs();
      return;
    }
    if (response.status === 409 && body.code === "HISTORICAL_CONFIRMATION_REQUIRED") {
      setNormalizedOrder(pendingOrder);
      setHistory(body.history || []);
      setHistoryDraftOrder(pendingOrder);
      setSelection(null);
      return;
    }
    if (!response.ok || !body.case) throw new Error(tr("caseCreateError"));
    setSelection({ kind: "existing", record: body.case });
    setErrorLogPrompt({ caseId: body.case.id, orderNumber: body.case.orderNumber, items: [{ location: location.trim().toUpperCase(), sku: sku.trim().toUpperCase() }] });
    await loadOpenCaseTabs();
    setOrderNumber("");
    setHistory([]);
    setHistoryDraftOrder("");
    setLocation("");
    setSku("");
    setQuantity("1");
    setShowLineForm(false);
  };

  const addLine = async (confirmDuplicate: boolean) => {
    if (busy) return;
    setLineError("");
    if ((!activeCase && !pendingOrder) || !location.trim() || !sku.trim() || !Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) {
      setLineError(tr("lineFieldsRequired"));
      return;
    }
    setBusy(true);
    setError("");
    setActionNotice("");
    try {
      if (selection?.kind === "new") { await createCase(); return; }
      if (!activeCase) return;
      const response = await fetch(`/api/cases/${encodeURIComponent(activeCase.id)}/lines`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location: location.trim().toUpperCase(), sku: sku.trim().toUpperCase(), quantity, confirmDuplicate: confirmDuplicate && canOverrideDuplicateLine }),
      });
      const body = await readBody(response);
      if (response.status === 409 && body.code === "DUPLICATE_LINE" && body.line) {
        setDuplicateLine(body.line);
        return;
      }
      if (!response.ok) throw new Error(tr("lineCreateError"));
      setErrorLogPrompt({ caseId: activeCase.id, orderNumber: activeCase.orderNumber, items: [{ location: location.trim().toUpperCase(), sku: sku.trim().toUpperCase() }] });
      setDuplicateLine(null);
      setLocation("");
      setSku("");
      setQuantity("1");
      setShowLineForm(false);
      await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1);
    } catch (cause) {
      setLineError(cause instanceof TypeError ? tr("submissionUnconfirmed") : tr(pendingOrder ? "caseCreateError" : "lineCreateError"));
    } finally {
      setBusy(false);
    }
  };

  const closeDetail = () => {
    const wasFocused = focusOverlay && activeCase !== null;
    setSelection(null);
    setOrderNumber("");
    clearDrafts();
    setError("");
    setFocusOverlayNonce(0);
    if (wasFocused) onFocusedClose?.();
  };

  const displayCase: OrderCase | null = activeCase ?? (pendingOrder
    ? { id: "", orderNumber: pendingOrder, phase: "PICKING", physicalState: "WITH_PICKER", createdAt: "", lines: [] }
    : null);

  const panel = useRef<HTMLElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // A disconnected feed can expand above the form as the retry controls appear.
    if (lineError || duplicateLine) form.current?.scrollIntoView({ block: "end" });
  }, [lineError, duplicateLine]);
  const orderKey = displayCase?.orderNumber;
  const advanceToSku = () => form.current?.querySelector<HTMLInputElement>('[name="sku"]')?.focus();
  useEffect(() => {
    if (!orderKey) return;
    if (showLineForm && form.current) {
      form.current.scrollIntoView({ block: "start" });
      form.current.querySelector<HTMLInputElement>('[name="location"]')?.focus({ preventScroll: true });
    } else if (activeCaseId && !focusedLineRef.current) {
      panel.current?.scrollIntoView({ block: "start" });
    }
  }, [orderKey, activeCaseId, showLineForm]);
  const noPickups = retrievalPage?.total === 0 && !retrievalLoadFailed;

  return (
    <div className="picker-workflow">
      <ErrorLogReminderStrip tr={tr} />
      <ErrorLogPrompt tr={tr} entry={errorLogPrompt} onDone={() => setErrorLogPrompt(null)} />
      {error && <p ref={errorAlert} className="case-alert" role="alert">{error}</p>}
      {actionNotice && <p className="check-notice" role="status">{actionNotice}</p>}
      {canReportShortPick && <section className="order-lookup-panel" aria-labelledby="report-short-pick-title">
        <div className="content-heading picker-heading"><div><p className="case-eyebrow">{tr("pickerWorkspace")}</p><h1 id="report-short-pick-title">{tr("reportShortPick")}</h1><p>{tr("reportShortPickDescription")}</p></div></div>
        <form className="order-lookup-form" onSubmit={submitOrder}>
          <label className="form-field"><span>{tr("orderNumber")}</span><ScanInput disabled={busy} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={orderNumber} onChange={value => { setOrderNumber(value); setLookupFailed(false); }} placeholder={tr("orderNumberPlaceholder")} required tr={tr} scanKind="order" fieldLabel={tr("orderNumber")} /></label>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? tr("checkingOrder") : lookupFailed ? tr("tryAgain") : tr("findOrder")}</button>
        </form>
        {history.length > 0 && <section className="history-warning" aria-labelledby="history-warning-title">
          <p className="warning-eyebrow">{tr("orderSeenBefore")}</p><h2 id="history-warning-title">{normalizedOrder}</h2><p>{tr("historicalCaseDescription")}</p>
          <ul>{history.map((item) => <li key={item.id}><time dateTime={item.createdAt}>{formatDate(item.createdAt, locale)}</time><span>{tr("casePhase", { phase: phaseLabel(item.phase, tr) })}</span></li>)}</ul>
          <div className="warning-actions"><button type="button" className="secondary-button" onClick={() => { setHistory([]); setHistoryDraftOrder(""); setOrderNumber(""); setLocation(""); setSku(""); setQuantity("1"); }} disabled={busy}>{tr("cancel")}</button><button type="button" className="primary-button" onClick={() => prepareCase(normalizedOrder, history.map((item) => item.id), historyDraftOrder === normalizedOrder)} disabled={busy}>{tr("createNewCase")}</button></div>
        </section>}
      </section>}
      {canConfirmRetrieval && (noPickups ? <p className="empty-pickups">{tr("emptyRetrievals")}</p> : <section className="check-section" aria-labelledby="my-retrievals-title">
        <h2 id="my-retrievals-title">{tr("myRetrievals")}</h2>
        {retrievalLoadFailed && <p className="case-alert" role="alert">{tr("retrievalsLoadFailed")}</p>}
        {retrievalPage ? <>
          {retrievalPage.retrievals.length > 0 ? <div className="check-card-grid">
            {retrievalPage.retrievals.map((item) => (
              <RetrievalCard key={item.lineId} item={item} tr={tr} busy={busy || retrievalLoadFailed}
                onOpenCase={() => void openCase(item.caseId)}
                onRetrieve={(result) => void confirmLineRetrieval(item.caseId, item.lineId, result)} />
            ))}
          </div> : null}
          <PaginationControls tr={tr} meta={retrievalPage} loading={busy} onPage={(page) => {
            void loadRetrievals(page).catch(() => {});
          }} />
        </> : !retrievalLoadFailed && <p>{tr("loading")}</p>}
      </section>)}
      {canViewOwnCases && <section className="picker-open-cases" aria-labelledby="my-open-cases-title">
        <div className="invite-list-heading"><h2 id="my-open-cases-title">{tr("myOpenCases")}</h2><button className="refresh-cases-button" type="button" onClick={() => void loadOpenCaseTabs()} disabled={openCasesLoading}>{tr("refresh")}</button></div>
        {tabsFailed && <p className="case-alert" role="alert">{tr("connectionFailed")}</p>}
        {openCasesLoading ? <p className="case-list-empty" aria-live="polite">{tr("loadingCases")}</p> : openCaseTabs.length ? <div className="case-order-tabs" role="group" aria-label={tr("myOpenCases")}>
          {openCaseTabs.map((item) => <button key={item.id} type="button" aria-current={item.id === activeCase?.id ? "page" : undefined} className={`case-order-tab${item.id === activeCase?.id ? " case-order-tab-active" : ""}`} onClick={() => item.id !== activeCase?.id && void openCase(item.id)} disabled={busy}>{item.orderNumber}</button>)}
        </div> : !tabsFailed && <p className="case-list-empty">{tr("noActiveCases")}</p>}
      </section>}
      {displayCase ? (
        <CaseDetailView
          panelRef={panel}
          key={displayCase.id || displayCase.orderNumber}
          className={`case-detail${focusOverlay ? " case-notification-overlay" : ""}`}
          titleId="case-detail-title"
          tr={tr}
          orderNumber={displayCase.orderNumber}
          errorLog={displayCase.id ? { caseId: displayCase.id, items: displayCase.lines.map((line) => ({ location: line.location, sku: line.sku })) } : undefined}
          phaseLabel={tr("casePhase", { phase: phaseLabel(displayCase.phase, tr) })}
          summary={displayCase.id && <>
            <p className="case-physical-state">{tr("physicalState", { state: physicalStateLabel(displayCase.physicalState, tr) })}</p>
            {displayCase.id ? <CaseSummaryCard tr={tr} responsibleName={displayCase.responsibleName} responsibleIdentifier={displayCase.responsibleIdentifier} source={displayCase.source} missingCount={displayCase.missingCount} elapsedTime={formatCaseElapsedTime(displayCase.createdAt, displayCase.resolvedAt ?? null, displayCase.workingHours)} /> : null}
          </>}
          linesClassName="check-detail-lines"
          lines={displayCase.lines.length === 0 && !showLineForm ? <p className="case-empty-lines">{tr("noItemsYet")}</p> : displayCase.lines.map((line) => {
              const canRetrieveLine = canConfirmRetrieval && line.retrievalResponsibleUserId === userId
                && hasPendingRetrievalObligation(line);
              const canReportLocationLine = canReportLocation && activeCase && activeCase.phase !== "CLOSED" && !["RESOLVED", "CANCELLED"].includes(line.state);
              return <span key={line.id} data-line-id={line.id} ref={focusedLineId === line.id ? focusedLineRef : undefined} className="picker-detail-line-anchor"><SharedCaseLineCard
                tr={tr}
                caseId={displayCase.id}
                casePhase={displayCase.phase}
                line={line}
                projections={new Map()}
                showRetrievalNotRequired={false}
                deliveryLocation={displayCase.physicalLocation || displayCase.stagingLocation}
                actions={{
                  canResolveStock, canRecordReplenishment,
                  canRetrieve: canRetrieveLine,
                  canReportLocation: Boolean(canReportLocationLine),
                  busyId: busy ? activeCase?.id ?? "busy" : "",
                  onStockActionStart: () => setActionNotice(""),
                  onSaved: async message => { if (activeCase) await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1); setActionNotice(message); },
                  onRetrieve: (lineId, result) => void confirmLineRetrieval(displayCase.id, lineId, result),
                  reportForm: (lineId) => canReportLocationLine && activeCase ? <LocationReportForm tr={tr} caseId={activeCase.id} lineId={lineId} onReported={async () => { await openCase(activeCase.id, timelinePages[activeCase.id] ?? 1); setActionNotice(tr("reportLocationSaved" as MessageKey)); }} /> : null,
                }}
              /></span>;
            })}
          afterLines={canReportShortPick && displayCase.phase === "PICKING" && (!displayCase.id || displayCase.pickingUserId === userId) && (!showLineForm ? <button className="primary-button add-line-button" type="button" onClick={() => { setShowLineForm(true); setDuplicateLine(null); }}>{tr("addMissingItem")}</button> : (
            <form ref={form} className="add-line-panel" onSubmit={(event) => { event.preventDefault(); void addLine(false); }}>
              <div className="add-line-heading"><h3>{tr("addMissingItem")}</h3><button className="text-button" type="button" disabled={busy} onClick={() => { if (pendingOrder) closeDetail(); else { setShowLineForm(false); setLineError(""); setDuplicateLine(null); setLocation(""); setSku(""); setQuantity("1"); } }}>{tr("cancel")}</button></div>
              <label className="form-field"><span>{tr("location")}</span><ScanInput disabled={busy} autoComplete="off" autoCapitalize="characters" name="location" value={location} onChange={(value) => { setLocation(value); setDuplicateLine(null); }} onScannedExtra={advanceToSku}
                onKeyDown={event => {
                  if (event.key === "Enter" && event.currentTarget.value.trim()) {
                    event.preventDefault();
                    advanceToSku();
                  }
                }} required tr={tr} scanKind="location" fieldLabel={tr("location")} /></label>
              <label className="form-field"><span>{tr("sku")}</span><ScanInput disabled={busy} autoComplete="off" autoCapitalize="characters" name="sku" value={sku} onChange={(value) => { setSku(value); setDuplicateLine(null); }} onScannedExtra={() => setDuplicateLine(null)} required tr={tr} scanKind="sku" fieldLabel={tr("sku")} /></label>
              <div className="quantity-field"><span>{tr("missingQuantity")}</span><div className="quantity-control">
                <button type="button" aria-label={tr("decreaseQuantity")} onClick={() => { setQuantity(String(Math.max(1, quantity - 1))); setDuplicateLine(null); }} disabled={busy || quantity <= 1}>−</button>
                <input type="number" inputMode="numeric" min={1} max={1000000} step={1} required disabled={busy} value={quantityText} onChange={(event) => { setQuantity(event.target.value); setDuplicateLine(null); }} aria-label={tr("missingQuantity")} />
                <button type="button" aria-label={tr("increaseQuantity")} disabled={busy || quantity >= 1_000_000} onClick={() => { setQuantity(String(Math.max(1, quantity + 1))); setDuplicateLine(null); }}>+</button>
              </div></div>
              {lineError && <p className="case-alert" role="alert">{lineError}</p>}
              {duplicateLine && <div className="duplicate-warning" role="alert"><strong>{tr("duplicateLineTitle")}</strong><p>{tr("duplicateLineDescription")}</p><div className="duplicate-line-match">{duplicateLine.location} · {duplicateLine.sku}<span>{tr("missingQuantityValue", { quantity: String(duplicateLine.quantity) })}</span></div><div className="warning-actions"><button type="button" className="secondary-button" onClick={() => setDuplicateLine(null)}>{tr("cancel")}</button>{canOverrideDuplicateLine && <button type="button" className="primary-button" onClick={() => void addLine(true)} disabled={busy}>{tr("confirmDuplicateLine")}</button>}</div>{!canOverrideDuplicateLine && <p className="duplicate-override-note">{tr("duplicateLineCannotOverride")}</p>}</div>}
              {!duplicateLine && <button className="primary-button" type="submit" disabled={busy}>{busy ? tr("savingLine") : lineError ? tr("tryAgain") : tr("saveForOrder", { order: displayCase.orderNumber })}</button>}
            </form>
          ))}
          events={displayCase.events ?? []}
          messages={canViewMessages ? activeCase?.messages ?? [] : []}
          formatTimestamp={(value) => formatTimestamp(value, locale)}
          showTimeline={Boolean(displayCase.id && (displayCase.events?.length || (canViewMessages && activeCase?.messages?.length) || (canAddMessages && activeCase && activeCase.phase !== "CLOSED")))}
          timelinePagination={activeCase && activeCase.eventsPagination && activeCase.eventsPagination.totalPages > 1 ? <PaginationControls tr={tr} variant="more" meta={activeCase.eventsPagination} loading={busy} onPage={(next) => void openCase(activeCase.id, next)} /> : null}
          messageComposer={activeCase && canAddMessages && activeCase.phase !== "CLOSED" ? <form className="case-message-form" onSubmit={submitCaseMessage}>
              <label className="form-field"><span>{tr("caseMessageLabel")}</span><textarea disabled={busy} value={caseMessage} onChange={(event) => setCaseMessage(event.target.value)} placeholder={tr("caseMessagePlaceholder")} maxLength={2000} rows={3} required /></label>
              <button className="primary-button" type="submit" disabled={busy || !caseMessage.trim()}>{tr("sendCaseMessage")}</button>
            </form> : null}
          afterTimeline={<>
            {activeCase && canStage && (activeCase.pickingUserId === userId || activeCase.currentCaseResponsibleUserId === userId) && activeCase.phase === "PICKING" && <div className="case-stage-panel">{stageConfirm ? <><p>{activeCase.stagingLocation ? tr("confirmStagedPlacement", { location: activeCase.stagingLocation }) : tr("stagingConfirm")}</p><div className="case-stage-actions"><button className="secondary-button" type="button" onClick={() => setStageConfirm(false)} disabled={busy}>{tr("cancel")}</button><button className="primary-button" type="button" onClick={() => void stageOrder()} disabled={busy}>{tr("stagingConfirmButton")}</button></div></> : <button className="secondary-button" type="button" onClick={() => setStageConfirm(true)} disabled={busy}>{tr("stagingAction")}</button>}</div>}
            {activeCase && canClose && activeCase.phase !== "CLOSED" && activeCase.lines.length > 0 && activeCase.lines.every((line) => ["RESOLVED", "CANCELLED"].includes(line.state)) && <button className="secondary-button case-close-button" type="button" disabled={busy} onClick={() => void closeResolvedCase()}>{tr("closeCase")}</button>}
          </>}
        />
      ) : null}
    </div>
  );
}
