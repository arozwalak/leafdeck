import { isMarker, type LogEntry, type ReviewEvent } from "../ports/review-log.ts";

/**
 * The grades that still count for each leaf, in order.
 * A reset hides every grade before it. An unreset removes the latest active
 * reset, so the older grades count again. Pure: the log is not touched.
 */
export function effectiveHistory(entries: readonly LogEntry[]): Map<string, ReviewEvent[]> {
  const grades = new Map<string, ReviewEvent[]>();
  // Per leaf: how many grades existed at each active reset, oldest first.
  const cuts = new Map<string, number[]>();
  for (const entry of entries) {
    const list = grades.get(entry.leafId) ?? [];
    grades.set(entry.leafId, list);
    if (!isMarker(entry)) {
      list.push(entry);
      continue;
    }
    const active = cuts.get(entry.leafId) ?? [];
    cuts.set(entry.leafId, active);
    if (entry.marker === "reset") active.push(list.length);
    else active.pop();
  }
  const result = new Map<string, ReviewEvent[]>();
  for (const [leafId, list] of grades) {
    const cut = cuts.get(leafId)?.at(-1) ?? 0;
    result.set(leafId, list.slice(cut));
  }
  return result;
}
