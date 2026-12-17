import { createEmptyCard, fsrs, type Card, type FSRS, type Grade, Rating } from "ts-fsrs";

import type { LeafHistory, ScheduleResult, Scheduler } from "../../ports/scheduler.ts";
import type { ReviewEvent } from "../../ports/review-log.ts";

const RATING: Readonly<Record<ReviewEvent["grade"], Grade>> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

export interface FsrsSchedulerOptions {
  /** No interval is longer than this many days. Default: the library's 36500. */
  maxIntervalDays?: number;
}

const LIBRARY_MAX_INTERVAL_DAYS = 36_500;

/** The scheduler over ts-fsrs: the domain never imports the library. */
export class FsrsScheduler implements Scheduler {
  private readonly maxIntervalDays: number;
  /** One library instance for each retention value: the library takes the retention when it is built. */
  private readonly byRetention = new Map<number, FSRS>();

  constructor(options: FsrsSchedulerOptions = {}) {
    this.maxIntervalDays = options.maxIntervalDays ?? LIBRARY_MAX_INTERVAL_DAYS;
  }

  private scheduleFor(retention: number): FSRS {
    let schedule = this.byRetention.get(retention);
    if (schedule === undefined) {
      // Short-term steps off: a first Good or Easy goes straight to days.
      schedule = fsrs({ enable_short_term: false, request_retention: retention, maximum_interval: this.maxIntervalDays });
      this.byRetention.set(retention, schedule);
    }
    return schedule;
  }

  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    if (input.history.length === 0) {
      const fresh = createEmptyCard();
      return { leafId: input.leafId, dueAt: fresh.due.toISOString(), stability: fresh.stability };
    }
    const schedule = this.scheduleFor(input.retention);
    let card: Card = createEmptyCard();
    for (const event of input.history) {
      const result = schedule.next(card, event.reviewedAt, RATING[event.grade]);
      card = result.card;
    }
    return { leafId: input.leafId, dueAt: card.due.toISOString(), stability: card.stability };
  }
}
