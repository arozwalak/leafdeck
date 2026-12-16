/**
 * Turns the stored batch into the cards of a review session. Pure: no DOM, no network.
 *
 * @typedef {{ eventId: string, type: "grade" | "reset" | "unreset", treeId: string, leafId: string, grade?: string, asked?: boolean, reviewedAt: string }} SyncEvent
 * @typedef {{ text: string, source: "yours" | "app" }} Text
 * @typedef {{ treeId: string, leafId: string, body: string, breadcrumb: readonly string[], stage: string, reason: "new" | "due", question: object | null, priming: Text | null, explanation: Text | null }} BatchLeaf
 * @typedef {{ generatedAt: string, trees: readonly { treeId: string, name: string }[], leaves: readonly BatchLeaf[] }} Batch
 */

/**
 * The cards to study from a batch, in batch order.
 * A leaf already graded or reset on this device, and not yet synced, is left out,
 * unless its latest grade was Again: that leaf comes back.
 * @param {Batch} batch
 * @param {readonly SyncEvent[]} pending The events the server has not confirmed.
 */
export function offlineCards(batch, pending) {
  /** @type {Map<string, SyncEvent>} */
  const latest = new Map();
  for (const event of pending) {
    const known = latest.get(event.leafId);
    if (known === undefined || Date.parse(event.reviewedAt) >= Date.parse(known.reviewedAt)) latest.set(event.leafId, event);
  }
  return batch.leaves
    .filter((leaf) => {
      const event = latest.get(leaf.leafId);
      return event === undefined || (event.type === "grade" && event.grade === "again");
    })
    .map(({ question, ...leaf }) => ({ ...leaf, quiz: question }));
}
