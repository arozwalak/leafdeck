/**
 * Port for the explanation lines under a leaf. Kept apart from TreeEditor:
 * the priming service needs only these two writes, and the queue needs none.
 * Failures are VaultEditError, the same kinds as every tree edit.
 */
export interface ExplanationEditor {
  /** Replaces the explanation lines of a leaf with plain text lines. The block id keeps its place. */
  setExplanation(input: { treeId: string; leafId: string; text: string }): Promise<void>;
  /** Removes the explanation lines of a leaf. */
  clearExplanation(input: { treeId: string; leafId: string }): Promise<void>;
}
