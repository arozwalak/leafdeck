import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { deflateSync } from "node:zlib";

import { SipsImageResizer } from "../src/adapters/sips/sips-image-resizer.ts";
import { ImageResizeError } from "../src/ports/image-resizer.ts";

const run = promisify(execFile);

/** sips ships with macOS only. Where it is missing (a Linux CI runner), these tests are skipped. */
const HAS_SIPS = existsSync("/usr/bin/sips");
const onlyWithSips = { skip: HAS_SIPS ? false : "sips is not installed" };

/** CRC of a PNG chunk. */
function crc(buffer: Buffer): number {
  let c = ~0;
  for (const byte of buffer) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(body));
  return Buffer.concat([head, body, tail]);
}

/** A grey PNG of a given size, made here so the test needs no fixture file. */
function png(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // grey
  const rows = Buffer.alloc((width + 1) * height, 128);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** Width and height of picture bytes, read with sips itself. */
async function sizeOf(bytes: Uint8Array, ending: string): Promise<{ width: number; height: number }> {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-size-"));
  try {
    const file = join(dir, `x${ending}`);
    await writeFile(file, bytes);
    const { stdout } = await run("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
    return { width: Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]), height: Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]) };
  } finally {
    await rm(dir, { recursive: true });
  }
}

/** A jpeg of a given size, made from a png with sips. */
async function jpeg(width: number, height: number): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-jpeg-"));
  try {
    await writeFile(join(dir, "a.png"), png(width, height));
    await run("sips", ["-s", "format", "jpeg", join(dir, "a.png"), "--out", join(dir, "a.jpg")]);
    return await readFile(join(dir, "a.jpg"));
  } finally {
    await rm(dir, { recursive: true });
  }
}

test("a wide png over the limit comes back as a png with its long side at the limit", onlyWithSips, async () => {
  const out = await new SipsImageResizer().resize({ bytes: png(2400, 1200), mime: "image/png" }, 1200);
  assert.equal(out.mime, "image/png");
  assert.deepEqual(await sizeOf(out.bytes, ".png"), { width: 1200, height: 600 });
});

test("a tall picture is cut by its height", onlyWithSips, async () => {
  const out = await new SipsImageResizer().resize({ bytes: png(500, 2000), mime: "image/png" }, 1000);
  assert.deepEqual(await sizeOf(out.bytes, ".png"), { width: 250, height: 1000 });
});

test("a picture that is small enough comes back with the same bytes", onlyWithSips, async () => {
  const input = png(300, 200);
  const out = await new SipsImageResizer().resize({ bytes: input, mime: "image/png" }, 1200);
  assert.equal(out.mime, "image/png");
  assert.deepEqual(Buffer.from(out.bytes), input);
});

test("a jpeg over the limit stays a jpeg and shrinks", onlyWithSips, async () => {
  const out = await new SipsImageResizer().resize({ bytes: await jpeg(1800, 900), mime: "image/jpeg" }, 600);
  assert.equal(out.mime, "image/jpeg");
  assert.deepEqual(await sizeOf(out.bytes, ".jpg"), { width: 600, height: 300 });
});

test("bytes that are not a picture are unreadable", onlyWithSips, async () => {
  await assert.rejects(new SipsImageResizer().resize({ bytes: Buffer.from("not a picture at all"), mime: "image/png" }, 1200), (error) => error instanceof ImageResizeError && error.kind === "unreadable");
});

test("a media type that the tool does not shrink is unreadable", onlyWithSips, async () => {
  await assert.rejects(new SipsImageResizer().resize({ bytes: png(10, 10), mime: "application/pdf" }, 1200), ImageResizeError);
});

test("the work folder holds nothing afterwards, after success and after failure", onlyWithSips, async () => {
  const work = await mkdtemp(join(tmpdir(), "leafdeck-work-"));
  const resizer = new SipsImageResizer({ workDir: work });
  await resizer.resize({ bytes: png(2400, 1200), mime: "image/png" }, 1200);
  await assert.rejects(resizer.resize({ bytes: Buffer.from("junk"), mime: "image/png" }, 1200));
  assert.deepEqual(await readdir(work), []);
  await rm(work, { recursive: true });
});
