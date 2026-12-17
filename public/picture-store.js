/**
 * Keeps the pictures of the offline batch in Cache Storage, up to a cap. No DOM: the cache, the storage
 * and the fetch come in through the arguments.
 *
 * @typedef {{ url: string }} CachedRequest
 * @typedef {{ match(url: string): Promise<{ blob(): Promise<{ size: number }> } | undefined>, put(url: string, response: any): Promise<void>, delete(url: string): Promise<boolean>, keys(): Promise<CachedRequest[]> }} PictureCache
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} KeyValueStorage
 */

const SIZES_KEY = "leafdeck.pictureSizes";
/** The name of the cache. The shell cache of the service worker is another one. */
export const PICTURE_CACHE = "leafdeck-pictures";

/** @param {KeyValueStorage} storage @returns {Record<string, number>} */
function readSizes(storage) {
  try {
    const value = JSON.parse(storage.getItem(SIZES_KEY) ?? "{}");
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Bytes of pictures kept on this device, as the last sync recorded them.
 * @param {KeyValueStorage} storage
 */
export function pictureUsage(storage) {
  return Object.values(readSizes(storage)).reduce((sum, size) => sum + (typeof size === "number" ? size : 0), 0);
}

/** The path and query of a cached request, so it compares with a relative url. @param {string} url */
function keyOf(url) {
  const parsed = new URL(url, "http://x");
  return parsed.pathname + parsed.search;
}

/**
 * Makes the cache hold the pictures of the batch, in batch order, up to the cap.
 * A picture of a leaf that left the batch is deleted. A cached picture is kept, not downloaded again.
 * A download that fails with a status is reported and skipped; a lost connection stops the run.
 *
 * @param {{ leaves: ReadonlyArray<{ pictures?: ReadonlyArray<{ url: string }> }>, cache: PictureCache, storage: KeyValueStorage, fetchFn: typeof fetch, capBytes: number }} input
 * @returns {Promise<{ saved: number, skipped: string[], failed: Array<{ url: string, status: number }> }>}
 */
export async function syncPictures({ leaves, cache, storage, fetchFn, capBytes }) {
  const wanted = [...new Set(leaves.flatMap((leaf) => (leaf.pictures ?? []).map((picture) => picture.url)))];
  const known = readSizes(storage);
  const wantedKeys = new Set(wanted.map(keyOf));
  for (const request of await cache.keys()) {
    if (!wantedKeys.has(keyOf(request.url))) await cache.delete(request.url);
  }
  /** @type {Record<string, number>} */
  const kept = {};
  let used = 0;
  let saved = 0;
  /** @type {string[]} */
  const skipped = [];
  /** @type {Array<{ url: string, status: number }>} */
  const failed = [];
  for (const url of wanted) {
    const hit = await cache.match(url);
    if (hit !== undefined) {
      const size = known[url] ?? (await hit.blob()).size;
      if (used + size <= capBytes) {
        kept[url] = size;
        used += size;
      } else {
        await cache.delete(url);
        skipped.push(url);
      }
      continue;
    }
    let response;
    try {
      // The copy comes fresh from the server: the service worker lets a no-store request through.
      response = await fetchFn(url, { cache: "no-store" });
    } catch {
      break;
    }
    if (!response.ok) {
      failed.push({ url, status: response.status });
      continue;
    }
    const size = (await response.clone().blob()).size;
    if (used + size > capBytes) {
      skipped.push(url);
      continue;
    }
    await cache.put(url, response);
    kept[url] = size;
    used += size;
    saved += 1;
  }
  storage.setItem(SIZES_KEY, JSON.stringify(kept));
  return { saved, skipped, failed };
}
