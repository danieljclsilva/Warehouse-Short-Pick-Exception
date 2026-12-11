type TimelineRecord = {
  id: string;
  events?: { id: string }[] | null;
  eventsPagination?: { page: number; pageSize: number } | null;
};

/** Keep earlier immutable events when loading or polling the current page. */
export function mergeTimeline<T extends TimelineRecord>(previous: T | null, incoming: T): T {
  const page = incoming.eventsPagination;
  if (!page || !previous || previous.id !== incoming.id || page.page === 1) return incoming;
  const prefix = previous.events?.slice(0, (page.page - 1) * page.pageSize) ?? [];
  const events = new Map([...prefix, ...(incoming.events ?? [])].map(event => [event.id, event]));
  return { ...incoming, events: [...events.values()] };
}

/** A notification may have opened a case. Never leave a stale line or order in the URL. */
export function syncCaseUrl(id: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("case") || params.get("case") === id) return;
  window.history.replaceState(null, "", id ? "/?case=" + encodeURIComponent(id) : "/");
}
