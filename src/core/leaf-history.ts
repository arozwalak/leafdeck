import { isMarker, type LogEntry, type ReviewEvent } from "../ports/review-log.ts";

/**
 * The grades that still count for each leaf, in order.
 * A reset hides every grade before it. An unreset removes the latest active
 * reset, so the older grades count again. Pure: the log is not touched.
 * Entries replay by the time they were given, not by the time they were logged,
 * so a device that syncs late takes its place. Equal times keep log order.
 */
export function effectiveHistory(entries: readonly LogEntry[]): Map<string, ReviewEvent[]> {
  const grades = new Map<string, ReviewEvent[]>();
  // Per leaf: how many grades existed at each active reset, oldest first.
  const cuts = new Map<string, number[]>();
  const byTime = entries.map((entry) => ({ entry, time: Date.parse(entry.reviewedAt) })).sort((a, b) => a.time - b.time);
  for (const { entry } of byTime) {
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
