/**
 * Shapes of a served question. Choice cards (true or false, multiple choice) have options.
 * Reveal cards ("why", "case", and custom reveal types) carry a model answer in `reveal`: the card shows a question, then that answer, like the plain card.
 *
 * @typedef {{ type: string, question: string, options: string[], answer: number, reveal?: string }} Quiz
 */

/** @param {Quiz | null} quiz */
export function isReveal(quiz) {
  return quiz !== null && quiz.reveal !== undefined;
}

/**
 * The lines under a revealed card.
 * @param {Quiz | null} quiz
 * @param {string} body The leaf text.
 */
export function answerLines(quiz, body) {
  return quiz !== null && quiz.reveal !== undefined ? [quiz.reveal, body] : [body];
}
