/**
 * Port to the tool that makes a picture smaller. Kept apart from the picture source:
 * where a picture comes from and how it shrinks change for different reasons.
 */

/** Picture bytes with their media type. */
export interface ImageData {
  bytes: Uint8Array;
  /** "image/png", "image/jpeg" or "image/webp". */
  mime: string;
}

/** Error that a resize raises: the bytes are not a picture that the tool can read. */
export class ImageResizeError extends Error {
  kind = "unreadable" as const;
}

/** Port for shrinking a picture. */
export interface ImageResizer {
  /**
   * Returns the picture with its long side at most `maxSide` pixels. A picture that is small enough comes back
   * unchanged. A webp comes back as jpeg. Rejects with an ImageResizeError for bytes that are not a picture.
   */
  resize(input: ImageData, maxSide: number): Promise<ImageData>;
}
