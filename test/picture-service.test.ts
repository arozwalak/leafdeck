import assert from "node:assert/strict";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FilePictureCache } from "../src/adapters/files/file-picture-cache.ts";
import { PictureService } from "../src/core/picture-service.ts";
import { ImageResizeError, type ImageData, type ImageResizer } from "../src/ports/image-resizer.ts";
import type { PictureCache } from "../src/ports/picture-cache.ts";
import { PictureError, type PictureFile, type PictureSource } from "../src/ports/picture-source.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

/** A source with a map of names to files, or to errors. */
function sourceOf(files: Record<string, PictureFile | PictureError>): PictureSource & { reads: number } {
  const source = {
    reads: 0,
    async find(name: string): Promise<PictureFile> {
      source.reads += 1;
      const hit = files[name];
      if (hit === undefined) throw new PictureError("not-found", `no picture "${name}"`);
      if (hit instanceof PictureError) throw hit;
      return hit;
    },
  };
  return source;
}

const png = (version = "v1"): PictureFile => ({ bytes: bytes("BIGPNG"), mime: "image/png", version, path: "Pics/a.png" });

/** A resizer that returns "small:<input>" and counts its calls. It fails for bytes "BAD". */
function resizerOf(): ImageResizer & { calls: Array<{ input: string; maxSide: number }> } {
  const resizer = {
    calls: [] as Array<{ input: string; maxSide: number }>,
    async resize(input: ImageData, maxSide: number): Promise<ImageData> {
      resizer.calls.push({ input: text(input.bytes), maxSide });
      if (text(input.bytes) === "BAD") throw new ImageResizeError("not a picture");
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { bytes: bytes(`small:${text(input.bytes)}`), mime: input.mime === "image/webp" ? "image/jpeg" : input.mime };
    },
  };
  return resizer;
}

function memoryCache(): PictureCache & { stored: Map<string, ImageData> } {
  const stored = new Map<string, ImageData>();
  return { stored, get: async (key) => stored.get(key) ?? null, put: async (key, image) => void stored.set(key, image) };
}

test("a picture comes back shrunk to the long side limit, with its type", async () => {
  const resizer = resizerOf();
  const service = new PictureService({ source: sourceOf({ "a.png": png() }), resizer, cache: memoryCache(), maxSide: 1200 });
  const out = await service.get("a.png");
  assert.equal(text(out.bytes), "small:BIGPNG");
  assert.equal(out.mime, "image/png");
  assert.deepEqual(resizer.calls, [{ input: "BIGPNG", maxSide: 1200 }]);
});

test("the second request for the same file version is served from the cache, with no new resize", async () => {
  const resizer = resizerOf();
  const service = new PictureService({ source: sourceOf({ "a.png": png() }), resizer, cache: memoryCache() });
  await service.get("a.png");
  const again = await service.get("a.png");
  assert.equal(text(again.bytes), "small:BIGPNG");
  assert.equal(resizer.calls.length, 1);
});

test("a changed file is shrunk again", async () => {
  const files: Record<string, PictureFile> = { "a.png": png("v1") };
  const resizer = resizerOf();
  const service = new PictureService({ source: sourceOf(files), resizer, cache: memoryCache() });
  await service.get("a.png");
  files["a.png"] = { ...png("v2"), bytes: bytes("NEWPNG") };
  assert.equal(text((await service.get("a.png")).bytes), "small:NEWPNG");
  assert.equal(resizer.calls.length, 2);
});

test("an svg and a gif go through unchanged, with no resize", async () => {
  const resizer = resizerOf();
  const files = { "a.svg": { bytes: bytes("<svg/>"), mime: "image/svg+xml", version: "1", path: "a.svg" }, "b.gif": { bytes: bytes("GIF"), mime: "image/gif", version: "1", path: "b.gif" } };
  const service = new PictureService({ source: sourceOf(files), resizer, cache: memoryCache() });
  assert.deepEqual((await service.get("a.svg")), { bytes: bytes("<svg/>"), mime: "image/svg+xml", path: "a.svg" });
  assert.equal(text((await service.get("b.gif")).bytes), "GIF");
  assert.equal(resizer.calls.length, 0);
});

test("a webp comes back as the jpeg that the resizer made", async () => {
  const service = new PictureService({ source: sourceOf({ "a.webp": { bytes: bytes("WEBP"), mime: "image/webp", version: "1", path: "a.webp" } }), resizer: resizerOf(), cache: memoryCache() });
  assert.equal((await service.get("a.webp")).mime, "image/jpeg");
});

test("the source failures pass through as they are", async () => {
  const service = new PictureService({
    source: sourceOf({ "cloud.png": new PictureError("not-ready", "cloud"), "huge.png": new PictureError("too-large", "huge") }),
    resizer: resizerOf(),
    cache: memoryCache(),
  });
  for (const [name, kind] of [["missing.png", "not-found"], ["cloud.png", "not-ready"], ["huge.png", "too-large"]] as const) {
    await assert.rejects(service.get(name), (error) => error instanceof PictureError && error.kind === kind);
  }
});

test("a file that is not a picture is a bad file, and the failure is not cached", async () => {
  const resizer = resizerOf();
  const cache = memoryCache();
  const service = new PictureService({ source: sourceOf({ "bad.png": { bytes: bytes("BAD"), mime: "image/png", version: "1", path: "bad.png" } }), resizer, cache });
  for (let round = 0; round < 2; round++) await assert.rejects(service.get("bad.png"), (error) => error instanceof PictureError && error.kind === "bad-file");
  assert.equal(resizer.calls.length, 2);
  assert.equal(cache.stored.size, 0);
});

test("two requests at once for one picture shrink it once", async () => {
  const resizer = resizerOf();
  const service = new PictureService({ source: sourceOf({ "a.png": png() }), resizer, cache: memoryCache() });
  const [one, two] = await Promise.all([service.get("a.png"), service.get("a.png")]);
  assert.equal(text(one.bytes), text(two.bytes));
  assert.equal(resizer.calls.length, 1);
});

test("a cache that cannot write does not fail the request", async () => {
  const cache: PictureCache = { get: async () => null, put: async () => Promise.reject(new Error("disk full")) };
  const logged: string[] = [];
  const service = new PictureService({ source: sourceOf({ "a.png": png() }), resizer: resizerOf(), cache, log: (message) => logged.push(message) });
  assert.equal(text((await service.get("a.png")).bytes), "small:BIGPNG");
  assert.equal(logged.length, 1);
});

test("the file cache keeps a picture and its type across instances, and misses are null", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-cache-"));
  await new FilePictureCache({ dir }).put("abc123", { bytes: bytes("DATA"), mime: "image/jpeg" });
  const reopened = new FilePictureCache({ dir });
  const hit = await reopened.get("abc123");
  assert.equal(text(hit?.bytes ?? new Uint8Array()), "DATA");
  assert.equal(hit?.mime, "image/jpeg");
  assert.equal(await reopened.get("other"), null);
  assert.deepEqual((await readdir(dir)).filter((name) => name.includes(".tmp")), []);
});

test("the file cache refuses a key that is not plain hex or letters", async () => {
  const cache = new FilePictureCache({ dir: await mkdtemp(join(tmpdir(), "leafdeck-cache-")) });
  await assert.rejects(cache.put("../escape", { bytes: bytes("x"), mime: "image/png" }));
  assert.equal(await cache.get("../escape"), null);
});
