import type { Outcome, SettledStore } from "../../ports/settled-store.ts";

/** Fake that keeps the records in memory. */
export class MemorySettledStore implements SettledStore {
  private readonly byNote = new Map<string, Map<string, Outcome>>();

  async settle(noteId: string, proposalIds: readonly string[], outcome: Outcome): Promise<void> {
    const ids = this.byNote.get(noteId) ?? new Map<string, Outcome>();
    for (const id of proposalIds) ids.set(id, outcome);
    this.byNote.set(noteId, ids);
  }

  async settledIds(noteId: string): Promise<ReadonlySet<string>> {
    return new Set(this.byNote.get(noteId)?.keys() ?? []);
  }
}
