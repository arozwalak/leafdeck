/**
 * Which way the tree list shows: a grid of tiles or a list of rows. Pure: no DOM,
 * the storage object comes in through the arguments (localStorage on a phone).
 *
 * @typedef {"grid" | "list"} ViewMode
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} ViewStorage
 */

const KEY = "leafdeck.treeView";

/**
 * The saved view. The grid, as the list always was, when nothing valid is saved.
 * @param {ViewStorage} storage
 * @returns {ViewMode}
 */
export function readViewMode(storage) {
  return storage.getItem(KEY) === "list" ? "list" : "grid";
}

/**
 * Saves the view. A failed write (full disk) only means the choice is forgotten at the next start.
 * @param {ViewStorage} storage
 * @param {ViewMode} mode
 */
export function saveViewMode(storage, mode) {
  try {
    storage.setItem(KEY, mode);
  } catch {
    // The view on screen still switches.
  }
}

/**
 * The view that the toggle switches to.
 * @param {ViewMode} mode
 * @returns {ViewMode}
 */
export function otherMode(mode) {
  return mode === "grid" ? "list" : "grid";
}
