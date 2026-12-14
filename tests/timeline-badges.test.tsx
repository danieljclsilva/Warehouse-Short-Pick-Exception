import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { getMessages, supportedLocales, translate, type Locale } from "@/i18n/messages";
import { CaseStatusBadge, statusGroupFor } from "@/components/case-status-badge";
import { CaseTimeline, checkCompletedDetail, timelineLabelFor } from "@/components/case-timeline";
import { OperationsDashboard } from "@/components/operations-dashboard";
import { PickerWorkflow } from "@/components/picker-workflow";
import { CheckWorkflow } from "@/components/check-workflow";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const trFor = (locale: Locale) => {
  const { messages } = getMessages(locale);
  return (key: Parameters<typeof translate>[1], values?: Record<string, string>) => translate(messages, key, values);
};

const event = (overrides: Record<string, unknown> = {}) => ({
  id: "event-1",
  eventType: "CHECK_COMPLETED",
  createdAt: "2026-09-28T10:00:00.000Z",
  actorName: "Checker One",
  ...overrides,
});

const messages = [{ id: "message-1", message: "looking into it", authorName: "Troubleshooter", createdAt: "2026-09-28T10:05:00.000Z" }];

describe("timeline completion-code rendering", () => {
  it.each(supportedLocales)("groups only consecutive failures for the same worker, line and pickup point (%s)", (locale) => {
    const tr = trFor(locale);
    const failed = (n: number, overrides = {}) => event({
      id: String(n), eventType: "RETRIEVAL_FAILED", shortPickLineId: "line-a", actorUserId: "worker",
      details: { retrievalLocation: "01.AA.1" }, createdAt: `2026-09-28T10:0${n}:00.000Z`, ...overrides,
    });
    const html = renderToString(createElement(CaseTimeline, {
      tr, formatDate: value => value, messages,
      events: [failed(1), failed(2), failed(3), failed(4, { actorUserId: "other" }),
        failed(6, { actorUserId: "other" }), failed(7), failed(8, { shortPickLineId: "line-b" }),
        failed(9, { shortPickLineId: "line-b", details: { retrievalLocation: "02.BB.2" } })],
    }));
    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html).toContain(tr("timelinePickupReports", { count: "3" }));
    expect(html.match(/data-testid="timeline-event"/g)).toHaveLength(8);
    expect(html.match(/data-testid="timeline-message"/g)).toHaveLength(1);
    expect(html).toContain("02.BB.2");
    expect(html.slice(html.indexOf("<details"), html.indexOf("</details>"))).toContain("10:03:00");
  });

  it("renders FOUND_AT_ORIGINAL distinctly from FOUND with location context", () => {
    const tr = trFor("en");
    const atOriginal = checkCompletedDetail(event({ completionCode: "FOUND_AT_ORIGINAL", originalLocation: "01.AA.1" }), tr);
    const atNew = checkCompletedDetail(event({ completionCode: "FOUND", discoveredLocation: "02.BB.2" }), tr);
    expect(atOriginal).toContain(tr("timelineResolutionFOUND_AT_ORIGINAL"));
    expect(atOriginal).toContain("01.AA.1");
    expect(atNew).toContain(tr("timelineResolutionFOUND"));
    expect(atNew).toContain("02.BB.2");
    expect(atOriginal).not.toBe(atNew);
  });

  it("renders every resolution code localized in all four languages", () => {
    for (const locale of supportedLocales) {
      const tr = trFor(locale);
      for (const code of ["FOUND", "FOUND_AT_ORIGINAL", "NOT_FOUND", "WRONG_LOCATION", "OTHER"] as const) {
        const text = checkCompletedDetail(event({ completionCode: code }), tr);
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toBe(code);
      }
    }
  });

  it("falls back truthfully for sparse legacy events without inventing values", () => {
    const tr = trFor("en");
    expect(checkCompletedDetail(event({ completionCode: null }), tr)).toBe(tr("timelineSparseCompletion"));
    expect(checkCompletedDetail(event({}), tr)).toBe(tr("timelineSparseCompletion"));
    const sparse = checkCompletedDetail(event({ completionCode: null }), tr);
    expect(sparse).not.toMatch(/[A-Z]{2,}\.\d/);
  });

  it("renders the shared timeline with localized rows and one message row", () => {
    const tr = trFor("en");
    const html = renderToString(
      createElement(CaseTimeline, {
        tr,
        formatDate: (value: string) => value,
        events: [
          event({ id: "e1", completionCode: "FOUND_AT_ORIGINAL", originalLocation: "01.AA.1" }),
          { id: "e2", eventType: "CASE_MESSAGE_ADDED", createdAt: "2026-09-28T10:01:00.000Z", actorName: "System" },
        ],
        messages,
      }),
    );
    expect(html).toContain(tr("timelineResolutionFOUND_AT_ORIGINAL"));
    expect(html).toContain("01.AA.1");
    expect(html).toContain("looking into it");
    expect(html.match(/timeline-message/g)?.length ?? 0).toBe(1);
  });
});

describe("timeline assignment names", () => {
  it("states the assignee on assignment rows and omits it when unknown", () => {
    const tr = trFor("en");
    expect(timelineLabelFor(event({ eventType: "CHECK_ASSIGNED", assigneeName: "Checker Two" }), tr)).toBe(
      `${tr("event_CHECK_ASSIGNED")} — ${tr("timelineAssignedTo", { name: "Checker Two" })}`,
    );
    expect(timelineLabelFor(event({ eventType: "CHECK_CLAIMED", assigneeName: "Checker One" }), tr)).toBe(
      `${tr("event_CHECK_CLAIMED")} — ${tr("timelineAssignedTo", { name: "Checker One" })}`,
    );
    expect(timelineLabelFor(event({ eventType: "RETRIEVAL_ASSIGNED", assigneeName: "Retriever One" }), tr)).toBe(
      `${tr("event_RETRIEVAL_ASSIGNED")} — ${tr("timelineAssignedTo", { name: "Retriever One" })}`,
    );
    // Unknown/deleted accounts render the bare label — never an invented name.
    expect(timelineLabelFor(event({ eventType: "CHECK_ASSIGNED", assigneeName: null }), tr)).toBe(tr("event_CHECK_ASSIGNED"));
    expect(timelineLabelFor(event({ eventType: "CHECK_COMPLETED", completionCode: "NOT_FOUND", assigneeName: "Someone" }), tr)).not.toContain("Someone");
  });

  it("localizes the assignee suffix in all four languages", () => {
    for (const locale of supportedLocales) {
      const tr = trFor(locale);
      const text = timelineLabelFor(event({ eventType: "CHECK_ASSIGNED", assigneeName: "Sam" }), tr);
      expect(text).toContain(tr("event_CHECK_ASSIGNED"));
      expect(text).toContain("Sam");
      expect(text).not.toBe("Sam");
    }
  });
});

describe("status badges", () => {
  it("groups coded statuses into waiting / ready / done", () => {
    expect(statusGroupFor("OPEN")).toBe("waiting");
    expect(statusGroupFor("CHECKING")).toBe("waiting");
    expect(statusGroupFor("TROUBLESHOOTING")).toBe("waiting");
    expect(statusGroupFor("NOT_FOUND")).toBe("waiting");
    expect(statusGroupFor("WRONG_LOCATION")).toBe("waiting");
    expect(statusGroupFor("FOUND")).toBe("ready");
    expect(statusGroupFor("FOUND_AT_ORIGINAL")).toBe("ready");
    expect(statusGroupFor("RETRIEVING")).toBe("ready");
    expect(statusGroupFor("FOUND", "PENDING")).toBe("ready");
    expect(statusGroupFor("RESOLVED")).toBe("done");
    expect(statusGroupFor("RETRIEVED")).toBe("done");
    expect(statusGroupFor("CLOSED")).toBe("done");
    expect(statusGroupFor("CANCELLED")).toBe("done");
    expect(statusGroupFor("SOMETHING_NEW")).toBe("waiting");
  });

  it("renders the stable CSS class per group in all four languages", () => {
    for (const locale of supportedLocales) {
      const tr = trFor(locale);
      for (const [status, group] of [["OPEN", "waiting"], ["FOUND", "ready"], ["RESOLVED", "done"]] as const) {
        const html = renderToString(createElement(CaseStatusBadge, { status, tr }));
        expect(html).toContain(`case-status-${group}`);
        expect(html).toContain(`status-badge-case-${group}`);
        expect(html).not.toBe(status);
      }
    }
  });
});

describe("timeline surfaces render badges and codes", () => {
  const dashboardProps = {
    locale: "en",
    canCreateManual: false,
    canMessage: false,
    canAssign: false,
    canClose: false,
    canReopen: false,
    canChangePhase: false,
  } as const;

  it("dashboard renders (case cards fetch client-side; badge unit covered separately)", () => {
    const html = renderToString(createElement(OperationsDashboard, { ...dashboardProps, tr: trFor("en") }));
    expect(html).toContain("Operations dashboard");
    expect(html).not.toContain("status-badge-case-");
  });

  it("picker detail timeline section is wired to the shared timeline", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/components/picker-workflow.tsx", import.meta.url)), "utf8");
    const detailView = readFileSync(fileURLToPath(new URL("../src/components/case-detail-view.tsx", import.meta.url)), "utf8");
    expect(source).toContain("CaseDetailView");
    expect(source).toContain("SharedCaseLineCard");
    expect(detailView).toContain("case-timeline-section");
    expect(detailView).toContain("<CaseTimeline");
  });

  it("picker My Work and check views render without crashing", () => {
    const picker = renderToString(
      createElement(PickerWorkflow, {
        userId: "u1",
        locale: "en",
        tr: trFor("en"),
        canReportShortPick: true,
        canViewOwnCases: false,
        canOverrideDuplicateLine: false,
        canStage: false,
        canConfirmRetrieval: false,
        canClose: false,
      }),
    );
    expect(picker).toContain("picker-workflow");
    const checks = renderToString(
      createElement(CheckWorkflow, {
        userId: "u1",
        locale: "en",
        tr: trFor("en"),
        canViewAvailable: false,
        canClaim: false,
        canComplete: false,
        canAssign: false,
        canReassign: false,
        canRetrieve: false,
        canMessage: false,
      }),
    );
    expect(checks).toContain("check-workflow");
  });
});

describe("badge and timeline CSS (390px)", () => {
  const ruleBody = (css: string, selector: string): string => {
    const match = css.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`, "s"));
    if (!match) throw new Error(`missing CSS rule: ${selector}`);
    return match[1]!;
  };
  it("wraps badge rows with no overflow at 390px", () => {
    const css = readFileSync(fileURLToPath(new URL("../src/app/globals.css", import.meta.url)), "utf8");
    const badge = ruleBody(css, "\\.case-status-badge");
    expect(badge).toMatch(/max-width:\s*100%/);
    expect(badge).toMatch(/overflow-wrap:\s*anywhere/);
    expect(badge).not.toMatch(/overflow:\s*hidden/);
    const row = ruleBody(css, "(?:^|\\n)\\.case-badges");
    expect(row).toMatch(/flex-wrap:\s*wrap/);
    const timeline = ruleBody(css, "\\.case-shared-timeline li");
    expect(timeline).toMatch(/overflow-wrap:\s*anywhere/);
  });
});

describe("timeline result note", () => {
  it("appends the localized result note when present and omits it when absent", () => {
    for (const locale of supportedLocales) {
      const tr = trFor(locale);
      const withNote = checkCompletedDetail(
        event({ completionCode: "FOUND", discoveredLocation: "02.BB.2", resultMessage: "behind pallet 04" }),
        tr,
      );
      expect(withNote).toContain(tr("timelineResultNote", { message: "behind pallet 04" }));
      const without = checkCompletedDetail(event({ completionCode: "FOUND", discoveredLocation: "02.BB.2" }), tr);
      expect(without).not.toContain(tr("timelineResultNote", { message: "behind pallet 04" }));
      expect(without).not.toContain("behind pallet 04");
    }
  });
});
describe("timeline messaging format and fit-width badges", () => {
  it("renders rows as Name colon text", () => {
    const tr = trFor("en");
    const html = renderToString(
      createElement(CaseTimeline, {
        tr,
        formatDate: (value: string) => value,
        events: [event({ id: "e1", eventType: "SHORT_PICK_ADDED", actorName: "TEST Demo Picker One" })],
        messages: [],
      }),
    );
    expect(html).toContain('data-testid="timeline-actor">TEST Demo Picker One</strong>');
    expect(html).toContain("Short pick reported");
  });
  it("keeps badges fit-width with wrapping and lets actions stretch", () => {
    const css = readFileSync(fileURLToPath(new URL("../src/app/globals.css", import.meta.url)), "utf8");
    const ruleBody = (selector: string): string => {
      const match = css.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`, "s"));
      if (!match) throw new Error(`missing CSS rule: ${selector}`);
      return match[1]!;
    };
    expect(ruleBody("\\.responsible-badge")).toMatch(/width:\s*fit-content/);
    expect(ruleBody("\\.responsible-badge")).toMatch(/max-width:\s*100%/);
    expect(ruleBody("\\.case-status-badge")).toMatch(/width:\s*fit-content/);
    expect(ruleBody("\\.replenishment-badge")).toMatch(/width:\s*fit-content/);
    expect(ruleBody("\\.retrieval-badge")).toMatch(/width:\s*fit-content/);
    expect(ruleBody("\\.check-detail-lines > div")).not.toMatch(/justify-items:\s*start/);
  });
});
describe("shared line card parity", () => {
  it("renders one badge, stacked reporter, and the location reporter on both screens", async () => {
    const card = await import("@/components/case-line-card");
    expect(typeof card.SharedCaseLineCard).toBe("function");
    expect(typeof card.SharedInlineLocationForm).toBe("function");
    expect(typeof card.SharedCaseTimeline).toBe("function");
    const checks = readFileSync(fileURLToPath(new URL("../src/components/check-workflow.tsx", import.meta.url)), "utf8");
    const drawer = readFileSync(fileURLToPath(new URL("../src/components/operations-dashboard.tsx", import.meta.url)), "utf8");
    for (const source of [checks, drawer]) {
      expect(source).toContain("SharedCaseLineCard");
      expect(source).not.toContain("lineStateLabel");
    }
    expect(checks).toContain("SharedInlineLocationForm");
    expect(drawer).toContain("LocationReporter");
  });
});
describe("case-detail header sync", () => {
  it("shows the phase badge next to the status badge, drops the redundant order-status line, and keeps badges content-width", () => {
    const drawer = readFileSync(fileURLToPath(new URL("../src/components/operations-dashboard.tsx", import.meta.url)), "utf8");
    const checks = readFileSync(fileURLToPath(new URL("../src/components/check-workflow.tsx", import.meta.url)), "utf8");
    const lineCss = readFileSync(fileURLToPath(new URL("../src/components/operations-dashboard.module.css", import.meta.url)), "utf8");
    expect(drawer).toContain("caseStatusBadge");
    expect(drawer).toContain("styles.phase");
    expect(checks).toContain("CaseStatusBadge");
    expect(checks).toContain("headingActions");
    expect(checks).toContain("case-badges");
    expect(checks).toContain("case-phase");
    expect(drawer).not.toContain("physicalStateLabel");
    expect(checks).not.toContain("physicalShortPickHold");
    const lineRule = lineCss.match(/\.line\s*\{([^}]*)\}/);
    expect(lineRule?.[1] ?? "").not.toMatch(/justify-items:\s*start/);
  });
});
