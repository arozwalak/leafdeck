import type { LogEntry, ReviewLog } from "../../ports/review-log.ts";

/** Fake for tests and the in-memory run mode. Holds events in append order. */
export class MemoryReviewLog implements ReviewLog {
  private readonly events: LogEntry[] = [];

  async append(newEvents: readonly LogEntry[]): Promise<LogEntry[]> {
    const stored: LogEntry[] = [];
    for (const event of newEvents) {
      if (event.eventId !== undefined && this.events.some((known) => known.eventId === event.eventId)) continue;
      this.events.push(event);
      stored.push(event);
    }
    return stored;
  }

  async readAll(): Promise<LogEntry[]> {
    return [...this.events];
  }
}
