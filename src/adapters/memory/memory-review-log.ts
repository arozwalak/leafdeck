import type { LogEntry, ReviewLog } from "../../ports/review-log.ts";

/** Fake for tests and the in-memory run mode. Holds events in append order. */
export class MemoryReviewLog implements ReviewLog {
  private readonly events: LogEntry[] = [];

  async append(newEvents: readonly LogEntry[]): Promise<void> {
    this.events.push(...newEvents);
  }

  async readAll(): Promise<LogEntry[]> {
    return [...this.events];
  }
}
