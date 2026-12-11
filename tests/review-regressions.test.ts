import { describe, expect, it } from "vitest";
import { mergeTimeline } from "@/components/case-navigation";
import { detectPreset, presetRange } from "@/components/analytics/filters";
import { parseAnalyticsFilters } from "@/server/analytics";

describe("reporting calendar dates", () => {
  it.each([7, 30, 90] as const)("includes exactly %i calendar days through today", days => {
    for (const date of [new Date(2026, 11, 11), new Date(2026, 3, 1), new Date(2026, 10, 1)]) {
      const range = presetRange(days, date);
      const parsed = parseAnalyticsFilters(new URLSearchParams(range));
      expect((parsed.toExclusive!.getTime() - parsed.from.getTime()) / 86400000).toEqual(days);
      expect(detectPreset(range.from, range.to, date)).toEqual(String(days));
    }
  });
});

describe("timeline pagination", () => {
  const page = (n: number, ...ids: string[]) => ({ id: "order", events: ids.map(id => ({ id })), eventsPagination: { page: n, pageSize: 2 } });
  it("appends immutable events, refreshes the last page and isolates orders", () => {
    const first = page(1, "a", "b");
    const next = mergeTimeline(first, page(2, "c"));
    expect(next.events).toEqual([...first.events, { id: "c" }]);
    expect(mergeTimeline(next, page(2, "c", "d")).events.map(e => e.id)).toEqual(["a", "b", "c", "d"]);
    expect(mergeTimeline({ ...first, id: "other" }, page(2, "c"))).toEqual(page(2, "c"));
  });
});
