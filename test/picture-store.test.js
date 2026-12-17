import assert from "node:assert/strict";
import { test } from "node:test";

import { pictureUsage, syncPictures } from "../public/picture-store.js";

const MB = 1024 * 1024;

function fakeStorage() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value), removeItem: (key) => void items.delete(key) };
}

/** A Cache Storage cache: url to a body of a given size. */
function fakeCache() {
  const stored = new Map();
  return {
    stored,
    match: async (url) => (stored.has(url) ? { ok: true, blob: async () => ({ size: stored.get(url) }) } : undefined),
    put: async (url, response) => void stored.set(url, (await response.blob()).size),
    delete: async (url) => stored.delete(url),
    keys: async () => [...stored.keys()].map((url) => ({ url })),
  };
}

/** A fetch that serves the sizes in the map as 200, and the statuses in `failures` as errors. Counts calls. */
function fakeFetch(sizes, failures = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, cache: init?.cache });
    if (failures[url] !== undefined) return { ok: false, status: failures[url], clone() { return this; }, blob: async () => ({ size: 0 }) };
    const size = sizes[url];
    if (size === undefined) throw new Error("offline");
    return { ok: true, status: 200, clone() { return this; }, blob: async () => ({ size }) };
  };
  fn.calls = calls;
  return fn;
}

const leaf = (leafId, ...urls) => ({ leafId, pictures: urls.map((url) => ({ name: url.split("/").pop(), url, alt: "" })) });
const url = (name) => `/api/picture/${name}`;

test("every picture of the batch is downloaded fresh into the cache, in batch order, and the sizes are remembered", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: 1 * MB, [url("b.png")]: 2 * MB });
  const result = await syncPictures({ leaves: [leaf("l1", url("a.png")), leaf("l2", url("b.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("a.png"), url("b.png")]);
  assert.deepEqual(fetchFn.calls.map((call) => call.cache), ["no-store", "no-store"]);
  assert.deepEqual(result, { saved: 2, skipped: [], failed: [] });
  assert.equal(pictureUsage(storage), 3 * MB);
});

test("a picture that is already cached is not downloaded again", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: MB });
  await syncPictures({ leaves: [leaf("l1", url("a.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  await syncPictures({ leaves: [leaf("l1", url("a.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.equal(fetchFn.calls.length, 1);
});

test("two leaves that share a picture download it once", async () => {
  const fetchFn = fakeFetch({ [url("a.png")]: MB });
  await syncPictures({ leaves: [leaf("l1", url("a.png")), leaf("l2", url("a.png"))], cache: fakeCache(), storage: fakeStorage(), fetchFn, capBytes: 100 * MB });
  assert.equal(fetchFn.calls.length, 1);
});

test("a picture of a leaf that left the batch is deleted", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: MB, [url("b.png")]: MB });
  await syncPictures({ leaves: [leaf("l1", url("a.png")), leaf("l2", url("b.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  await syncPictures({ leaves: [leaf("l2", url("b.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("b.png")]);
  assert.equal(pictureUsage(storage), MB);
});

test("past the cap the later pictures are skipped and named", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: 3 * MB, [url("b.png")]: 3 * MB, [url("c.png")]: 1 * MB });
  const result = await syncPictures({ leaves: [leaf("l1", url("a.png")), leaf("l2", url("b.png")), leaf("l3", url("c.png"))], cache, storage, fetchFn, capBytes: 4 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("a.png"), url("c.png")]);
  assert.deepEqual(result.skipped, [url("b.png")]);
  assert.equal(pictureUsage(storage), 4 * MB);
});

test("a lower cap drops cached pictures from the end of the batch", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: 3 * MB, [url("b.png")]: 3 * MB });
  const leaves = [leaf("l1", url("a.png")), leaf("l2", url("b.png"))];
  await syncPictures({ leaves, cache, storage, fetchFn, capBytes: 100 * MB });
  const result = await syncPictures({ leaves, cache, storage, fetchFn, capBytes: 4 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("a.png")]);
  assert.deepEqual(result.skipped, [url("b.png")]);
});

test("a picture that the server cannot serve is reported with its status and costs no space; the rest continue", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("ok.png")]: MB }, { [url("missing.png")]: 404, [url("cloud.png")]: 503 });
  const result = await syncPictures({ leaves: [leaf("l1", url("missing.png"), url("cloud.png"), url("ok.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("ok.png")]);
  assert.deepEqual(result.failed, [{ url: url("missing.png"), status: 404 }, { url: url("cloud.png"), status: 503 }]);
});

test("a lost connection stops the downloads and keeps what is cached", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: MB });
  const result = await syncPictures({ leaves: [leaf("l1", url("a.png"), url("b.png"), url("c.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.deepEqual([...cache.stored.keys()], [url("a.png")]);
  assert.equal(result.saved, 1);
  assert.equal(fetchFn.calls.length, 2);
});

test("a batch with no pictures empties the cache", async () => {
  const cache = fakeCache();
  const storage = fakeStorage();
  const fetchFn = fakeFetch({ [url("a.png")]: MB });
  await syncPictures({ leaves: [leaf("l1", url("a.png"))], cache, storage, fetchFn, capBytes: 100 * MB });
  await syncPictures({ leaves: [{ leafId: "l1" }], cache, storage, fetchFn, capBytes: 100 * MB });
  assert.equal(cache.stored.size, 0);
  assert.equal(pictureUsage(storage), 0);
});

test("usage is zero before the first sync, and a damaged record counts as zero", () => {
  const storage = fakeStorage();
  assert.equal(pictureUsage(storage), 0);
  storage.setItem("leafdeck.pictureSizes", "{broken");
  assert.equal(pictureUsage(storage), 0);
});
