"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ScanInput } from "@/components/scan-input";
import { normalizeWarehouseLocation } from "@/domain/warehouse-location";
import type { MessageKey } from "@/i18n/messages";

type Translator = (key: MessageKey, values?: Record<string, string>) => string;

type DirectoryUser = { id: string; displayName: string; role: string };
type DirectoryPage = {
  users?: DirectoryUser[];
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
};

const DIRECTORY_PAGE_SIZE = 50;
const NOTE_MAX_LENGTH = 500;

type Props = {
  tr: Translator;
  caseId: string;
  lineId: string;
  sku: string;
  location: string;
  discoveredLocation?: string | null;
  pickupLocation: string;
  version?: number;
  currentState: string;
  canRecord: boolean;
  canResolve: boolean;
  canReportLocation: boolean;
  onStockActionStart?: () => void;
  onSaved: (message: string) => void | Promise<void>;
  children?: React.ReactNode;
};

type Action = "WAITING" | "COMPLETED" | "NO_STOCK";

export function ReplenishmentForm({ tr, caseId, lineId, sku, location, discoveredLocation, pickupLocation, version,
  currentState, canRecord, canResolve, canReportLocation, onStockActionStart, onSaved, children }: Props) {
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [different, setDifferent] = useState(Boolean(discoveredLocation));
  const [newLocation, setNewLocation] = useState(discoveredLocation ?? "");
  const [retrieverUserId, setRetrieverUserId] = useState("");
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [error, setError] = useState("");
  const ready = action === "COMPLETED";
  const sameLocation = different && normalizeWarehouseLocation(newLocation) === normalizeWarehouseLocation(location);
  const needsLocation = ready && canReportLocation && different && (!newLocation.trim() || sameLocation);

  // Sequential directory pagination with cancellation: accumulate into a local
  // record, publish after a cancellation check per page, and never silently cap.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const people: Record<string, DirectoryUser> = {};
    const load = async () => {
      setDirectoryLoading(true);
      setDirectoryFailed(false);
      setDirectory([]);
      try {
        let page = 1;
        for (;;) {
          const response = await fetch(
            `/api/users/directory?caseId=${encodeURIComponent(caseId)}&lineId=${encodeURIComponent(lineId)}&page=${page}&pageSize=${DIRECTORY_PAGE_SIZE}`,
            { credentials: "same-origin", cache: "no-store" },
          );
          if (!response.ok) throw new Error("directory failed");
          const body = (await response.json().catch(() => ({}))) as DirectoryPage;
          if (cancelled) return;
          const totalPages = typeof body.totalPages === "number" && body.totalPages >= 1 ? body.totalPages : page;
          const rows = Array.isArray(body.users) ? body.users : [];
          for (const row of rows) {
            if (row && typeof row.id === "string" && !people[row.id]) people[row.id] = row;
          }
          setDirectory(Object.values(people));
          if (page >= totalPages) return;
          page += 1;
        }
      } catch {
        if (!cancelled) setDirectoryFailed(true);
      } finally {
        if (!cancelled) setDirectoryLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready, caseId, lineId, reloadNonce]);

  function choose(next: Action | null) {
    if (next) onStockActionStart?.();
    setAction(next);
    setError("");
    setNote("");
    setDifferent(Boolean(discoveredLocation));
    setNewLocation(discoveredLocation ?? "");
    setRetrieverUserId("");
  }

  async function submit() {
    if (!action || busy || needsLocation) return;
    setBusy(true);
    setError("");
    const noStock = action === "NO_STOCK";
    const path = noStock ? "no-stock" : "replenishment";
    const pickup = different ? { kind: "DIFFERENT", location: newLocation.trim() } : { kind: "ORIGINAL" };
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/lines/${encodeURIComponent(lineId)}/${path}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(noStock ? { confirmed: true, version } : {
          state: action, version, note: note.trim() || null,
          ...(ready && canReportLocation ? { pickup } : {}),
          ...(ready ? { retrieverUserId: retrieverUserId || null } : {}),
        }),
      });
      const body = await response.json() as { noOwner?: boolean; replenishment?: { ownerName?: string; retrievalLocation?: string } };
      if (!response.ok) {
        setError(tr(body.noOwner ? "replenishmentNoOwnerError" : noStock ? "noStockFailed" : "replenishmentFailed"));
        return;
      }
      const result = body.replenishment;
      const message = noStock ? tr("noStockSaved", { sku }) : !ready ? tr("replenishmentWaitingSaved")
        : result?.ownerName && result.retrievalLocation
          ? tr("replenishmentCompletedPending", { name: result.ownerName, location: result.retrievalLocation })
          : tr("replenishmentCompletedUnassigned");
      choose(null);
      await onSaved(message);
    } catch {
      setError(tr(noStock ? "noStockFailed" : "replenishmentFailed"));
    } finally {
      if (noStock) setAction(null);
      setBusy(false);
    }
  }

  const alert = error && <p className="case-alert" role="alert">{error}</p>;
  if (!action || action === "NO_STOCK") {
    return <>
      <div className="stock-actions">
        {canRecord && currentState === "NONE" &&
          <button type="button" className="secondary-button" disabled={busy} onClick={() => choose("WAITING")}>{tr("replenishmentWaitingOption")}</button>}
        {canRecord && currentState !== "COMPLETED" &&
          <button type="button" className="secondary-button" disabled={busy} onClick={() => choose("COMPLETED")}>{tr("replenishmentCompletedOption")}</button>}
        {children}
        {canResolve && <button type="button" className="secondary-button no-stock-action" disabled={busy} onClick={() => choose("NO_STOCK")}>{tr("noStockAction")}</button>}
      </div>
      {action === "NO_STOCK" && !busy && <ConfirmDialog title={tr("noStockConfirm")}
        message={tr("noStockPrompt", { sku, location: pickupLocation })} cancelLabel={tr("cancel")}
        onCancel={() => choose(null)} onConfirm={() => void submit()} />}
      {alert}
    </>;
  }

  return (
    <form className="replenishment-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {ready ? <>
        {canReportLocation ? <fieldset className="stock-pickup">
          <legend>{tr("pickupLocationQuestion")}</legend>
          <label><input type="radio" name="pickup" checked={!different} disabled={busy} onChange={() => setDifferent(false)} />
            {tr("pickupOriginal", { location })}</label>
          <label><input type="radio" name="pickup" checked={different} disabled={busy} onChange={() => setDifferent(true)} />
            {tr("pickupDifferent")}</label>
          {different && <label className="form-field">
            <span>{tr("newLocation")}</span>
            <ScanInput required maxLength={128} autoComplete="off" autoCapitalize="characters" disabled={busy}
              value={newLocation} onChange={setNewLocation} tr={tr} scanKind="location"
              fieldLabel={tr("newLocation")} placeholder={tr("reportLocationPlaceholder")} />
          </label>}
          {sameLocation && <p role="alert" className="case-alert">{tr("pickupUseOriginal")}</p>}
        </fieldset> : <strong>{tr("collectFrom", { location: pickupLocation })}</strong>}
        <label className="form-field">
          <span>{tr("replenishmentRetrieverLabel")}</span>
          <select value={retrieverUserId} onChange={event => setRetrieverUserId(event.target.value)} disabled={busy || directoryLoading}>
            <option value="">{tr("replenishmentAutoOwnerOption")}</option>
            {directory.map(row => <option key={row.id} value={row.id}>{row.displayName}</option>)}
          </select>
        </label>
        {directoryFailed && <div className="case-alert" role="alert">
          <p>{tr("replenishmentDirectoryFailed")}</p>
          <button type="button" className="secondary-button" onClick={() => setReloadNonce(value => value + 1)}
            disabled={busy || directoryLoading}>{tr("tryAgain")}</button>
        </div>}
      </> : <p>{tr("waitingForStockHint")}</p>}
      <details>
        <summary>{tr("optionalStockNote")}</summary>
        <label className="form-field">
          <span>{tr("replenishmentNoteLabel")}</span>
          <textarea rows={2} maxLength={NOTE_MAX_LENGTH} value={note} onChange={event => setNote(event.target.value)}
            placeholder={tr("replenishmentNotePlaceholder")} disabled={busy} />
        </label>
      </details>
      {alert}
      <div className="check-card-actions">
        <button type="button" className="secondary-button" onClick={() => choose(null)} disabled={busy}>{tr("cancel")}</button>
        <button type="submit" className="primary-button" disabled={busy || needsLocation}>
          {tr(busy ? "saving" : ready ? "sendPickup" : "markWaiting")}
        </button>
      </div>
    </form>
  );
}
