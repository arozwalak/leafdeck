import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { ImageResizeError, type ImageData, type ImageResizer } from "../../ports/image-resizer.ts";

const run = promisify(execFile);

export interface SipsImageResizerOptions {
  /** The folder for the short-lived work files. Default: the system temp folder. */
  workDir?: string;
  /** The longest time one tool call may take, in milliseconds. Default 30 seconds. */
  timeoutMs?: number;
}

/** What each input type is written as. A webp becomes a jpeg: sips reads webp but cannot write it. */
const FORMATS: Readonly<Record<string, { ending: string; format: string; mime: string }>> = {
  "image/png": { ending: ".png", format: "png", mime: "image/png" },
  "image/jpeg": { ending: ".jpg", format: "jpeg", mime: "image/jpeg" },
  "image/webp": { ending: ".webp", format: "jpeg", mime: "image/jpeg" },
};

/** Shrinks pictures with the sips tool that macOS ships. */
export class SipsImageResizer implements ImageResizer {
  private readonly workDir: string;
  private readonly timeoutMs: number;

  constructor(options: SipsImageResizerOptions = {}) {
    this.workDir = options.workDir ?? tmpdir();
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async resize(input: ImageData, maxSide: number): Promise<ImageData> {
    const kind = FORMATS[input.mime];
    if (kind === undefined) throw new ImageResizeError(`cannot shrink "${input.mime}"`);
    const dir = await mkdtemp(join(this.workDir, "leafdeck-sips-"));
    try {
      const source = join(dir, `in${kind.ending}`);
      await writeFile(source, input.bytes);
      const longSide = await this.longSideOf(source);
      // A webp always goes through sips so that it comes back as a jpeg. Other pictures that are small enough stay as they are.
      if (longSide <= maxSide && input.mime !== "image/webp") return input;
      const target = join(dir, `out.${kind.format === "jpeg" ? "jpg" : kind.format}`);
      await this.sips(["-Z", String(maxSide), "-s", "format", kind.format, source, "--out", target]);
      return { bytes: await readFile(target), mime: kind.mime };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The longer side of the picture in pixels. Rejects when the tool cannot read the file. */
  private async longSideOf(file: string): Promise<number> {
    const out = await this.sips(["-g", "pixelWidth", "-g", "pixelHeight", file]);
    const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1]);
    const height = Number(/pixelHeight: (\d+)/.exec(out)?.[1]);
    if (!Number.isFinite(width) || !Number.isFinite(height)) throw new ImageResizeError("the bytes are not a picture");
    return Math.max(width, height);
  }

  private async sips(args: string[]): Promise<string> {
    try {
      return (await run("sips", args, { timeout: this.timeoutMs })).stdout;
    } catch {
      throw new ImageResizeError("sips could not read the picture");
    }
  }
}
