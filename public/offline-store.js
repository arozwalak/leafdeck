/**
 * Keeps the outbox and the batch in the browser's own storage. No DOM and no network:
 * the storage object comes in through the arguments (localStorage on a phone).
 *
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void }} KeyValueStorage
 */

const OUTBOX_KEY = "leafdeck.outbox";
const BATCH_KEY = "leafdeck.batch";

/**
 * The storage port of the outbox. A damaged value is set aside under another key, never erased.
 * A failed write (full disk) rejects, so the caller can tell the reader that the grade is not saved.
 * @param {KeyValueStorage} storage
 */
export function localOutboxStorage(storage) {
  return {
    async load() {
      const raw = storage.getItem(OUTBOX_KEY);
      if (raw === null) return [];
      try {
        const events = JSON.parse(raw);
        if (Array.isArray(events)) return events;
      } catch {
        // Falls through to set the value aside.
      }
      storage.setItem(`${OUTBOX_KEY}.damaged`, raw);
      return [];
    },
    /** @param {unknown[]} events */
    async save(events) {
      storage.setItem(OUTBOX_KEY, JSON.stringify(events));
    },
  };
}

/**
 * The stored batch. A batch that does not fit is refused and the old one stays.
 * @param {KeyValueStorage} storage
 */
export function batchStore(storage) {
  return {
    /** @returns {any | null} */
    load() {
      const raw = storage.getItem(BATCH_KEY);
      if (raw === null) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    /** @param {object} batch @returns {boolean} True when the batch was stored. */
    save(batch) {
      try {
        storage.setItem(BATCH_KEY, JSON.stringify(batch));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * How old a batch is, in milliseconds. Infinity when there is none.
 * @param {{ generatedAt: string } | null} batch
 * @param {number} nowMs
 */
export function batchAgeMs(batch, nowMs) {
  return batch === null ? Infinity : nowMs - Date.parse(batch.generatedAt);
}

const SETTLED_KEY = "leafdeck.settled";

/**
 * Grades the server has taken since the stored batch was asked for. The batch does not know them yet,
 * so their leaves stay out of the offline session until a newer batch replaces them.
 * @param {KeyValueStorage} storage
 */
export function settledStore(storage) {
  /** @returns {{ at: number, event: object }[]} */
  const read = () => {
    const raw = storage.getItem(SETTLED_KEY);
    if (raw === null) return [];
    try {
      const rows = JSON.parse(raw);
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  };
  /** @param {{ at: number, event: object }[]} rows */
  const write = (rows) => {
    try {
      storage.setItem(SETTLED_KEY, JSON.stringify(rows));
    } catch {
      // A full disk only makes a studied leaf come back once; the server drops its repeat.
    }
  };
  return {
    /** @returns {any[]} */
    all: () => read().map((row) => row.event),
    /** @param {object[]} events @param {number} atMs When the server took them. */
    add(events, atMs) {
      write([...read(), ...events.map((event) => ({ at: atMs, event }))]);
    },
    /** @param {number} ms Forgets events taken before this time. */
    dropBefore(ms) {
      write(read().filter((row) => row.at >= ms));
    },
  };
}
