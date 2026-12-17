/**
 * Port to the notes of the user's vault: the text that extraction reads.
 * Kept apart from VaultStore: trees are the app's own files, notes belong to the user.
 */

/** One note in the list. */
export interface NoteInfo {
  /** The path of the note inside the vault, with "/" between folders and the ".md" ending. */
  noteId: string;
  /** The file name without the ending. */
  title: string;
}

/** A note with its full text. */
export interface Note extends NoteInfo {
  text: string;
}

/** Why a note cannot be read. "invalid" is a bad id; "unknown" is a note the app does not offer. */
export type NoteFailure = "unknown" | "invalid";

/** Error that a note read raises. `kind` says what the caller can do about it. */
export class NoteError extends Error {
  kind: NoteFailure;

  constructor(kind: NoteFailure, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Port for listing and reading notes. Read only: extraction never changes a note. */
export interface NoteSource {
  /** Lists notes, sorted by path. A query keeps the notes whose path contains it, in any letter case. */
  listNotes(query?: string): Promise<readonly NoteInfo[]>;
  /** Reads one note. Rejects with a NoteError for a bad id or a note that is not offered. */
  readNote(noteId: string): Promise<Note>;
}
