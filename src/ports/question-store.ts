/**
 * A built-in id ("true-false", "multiple-choice", "why", "case") or the name of a custom type.
 * Choice types show options. Reveal types keep one model answer in `options[0]`.
 */
export type QuestionType = string;

export interface NewQuestion {
  leafId: string;
  type: QuestionType;
  /** Fingerprint of the leaf text the question was written from. */
  bodyKey: string;
  question: string;
  options: readonly string[];
  /** Index of the correct option. */
  answer: number;
}

export interface StoredQuestion extends NewQuestion {
  /** Graded reviews that showed this question. */
  uses: number;
}

/** A question that the reader flagged as bad. */
export interface FlaggedQuestion {
  question: string;
  /** Short reason from the reader, or an empty string. */
  reason: string;
}

/** Keeps one current question for each leaf. */
export interface QuestionStore {
  get(leafId: string): Promise<StoredQuestion | null>;
  /** Replaces the question of the leaf and sets its uses to zero. */
  put(question: NewQuestion): Promise<void>;
  /** Counts one use. Does nothing when the leaf has no question. */
  used(leafId: string): Promise<void>;
  /** Removes the question and keeps its text and reason. Returns false when the leaf had none. */
  flag(leafId: string, reason: string, at: Date): Promise<boolean>;
  /** The latest flagged questions of the leaf, newest first, at most three. */
  flagged(leafId: string): Promise<FlaggedQuestion[]>;
}
