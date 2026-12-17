import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getMessages, supportedLocales, translate, type Locale } from "@/i18n/messages";
import { SharedCaseLineCard } from "@/components/case-line-card";

const trFor = (locale: Locale) => {
  const { messages } = getMessages(locale);
  return (key: Parameters<typeof translate>[1], values?: Record<string, string>) => translate(messages, key, values);
};

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

const line = (overrides: Record<string, unknown> = {}) => ({
  id: "line-1",
  location: "01.AA.1",
  sku: "SKU-1",
  quantity: 1,
  state: "OPEN",
  ...overrides,
});

const idleActions = (overrides: Record<string, unknown> = {}) => ({
  canRecordReplenishment: true,
  canRetrieve: false,
  canReportLocation: false,
  busyId: "",
  onSaved: () => {},
  onRetrieve: () => {},
  reportForm: () => null,
  ...overrides,
});

describe("workflow forms corrections", () => {
  it("grants control the replenishment writer (manager sees it, ungranted picker does not)", () => {
    const tr = trFor("en");
    const granted = renderToString(
      createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING", line: line(), projections: new Map(), actions: idleActions({ canRecordReplenishment: true }),
      }),
    );
    // Both actions are visible without opening a generic status menu.
    expect(granted).toContain(tr("replenishmentWaitingOption"));
    expect(granted).toContain(tr("replenishmentCompletedOption"));
    const denied = renderToString(
      createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING", line: line(), projections: new Map(), actions: idleActions({ canRecordReplenishment: false }),
      }),
    );
    expect(denied).not.toContain(tr("replenishmentWaitingOption"));
    expect(denied).not.toContain(tr("replenishmentCompletedOption"));
  });

  it("acknowledges failure once and keeps later confirmation behind a disclosure", () => {
    const tr = trFor("en");
    const html = renderToString(
      createElement(SharedCaseLineCard, {
        tr,
        caseId: "case-1",
        casePhase: "PICKING",
        line: line({ state: "OPEN", retrievalState: "FAILED", replenishmentState: "COMPLETED" }),
        projections: new Map(),
        actions: idleActions({ canRetrieve: true }),
      }),
    );
    expect(html).not.toContain("Collect from");
    expect(html).not.toContain("Could not retrieve");
    expect(html).toContain(tr("retrievalReportSaved"));
    expect(html).toContain(`<summary>${tr("retrievalCollectedLater")}</summary>`);
    expect(html).toMatch(/<details class="retrieval-details"><summary>Collected it later\?<\/summary><button[^>]*>Confirm retrieved<\/button><\/details>/);
  });

  it.each(supportedLocales)("shows a single pickup instruction and keeps free text in details (%s)", (locale) => {
    const tr = trFor(locale);
    for (const discoveredLocation of [null, "09.AA.1"]) {
      const html = renderToString(createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING",
        line: line({ retrievalState: "PENDING", replenishmentState: "COMPLETED", discoveredLocation, replenishmentNote: "SHELF-3" }),
        projections: new Map(), actions: idleActions({ canRetrieve: true }),
      }));
      const visible = html.replace(/<details[^>]*>.*?<\/details>/g, "");
      expect(visible).toContain(tr("collectFrom", { location: discoveredLocation ?? "01.AA.1" }));
      expect(visible.match(/\d{2}\.AA\.1/g)).toEqual([discoveredLocation ?? "01.AA.1"]);
      expect(visible).not.toContain("SHELF-3");
      expect(html).toContain("SHELF-3");
      expect(visible).toContain(tr("reportRetrievalFailed"));
    }
  });

  it("keeps the discovered collection point distinct from the staged destination", () => {
    const html = renderToString(createElement(SharedCaseLineCard, {
      tr: trFor("en"), caseId: "case-1", casePhase: "STAGED", deliveryLocation: "HOLD-2",
      line: line({ state: "FOUND", retrievalState: "PENDING", discoveredLocation: "09.AA.1" }),
      projections: new Map(), actions: idleActions({ canRetrieve: true }),
    }));
    expect(html).toContain("Collect from 09.AA.1");
    expect(html).toContain("Deliver to HOLD-2");
  });

  it("CLOSED lines are read-only: no writer, no request-check, no retrieve", () => {
    const tr = trFor("en");
    const html = renderToString(
      createElement(SharedCaseLineCard, {
        tr,
        caseId: "case-1",
        casePhase: "CLOSED",
        line: line({ state: "FOUND", retrievalState: "PENDING", replenishmentState: "NONE" }),
        projections: new Map([["line-1", {
          lineId: "line-1", displayStatus: "FOUND", replenishment: null, nextActionCode: "REQUEST_CHECK", actionOwnerName: null, blockingReasonCode: "NO_ACTIVE_CHECK",
        }]]),
        actions: idleActions({ canRetrieve: true, canRequestCheck: true, onRequestCheck: () => {} }),
      }),
    );
    expect(html).not.toContain("replenishment-form");
    expect(html).not.toContain("Request another check");
    expect(html).not.toContain("Confirm retrieved");
  });

  it("request-check appears only for DTO REQUEST_CHECK with the grant, and completed replenishment never requests", () => {
    const tr = trFor("en");
    const projection = new Map([["line-1", {
      lineId: "line-1", displayStatus: "OPEN", replenishment: null, nextActionCode: "REQUEST_CHECK", actionOwnerName: null, blockingReasonCode: "NO_ACTIVE_CHECK",
    }]]);
    const granted = renderToString(
      createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING", line: line(), projections: projection,
        actions: idleActions({ canRecordReplenishment: false, canRequestCheck: true, onRequestCheck: () => {} }),
      }),
    );
    expect(granted).toContain("Request another check");
    const ungranted = renderToString(
      createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING", line: line(), projections: projection,
        actions: idleActions({ canRecordReplenishment: false, canRequestCheck: false, onRequestCheck: () => {} }),
      }),
    );
    expect(ungranted).not.toContain("Request another check");
    const completed = renderToString(
      createElement(SharedCaseLineCard, {
        tr, caseId: "case-1", casePhase: "PICKING", line: line({ replenishmentState: "COMPLETED" }), projections: projection,
        actions: idleActions({ canRecordReplenishment: false, canRequestCheck: true, onRequestCheck: () => {} }),
      }),
    );
    expect(completed).not.toContain("Request another check");
  });

  it("allows leaders to correct a completed replenishment without creating another pickup", () => {
    const tr = trFor("en");
    const html = renderToString(createElement(SharedCaseLineCard, {
      tr, caseId: "case-1", casePhase: "PICKING", line: line({ replenishmentState: "COMPLETED", retrievalState: "PENDING" }),
      projections: new Map(), actions: idleActions({ canResolveStock: true }),
    }));
    expect(html).toContain(tr("noStockAction"));
    expect(html).not.toContain(tr("replenishmentCompletedOption"));
    expect(html).not.toContain(tr("replenishmentWaitingOption"));
  });

  it("form posts note + retrieverUserId against the paginated directory, without the admin list", () => {
    const source = read("../src/components/replenishment-form.tsx");
    expect(source).toContain("retrieverUserId");
    expect(source).toContain("note");
    expect(source).toContain("maxLength={NOTE_MAX_LENGTH}");
    expect(source).toContain("/api/users/directory?caseId=");
    expect(source).toContain("&lineId=");
    expect(source).not.toContain("/api/admin/users");
    expect(source).not.toContain("JSON.stringify({ state })");
  });

  it("picker grant flows to the shared card and request-check posts the checks route", () => {
    const picker = read("../src/components/picker-workflow.tsx");
    expect(picker).toContain("canRecordReplenishment,");
    expect(picker).not.toContain("canRecordReplenishment: false");
    const dashboard = read("../src/components/operations-dashboard.tsx");
    expect(dashboard).toContain("canRequestCheck");
    expect(dashboard).toContain("/lines/${lineId}/checks");
    const checks = read("../src/components/check-workflow.tsx");
    expect(checks).toContain("nextActionCode");
    expect(checks).toContain("rawProjections");
  });

  it("localizes note/selector labels, request-check, and action codes in EN/NL/PL/ES", () => {
    for (const locale of supportedLocales) {
      const tr = trFor(locale);
      for (const key of [
        "replenishmentNoteLabel",
        "replenishmentRetrieverLabel",
        "replenishmentAutoOwnerOption",
        "replenishmentLoadMore",
        "replenishmentDirectoryFailed",
        "replenishmentCompletedPending",
        "replenishmentCompletedUnassigned",
        "replenishmentWaitingSaved",
        "replenishmentNoOwnerError",
        "requestAnotherCheck",
        "requestCheckSaved",
        "requestCheckFailed",
        "nextActionREQUEST_CHECK",
        "blockingReasonNO_ACTIVE_CHECK",
        "navInstructionRequestCheck",
      ] as const) {
        const text = tr(key);
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toBe(key);
      }
      expect(tr("replenishmentCompletedPending", { name: "Ada", location: "01.AA.1" })).toContain("Ada");
      expect(tr("replenishmentCompletedPending", { name: "Ada", location: "01.AA.1" })).toContain("01.AA.1");
    }
  });

  it.each(supportedLocales)("shows no-stock resolution without any collection actions (%s)", locale => {
    const tr = trFor(locale);
    const html = renderToString(createElement(SharedCaseLineCard, {
      tr, caseId: "case-1", casePhase: "PICKING", line: line({ state: "RESOLVED", resolutionCode: "NO_STOCK" }),
      projections: new Map(), actions: idleActions({ canResolveStock: true, canRetrieve: true }),
    }));
    expect(html).toContain(tr("badgeNoStock"));
    expect(html).not.toContain("<button");
    expect(html).not.toContain(tr("confirmRetrieved"));
  });

  it("renders projection note/actor metadata on the line badge", () => {
    const tr = trFor("en");
    const html = renderToString(
      createElement(SharedCaseLineCard, {
        tr,
        caseId: "case-1",
        casePhase: "PICKING",
        line: line({ replenishmentState: "WAITING" }),
        projections: new Map([["line-1", {
          lineId: "line-1", displayStatus: "OPEN",
          replenishment: { state: "WAITING", note: "waiting on truck", actorName: "Ada", at: null },
          nextActionCode: null, actionOwnerName: null, blockingReasonCode: null,
        }]]),
        actions: idleActions({ canRecordReplenishment: false }),
      }),
    );
    expect(html).toContain("waiting on truck");
    expect(html).toContain("Ada");
  });
});
