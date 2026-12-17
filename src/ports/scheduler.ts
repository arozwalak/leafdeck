/**
 * Port over the scheduling library (ts-fsrs). The domain depends on this
 * interface, never on the library directly.
 */

import type { ReviewEvent } from "./review-log.ts";

/** The evidence one leaf has: its whole grade history, in append order. */
export interface LeafHistory {
  leafId: string;
  history: readonly ReviewEvent[];
  /** The target retention of the leaf as a fraction: 0.9 means 90 percent. It changes the intervals only. */
  retention: number;
  /** No interval is longer than this many days. */
  maxIntervalDays: number;
}

/** The scheduler verdict for one leaf. */
export interface ScheduleResult {
  leafId: string;
  /** ISO 8601 instant when the leaf is due next. */
  dueAt: string;
  /** FSRS stability in days; 0 for a leaf with no history. */
  stability: number;
}

export interface Scheduler {
  /** Decides the next due instant from one leaf's full history. */
  nextDue(input: LeafHistory): Promise<ScheduleResult>;
}
