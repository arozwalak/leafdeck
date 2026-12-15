/** What the app remembers about the explanation text it wrote under a leaf. */
export interface WrittenText {
  /** Fingerprint of the text the app wrote. While the file still matches it, the text is the app's. */
  fingerprint: string;
  /** Fingerprint of the leaf text it was written from. A reword makes the text stale. */
  bodyKey: string;
}

/** An explanation text that the reader flagged as bad. */
export interface FlaggedText {
  text: string;
  /** Short reason from the reader, or an empty string. */
  reason: string;
}

/**
 * Keeps the app's side of priming: which explanation text it wrote, when priming last
 * showed, and which texts the reader flagged. The text itself lives in the vault, not here.
 */
export interface PrimingStore {
  /** The record of the text the app wrote under the leaf, or null when it wrote none (or it was forgotten). */
  written(leafId: string): Promise<WrittenText | null>;
  /** Records the text the app wrote. Replaces the earlier record of the leaf. */
  rememberWritten(leafId: string, text: WrittenText): Promise<void>;
  /** Drops the record, so the text under the leaf counts as the user's. */
  forgetWritten(leafId: string): Promise<void>;
  /** Records that the priming screen showed for the leaf at this instant. */
  markPrimed(leafId: string, at: Date): Promise<void>;
  /** ISO instant of the latest showing, or null when priming never showed for the leaf. */
  lastPrimedAt(leafId: string): Promise<string | null>;
  /** Keeps a flagged text with its reason and forgets the ownership record of the leaf. */
  flag(leafId: string, text: string, reason: string, at: Date): Promise<void>;
  /** The latest flagged texts of the leaf, newest first, at most three. */
  flagged(leafId: string): Promise<FlaggedText[]>;
}
