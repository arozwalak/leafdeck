import { createEmptyCard, fsrs, type Card, type Grade, Rating } from "ts-fsrs";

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
  // Short-term steps off: a first Good or Easy goes straight to days.
  private readonly schedule = fsrs({ enable_short_term: false });

  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    if (input.history.length === 0) {
      const fresh = createEmptyCard();
      return { leafId: input.leafId, dueAt: fresh.due.toISOString(), stability: fresh.stability };
    }
    let card: Card = createEmptyCard();
    for (const event of input.history) {
      const result = this.schedule.next(card, event.reviewedAt, RATING[event.grade]);
      card = result.card;
    }
    return { leafId: input.leafId, dueAt: card.due.toISOString(), stability: card.stability };
  }
}
