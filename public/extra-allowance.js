/**
 * "Learn more today": extra new leaves the user asked for, kept per day on this device.
 * The day is the UTC date, the same day the server counts fresh leaves by.
 *
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void, keys?(): string[] }} Store
 */

const PREFIX = "leafdeck-extra-";

/** @param {Date} now */
function keyOf(now) {
  return `${PREFIX}${now.toISOString().slice(0, 10)}`;
}

/** Lists the keys of a store: a real Storage has length and key(), the test fake has keys(). */
function keysOf(store) {
  if (typeof store.keys === "function") return store.keys();
  return Array.from({ length: store.length }, (_, i) => store.key(i));
}

/**
 * Extra leaves allowed today. Clears the counts of earlier days.
 * @param {Store} store
 * @param {Date} now
 */
export function extraToday(store, now) {
  const today = keyOf(now);
  for (const key of keysOf(store)) {
    if (key !== null && key.startsWith(PREFIX) && key !== today) store.removeItem(key);
  }
  const count = Number(store.getItem(today));
  return Number.isInteger(count) && count > 0 ? count : 0;
}

/**
 * Adds to today's extra and returns the new total.
 * @param {Store} store
 * @param {Date} now
 * @param {number} amount
 */
export function addExtra(store, now, amount) {
  const total = extraToday(store, now) + amount;
  store.setItem(keyOf(now), String(total));
  return total;
}
