/**
 * One review pass over a list of due leaves, one card at a time.
 * Pure state: no DOM, no network.
 *
 * @typedef {{ leafId: string, body: string, breadcrumb: readonly string[], stage: string, reason: string }} DueLeaf
 */

/** Again returns a card after this many other cards. */
const AGAIN_GAP = 5;

export class ReviewSession {
  /** @type {DueLeaf[]} */
  #cards;
  #revealed = false;
  /** Leaves that already got a grade in this pass. */
  #graded = new Set();

  /** @param {readonly DueLeaf[]} due */
  constructor(due) {
    this.#cards = [...due];
  }

  /** True once the answer of the current card shows. */
  get revealed() {
    return this.#revealed;
  }

  /** Cards left, the current one included. */
  get remaining() {
    return this.#cards.length;
  }

  /** The card on screen, or null when the pass is over. */
  current() {
    return this.#cards[0] ?? null;
  }

  /** The card after this one, or null. Used to load its question early. */
  upcoming() {
    return this.#cards[1] ?? null;
  }

  /** The question side: the nearest parent is the prompt, the rest is the running head. */
  question() {
    const card = this.current();
    if (card === null) return null;
    const trail = card.breadcrumb.slice(0, -1);
    const prompt = card.breadcrumb[card.breadcrumb.length - 1] ?? "";
    return { trail, prompt };
  }

  /** Shows the answer of the current card. */
  reveal() {
    if (this.current() !== null) this.#revealed = true;
  }

  /** Turns the card back to its question side, e.g. after a flag. */
  hide() {
    this.#revealed = false;
  }

  /** Removes the current card without a grade (start over). Returns it, or null. */
  drop() {
    const card = this.#cards.shift() ?? null;
    this.#revealed = false;
    return card;
  }

  /**
   * Records a grade for the revealed card and moves on.
   * @param {"again" | "hard" | "good" | "easy"} grade
   */
  grade(grade) {
    const card = this.current();
    if (card === null) throw new Error("no card to grade");
    if (!this.#revealed) throw new Error("reveal the answer before grading");
    this.#cards.shift();
    this.#revealed = false;
    // Again always repeats; Hard repeats only a new leaf's first grade.
    const firstGrade = !this.#graded.has(card.leafId);
    this.#graded.add(card.leafId);
    if (grade === "again" || (grade === "hard" && card.reason === "new" && firstGrade)) {
      this.#cards.splice(Math.min(AGAIN_GAP, this.#cards.length), 0, card);
    }
    return { leafId: card.leafId, grade };
  }
}
