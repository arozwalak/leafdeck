/**
 * Port to the pictures of the user's vault: the files that "![[name.png]]" lines point to.
 * Read only. Kept apart from VaultStore and NoteSource: pictures belong to the user.
 */

/** One picture file, read whole. */
export interface PictureFile {
  /** The file bytes. */
  bytes: Uint8Array;
  /** The media type, from the file ending: "image/png", "image/svg+xml" and so on. */
  mime: string;
  /** Changes when the file changes. A cache keys on it. */
  version: string;
  /** The path of the picture inside the vault, with "/" between folders. */
  path: string;
}

/**
 * Why a picture cannot be read.
 * - "not-found": no image file has that name, or the name is not a safe one.
 * - "not-ready": the file is in the vault, but this Mac has not downloaded it from iCloud.
 * - "too-large": the file is bigger than the limit.
 * - "bad-file": the file is not a picture that the app can read.
 */
export type PictureFailure = "not-found" | "not-ready" | "too-large" | "bad-file";

/** Error that a picture read raises. `kind` says what the caller shows on the card. */
export class PictureError extends Error {
  kind: PictureFailure;

  constructor(kind: PictureFailure, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Port for finding a picture by the name that a leaf uses. */
export interface PictureSource {
  /** Finds and reads the picture for a name as written in an embed. Rejects with a PictureError. */
  find(name: string): Promise<PictureFile>;
}
