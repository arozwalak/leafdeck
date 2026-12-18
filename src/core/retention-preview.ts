/** The due date of one reviewed leaf. */
export interface DatedLeaf {
  treeId: string;
  leafId: string;
  dueAt: string;
}

/** How a change of settings moves the schedule. */
export interface DueComparison {
  sooner: number;
  later: number;
  same: number;
  /** Leaves due at or before now, under the old and the new settings. */
  dueNow: { before: number; after: number };
}

const DAY_MS = 86_400_000;

/**
 * Compares two sets of due dates. A leaf moved when its date shifts by one day or more.
 * A leaf that is in only one set is ignored. The due-now counts cover the leaves in both sets.
 */
export function compareDueDates(before: readonly DatedLeaf[], after: readonly DatedLeaf[], now: string): DueComparison {
  const keyOf = (leaf: DatedLeaf): string => `${leaf.treeId}\u0000${leaf.leafId}`;
  const afterByKey = new Map(after.map((leaf) => [keyOf(leaf), leaf.dueAt] as const));
  const nowMs = Date.parse(now);
  const result: DueComparison = { sooner: 0, later: 0, same: 0, dueNow: { before: 0, after: 0 } };
  for (const leaf of before) {
    const newDue = afterByKey.get(keyOf(leaf));
    if (newDue === undefined) continue;
    const shift = Date.parse(newDue) - Date.parse(leaf.dueAt);
    if (shift <= -DAY_MS) result.sooner++;
    else if (shift >= DAY_MS) result.later++;
    else result.same++;
    if (Date.parse(leaf.dueAt) <= nowMs) result.dueNow.before++;
    if (Date.parse(newDue) <= nowMs) result.dueNow.after++;
  }
  return result;
}
