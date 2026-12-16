/**
 * The grades a device has given and the server has not heard yet.
 * Pure state: storage, fetch, ids and the clock come in through the constructor.
 *
 * @typedef {{ eventId: string, type: "grade" | "reset" | "unreset", treeId: string, leafId: string, grade?: string, asked?: boolean, reviewedAt: string }} SyncEvent
 * @typedef {{ load(): Promise<SyncEvent[]>, save(events: SyncEvent[]): Promise<void> }} OutboxStorage
 * @typedef {{ ok: true } | { ok: false, reason: "network" | "server" | "bad-answer" | "login" }} SyncResult
 * @typedef {{ storage: OutboxStorage, fetch: typeof fetch, newId: () => string, now: () => string }} OutboxOptions
 */

export class Outbox {
  #options;
  /** @type {SyncEvent[]} */
  #events;
  /** The round in progress, or null. @type {Promise<SyncResult> | null} */
  #running = null;
  /** True when a call came in during the round in progress. */
  #again = false;

  /**
   * @param {OutboxOptions} options
   * @param {SyncEvent[]} events
   */
  constructor(options, events) {
    this.#options = options;
    this.#events = events;
  }

  /**
   * Loads the stored events and returns the outbox.
   * @param {OutboxOptions} options
   */
  static async open(options) {
    return new Outbox(options, await options.storage.load());
  }

  /** The events the server has not confirmed, oldest first. A copy. */
  get pending() {
    return [...this.#events];
  }

  /** How many events the server has not confirmed. */
  get unsynced() {
    return this.#events.length;
  }

  /**
   * Stores one event with its own id and the time on the device.
   * @param {{ type: SyncEvent["type"], treeId: string, leafId: string, grade?: string, asked?: boolean }} input
   * @returns {Promise<SyncEvent>}
   */
  async add(input) {
    const event = { eventId: this.#options.newId(), ...input, reviewedAt: this.#options.now() };
    this.#events = [...this.#events, event];
    await this.#options.storage.save(this.#events);
    return event;
  }

  /**
   * Sends the stored events and forgets the ones the server accepted.
   * Never throws for a failed request: the events stay and the result names the reason.
   * One request runs at a time. A call during a request waits for it, and one more
   * request follows when events were added meanwhile.
   * @returns {Promise<SyncResult>}
   */
  sync() {
    if (this.#running !== null) {
      this.#again = true;
      return this.#running;
    }
    const round = this.#drain().finally(() => {
      this.#running = null;
    });
    this.#running = round;
    return round;
  }

  /** Sends rounds until a call that came in during a request has nothing left to send. */
  async #drain() {
    for (;;) {
      this.#again = false;
      const result = await this.#send();
      if (!result.ok || !this.#again || this.#events.length === 0) return result;
    }
  }

  /** One request with every stored event. @returns {Promise<SyncResult>} */
  async #send() {
    const sent = [...this.#events];
    if (sent.length === 0) return { ok: true };
    let response;
    try {
      response = await this.#options.fetch("/api/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The login page of the gateway is another site: a manual redirect shows it as a redirect, not as a network error.
        redirect: "manual",
        body: JSON.stringify({ events: sent }),
      });
    } catch {
      return { ok: false, reason: "network" };
    }
    if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) return { ok: false, reason: "login" };
    if (!response.ok) return { ok: false, reason: "server" };
    const accepted = await response.json().then(
      (body) => (Array.isArray(body?.accepted) ? body.accepted : null),
      () => null,
    );
    if (accepted === null) return { ok: false, reason: "bad-answer" };
    // Work from the current list: an event added during the request stays.
    this.#events = this.#events.filter((event) => !accepted.includes(event.eventId));
    await this.#options.storage.save(this.#events);
    return { ok: true };
  }
}
