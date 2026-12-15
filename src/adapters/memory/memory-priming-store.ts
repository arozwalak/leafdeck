import type { FlaggedText, PrimingStore, WrittenText } from "../../ports/priming-store.ts";

/** Fake for tests. */
export class MemoryPrimingStore implements PrimingStore {
  private readonly texts = new Map<string, WrittenText>();

  async written(leafId: string): Promise<WrittenText | null> {
    return this.texts.get(leafId) ?? null;
  }

  async rememberWritten(leafId: string, text: WrittenText): Promise<void> {
    this.texts.set(leafId, { ...text });
  }

  async forgetWritten(leafId: string): Promise<void> {
    this.texts.delete(leafId);
  }

  private readonly primed = new Map<string, string>();

  async markPrimed(leafId: string, at: Date): Promise<void> {
    const iso = at.toISOString();
    const latest = this.primed.get(leafId);
    if (latest === undefined || iso >= latest) this.primed.set(leafId, iso);
  }

  async lastPrimedAt(leafId: string): Promise<string | null> {
    return this.primed.get(leafId) ?? null;
  }

  private readonly flaggedRows: Array<FlaggedText & { leafId: string }> = [];

  async flag(leafId: string, text: string, reason: string): Promise<void> {
    this.texts.delete(leafId);
    this.flaggedRows.unshift({ leafId, text, reason });
  }

  async flagged(leafId: string): Promise<FlaggedText[]> {
    return this.flaggedRows
      .filter((row) => row.leafId === leafId)
      .slice(0, 3)
      .map(({ text, reason }) => ({ text, reason }));
  }
}
