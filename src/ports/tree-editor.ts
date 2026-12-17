/** Why an edit failed. The app server maps each kind to an HTTP status. */
export type EditFailure = "unknown" | "conflict" | "invalid";

/** Error that an edit raises. `kind` says what the caller can do about it. */
export class VaultEditError extends Error {
  kind: EditFailure;

  constructor(kind: EditFailure, message: string) {
    super(message);
    this.kind = kind;
  }
}

/**
 * Port for changing a tree. Kept apart from VaultStore: the review queue
 * only reads, so it never depends on the write side (interface segregation).
 */
export interface TreeEditor {
  /**
   * Adds a leaf as the last child of `parentId`, or at the top when null. Returns the new block id.
   * `branches` names branches to put it under, outermost first: one with that name is reused, a missing one is made.
   * `explanation` becomes detail lines under the leaf; `source` is the title of the note it came from.
   */
  addLeaf(input: { treeId: string; parentId: string | null; body: string; branches?: readonly string[]; explanation?: string; source?: string }): Promise<{ leafId: string }>;
  /** Replaces the text of a leaf. Its id, tags and history stay. */
  rewordLeaf(input: { treeId: string; leafId: string; body: string }): Promise<void>;
  /** Gives an id to every bullet that has none. Returns how many it added. */
  stampIds(treeId: string): Promise<number>;
}
