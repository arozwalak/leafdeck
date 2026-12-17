import { createHash } from "node:crypto";

import { ImageResizeError, type ImageData, type ImageResizer } from "../ports/image-resizer.ts";
import type { PictureCache } from "../ports/picture-cache.ts";
import { PictureError, type PictureSource } from "../ports/picture-source.ts";

export interface PictureServiceOptions {
  source: PictureSource;
  resizer: ImageResizer;
  cache: PictureCache;
  /** The longest side of a shrunk picture, in pixels. Default 1200. */
  maxSide?: number;
  /** Where a note about a cache that failed goes. Default console.warn. */
  log?: (message: string) => void;
}

/** A picture that is ready to send: the bytes, the media type and the path inside the vault. */
export interface ServedPicture extends ImageData {
  path: string;
}

const DEFAULT_MAX_SIDE = 1200;
/** Media types that the resizer cannot shrink without damage: they go out as they are. */
const UNCHANGED = new Set(["image/svg+xml", "image/gif"]);

/** Finds a picture by name, shrinks it once, and serves the shrunk copy from the cache after that. */
export class PictureService {
  private readonly source: PictureSource;
  private readonly resizer: ImageResizer;
  private readonly cache: PictureCache;
  private readonly maxSide: number;
  private readonly log: (message: string) => void;
  private readonly running = new Map<string, Promise<ImageData>>();

  constructor(options: PictureServiceOptions) {
    this.source = options.source;
    this.resizer = options.resizer;
    this.cache = options.cache;
    this.maxSide = options.maxSide ?? DEFAULT_MAX_SIDE;
    this.log = options.log ?? ((message) => console.warn(message));
  }

  /** Rejects with a PictureError: not-found, not-ready, too-large, or bad-file. */
  async get(name: string): Promise<ServedPicture> {
    const file = await this.source.find(name);
    if (UNCHANGED.has(file.mime)) return { bytes: file.bytes, mime: file.mime, path: file.path };
    const key = createHash("sha256").update(`${file.path}|${file.version}|${this.maxSide}`).digest("hex");
    let job = this.running.get(key);
    if (job === undefined) {
      job = this.shrink(key, file.bytes, file.mime).finally(() => this.running.delete(key));
      this.running.set(key, job);
    }
    return { ...(await job), path: file.path };
  }

  private async shrink(key: string, bytes: Uint8Array, mime: string): Promise<ImageData> {
    const hit = await this.cache.get(key).catch(() => null);
    if (hit !== null) return hit;
    let image: ImageData;
    try {
      image = await this.resizer.resize({ bytes, mime }, this.maxSide);
    } catch (error) {
      if (error instanceof ImageResizeError) throw new PictureError("bad-file", error.message);
      throw error;
    }
    // A failed write costs only a repeat of the work.
    await this.cache.put(key, image).catch((error: unknown) => this.log(`picture cache could not write: ${String(error)}`));
    return image;
  }
}
