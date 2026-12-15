import type { FlaggedText } from "./priming-store.ts";

/**
 * Port for the text of a priming screen: 2 to 3 sentences of context or cause
 * for one leaf, in the language of the fact. An adapter asks a model; it rejects on failure.
 */
export interface PrimingWriter {
  write(input: {
    /** Ancestor bodies, root first. */
    trail: readonly string[];
    /** The fact the leaf states. */
    body: string;
    /** Earlier texts the reader flagged, newest first. The new text must not repeat their fault. */
    avoid: readonly FlaggedText[];
  }): Promise<string>;
}
