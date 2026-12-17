import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ImageData } from "../../ports/image-resizer.ts";
import type { PictureCache } from "../../ports/picture-cache.ts";

export interface FilePictureCacheOptions {
  /** The folder for the cached files. It is made when the first picture is stored. */
  dir: string;
}

const KEY = /^[A-Za-z0-9]+$/;
const ENDINGS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const MIMES: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** Keeps shrunk pictures as files: `<key>.png` or `<key>.jpg`. The ending says the media type. */
export class FilePictureCache implements PictureCache {
  private readonly dir: string;

  constructor(options: FilePictureCacheOptions) {
    this.dir = options.dir;
  }

  async get(key: string): Promise<ImageData | null> {
    if (!KEY.test(key)) return null;
    const names = await readdir(this.dir).catch(() => []);
    const name = names.find((candidate) => candidate.startsWith(`${key}.`) && !candidate.endsWith(".tmp"));
    const mime = name === undefined ? undefined : MIMES[name.slice(key.length + 1)];
    if (name === undefined || mime === undefined) return null;
    const bytes = await readFile(join(this.dir, name)).catch(() => null);
    return bytes === null ? null : { bytes, mime };
  }

  async put(key: string, image: ImageData): Promise<void> {
    const ending = ENDINGS[image.mime];
    if (!KEY.test(key) || ending === undefined) throw new Error(`cannot cache key "${key}" as ${image.mime}`);
    await mkdir(this.dir, { recursive: true });
    const target = join(this.dir, `${key}.${ending}`);
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, image.bytes);
    await rename(temp, target);
  }
}
