/** How the user settled a proposal: refused it, or had it written into a tree. */
export type Outcome = "rejected" | "applied";

/**
 * Remembers which proposals of a note the user has dealt with, so a second extraction of the
 * same note shows only what is new. A proposal id is stable for the same note and fact.
 */
export interface SettledStore {
  /** Records the outcome for each id. A repeat of an id keeps one record. */
  settle(noteId: string, proposalIds: readonly string[], outcome: Outcome): Promise<void>;
  /** The ids of every proposal of the note that was settled. */
  settledIds(noteId: string): Promise<ReadonlySet<string>>;
}
