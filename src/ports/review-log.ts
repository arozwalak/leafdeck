/**
 * The truth of what happened at every review. Append-only by design.
 * The implementation never updates or deletes events.
 */

export type Grade = "again" | "hard" | "good" | "easy";

/** One grade the user gave on one leaf. */
export interface ReviewEvent {
  treeId: string;
  /** A leaf's identity is a stable block id in the outline. */
  leafId: string;
  grade: Grade;
  /** ISO 8601 instant of the grade. */
  reviewedAt: string;
  /** Set by a device that syncs offline grades. Absent for grades given online. */
  eventId?: string;
}

/**
 * A start-over marker for one leaf. A reset makes the leaf count as new and
 * hides older grades; an unreset removes the latest active reset. Never deleted.
 */
export interface ResetMarker {
  treeId: string;
  leafId: string;
  marker: "reset" | "unreset";
  /** ISO 8601 instant of the marker. */
  reviewedAt: string;
  /** Set by a device that syncs offline markers. Absent for markers given online. */
  eventId?: string;
}

/** Everything the log stores: grades and start-over markers. */
export type LogEntry = ReviewEvent | ResetMarker;

/** Tells a marker from a grade. */
export function isMarker(entry: LogEntry): entry is ResetMarker {
  return "marker" in entry;
}

/**
 * Port for the review history. The domain depends on this interface,
 * never on SQLite directly.
 */
export interface ReviewLog {
  /**
   * Adds every entry in the given order. Rejects the call if any entry is malformed.
   * An entry whose eventId is already stored is skipped, so a device may send it again.
   * Returns the entries it stored, in the given order.
   */
  append(events: readonly LogEntry[]): Promise<LogEntry[]>;
  /** Returns every stored entry in append order. */
  readAll(): Promise<LogEntry[]>;
}
