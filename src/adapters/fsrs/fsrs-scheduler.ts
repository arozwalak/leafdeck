import { createEmptyCard, fsrs, type Card, type FSRS, type Grade, Rating } from "ts-fsrs";

import type { LeafHistory, ScheduleResult, Scheduler } from "../../ports/scheduler.ts";
import type { ReviewEvent } from "../../ports/review-log.ts";

const RATING: Readonly<Record<ReviewEvent["grade"], Grade>> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

/** The scheduler over ts-fsrs: the domain never imports the library. */
export class FsrsScheduler implements Scheduler {
  /** One library instance for each retention and cap pair: the library takes both when it is built. */
  private readonly instances = new Map<string, FSRS>();

  private scheduleFor(retention: number, maxIntervalDays: number): FSRS {
    const key = `${retention}|${maxIntervalDays}`;
    let schedule = this.instances.get(key);
    if (schedule === undefined) {
      // Short-term steps off: a first Good or Easy goes straight to days.
      schedule = fsrs({ enable_short_term: false, request_retention: retention, maximum_interval: maxIntervalDays });
      this.instances.set(key, schedule);
    }
    return schedule;
  }

  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    if (input.history.length === 0) {
      const fresh = createEmptyCard();
      return { leafId: input.leafId, dueAt: fresh.due.toISOString(), stability: fresh.stability };
    }
    const schedule = this.scheduleFor(input.retention, input.maxIntervalDays);
    let card: Card = createEmptyCard();
    for (const event of input.history) {
      const result = schedule.next(card, event.reviewedAt, RATING[event.grade]);
      card = result.card;
    }
    return { leafId: input.leafId, dueAt: card.due.toISOString(), stability: card.stability };
  }
}
