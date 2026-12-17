/**
 * Decides whether the installed app is older than the server, and heals a stale install.
 * No DOM here: the browser parts come in through arguments.
 *
 * @typedef {"current" | "update" | "unknown"} UpdateVerdict
 */

/**
 * Compares the running build with the build on the server.
 * No server build means no verdict: the app never claims an update it cannot see.
 * @param {string} runningBuild
 * @param {string | null} serverBuild
 * @returns {UpdateVerdict}
 */
export function decideUpdate(runningBuild, serverBuild) {
  if (serverBuild === null) return "unknown";
  return serverBuild === runningBuild ? "current" : "update";
}

/**
 * Reads the build from the text of sw.js. The cache name has the form leafdeck-N.
 * A login page or an empty answer has no cache name, so it gives null.
 * @param {string} swText
 * @returns {string | null}
 */
export function readServerBuild(swText) {
  const match = /const CACHE = "leafdeck-(\d+)"/.exec(swText);
  return match === null ? null : (match[1] ?? null);
}

/**
 * Drops the service worker and the cached shell, then reloads so the page loads fresh from the network.
 * A failed step does not stop the reload. The waiting grades stay: this has no port to them.
 * @param {{ unregisterWorkers(): Promise<void>, clearCaches(): Promise<void>, reload(): void }} ports
 * @returns {Promise<void>}
 */
export async function healApp(ports) {
  for (const step of [ports.unregisterWorkers, ports.clearCaches]) {
    try {
      await step();
    } catch {
      // Go on: a half clean is still better than none.
    }
  }
  ports.reload();
}
