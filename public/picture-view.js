/**
 * What the card needs to know about pictures. Pure state: no DOM, no network.
 *
 * @typedef {{ name: string, url: string, alt: string }} Picture
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} KeyValueStorage
 */

/**
 * The pictures of a leaf from a server reply. A missing or damaged list gives none, a damaged item is left out,
 * and a url must be a path on this app.
 * @param {unknown} value
 * @returns {Picture[]}
 */
export function readPictures(value) {
  if (!Array.isArray(value)) return [];
  /** @type {Picture[]} */
  const out = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { name, url, alt } = /** @type {Record<string, unknown>} */ (item);
    if (typeof name !== "string" || typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) continue;
    out.push({ name, url, alt: typeof alt === "string" ? alt : "" });
  }
  return out;
}

/**
 * The grey line that stands for a picture that cannot show. `kind` is the kind in the server's reply,
 * or "offline" when the phone has no copy and no connection.
 * @param {string} name
 * @param {string} kind
 */
export function problemText(name, kind) {
  switch (kind) {
    case "not-found":
      return `picture not found: ${name}`;
    case "not-ready":
      return `picture not ready yet: ${name} (iCloud has not downloaded it)`;
    case "too-large":
      return `picture too large: ${name}`;
    case "bad-file":
      return `picture cannot be read: ${name}`;
    case "offline":
      return `picture not saved offline: ${name}`;
    default:
      return `picture not available: ${name}`;
  }
}

/**
 * A size in megabytes: whole numbers from ten up, one decimal below, "<0.1 MB" for a tiny size.
 * @param {number} bytes
 */
export function megabytesText(bytes) {
  const mb = bytes / (1024 * 1024);
  if (mb === 0) return "0 MB";
  if (mb < 0.05) return "<0.1 MB";
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

export const CAP_CHOICES_MB = [50, 100, 250, 500];
export const DEFAULT_CAP_MB = 100;
const CAP_KEY = "leafdeck.pictureCapMb";

/**
 * The cap for the pictures kept for offline study, in megabytes. This device's own setting.
 * @param {KeyValueStorage} storage
 */
export function readCapMb(storage) {
  const value = Number(storage.getItem(CAP_KEY));
  return CAP_CHOICES_MB.includes(value) ? value : DEFAULT_CAP_MB;
}

/**
 * Saves the cap. A number that is not one of the choices is ignored.
 * @param {KeyValueStorage} storage
 * @param {number} mb
 */
export function saveCapMb(storage, mb) {
  if (CAP_CHOICES_MB.includes(mb)) storage.setItem(CAP_KEY, String(mb));
}
