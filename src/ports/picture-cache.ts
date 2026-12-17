/**
 * Port to the store of shrunk pictures. A picture that was shrunk once is read from here next time.
 */

import type { ImageData } from "./image-resizer.ts";

export interface PictureCache {
  /** The picture stored under a key, or null. */
  get(key: string): Promise<ImageData | null>;
  /** Stores a picture under a key. */
  put(key: string, image: ImageData): Promise<void>;
}
