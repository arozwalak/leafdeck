import type { FlaggedQuestion, NewQuestion, QuestionStore, StoredQuestion } from "../../ports/question-store.ts";

/** Fake for tests. */
export class MemoryQuestionStore implements QuestionStore {
  private readonly rows = new Map<string, StoredQuestion>();

  async get(leafId: string): Promise<StoredQuestion | null> {
    return this.rows.get(leafId) ?? null;
  }

  async put(question: NewQuestion): Promise<void> {
    this.rows.set(question.leafId, { ...question, uses: 0 });
  }

  private readonly flaggedRows: Array<FlaggedQuestion & { leafId: string }> = [];

  async flag(leafId: string, reason: string): Promise<boolean> {
    const row = this.rows.get(leafId);
    if (row === undefined) return false;
    this.rows.delete(leafId);
    this.flaggedRows.unshift({ leafId, question: row.question, reason });
    return true;
  }

  async flagged(leafId: string): Promise<FlaggedQuestion[]> {
    return this.flaggedRows
      .filter((row) => row.leafId === leafId)
      .slice(0, 3)
      .map(({ question, reason }) => ({ question, reason }));
  }

  async used(leafId: string): Promise<void> {
    const row = this.rows.get(leafId);
    if (row !== undefined) row.uses += 1;
  }
}
