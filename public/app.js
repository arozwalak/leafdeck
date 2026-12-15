/**
 * Tree list and the one-card review screen.
 * Card state lives in ReviewSession; this file only draws and talks to the API.
 *
 * @typedef {{ treeId: string, name: string }} TreeInfo
 */
import { el } from "./dom.js";
import { addExtra, extraToday } from "./extra-allowance.js";
import { showEditor } from "./editor.js";
import { answerExplanation, canFlag, cardStep, createPrimerLoad } from "./priming-view.js";
import { answerLines, isReveal } from "./quiz-shape.js";
import { ReviewSession } from "./review-session.js";

const titleEl = document.getElementById("title");
const treesNav = document.getElementById("trees");
const outline = document.getElementById("outline");

/** The leaf whose "Start over" waits for a second tap, or null. */
let confirmingReset = null;
/** The last start-over, kept so the user can undo it: { leafId, text } or null. */
let notice = null;
/** The option the user picked on the current choice card, or null. */
let picked = null;
/** Question loads by leaf id: { done, quiz, promise }. quiz null means the plain card. */
const quizzes = new Map();
/** Primer loads by leaf id: the "Before you answer" text and the explanation of the leaf. */
const primers = new Map();
/** The leaf whose priming flag form is open, or null. */
let primerFlagging = null;
/** Shown on the tree list, so a stale copy of the page on a phone is easy to spot. */
const BUILD = "11";
/** Fresh leaves that the daily limit holds back, from the last queue load. */
let waitingNew = 0;
/** The leaf whose flag form is open, or null. */
let flagging = null;
/** Rises on every screen change, so a late question does not redraw an old screen. */
let view = 0;
/** How long the card waits for a question before it shows plain. The server keeps writing. */
const QUIZ_WAIT_MS = 8000;

/** Renders the tree list into the nav. */
async function showTreeList() {
  if (!(treesNav instanceof HTMLElement) || !(outline instanceof HTMLElement)) return;
  view += 1;
  document.body.classList.remove("reviewing");
  if (titleEl) titleEl.textContent = "Leafdeck";
  outline.replaceChildren(el("p", "empty", `Pick a tree. · build ${BUILD}`));
  const res = await fetch("/api/trees");
  /** @type {TreeInfo[]} */
  const trees = await res.json();
  const warning = await backupWarning();
  treesNav.replaceChildren(
    ...(warning === null ? [] : [warning]),
    ...trees.map((tree) => {
      const button = el("button", "", tree.name);
      button.type = "button";
      button.onclick = () => void showReview(tree.treeId, tree.name);
      const edit = el("button", "", "Edit");
      edit.type = "button";
      edit.setAttribute("aria-label", `Edit ${tree.name}`);
      edit.onclick = () => void openEditor(tree);
      const pair = el("div", "treepair");
      pair.append(button, edit);
      return pair;
    }),
  );
}

/** Opens the editor for one tree; Back returns to the tree list. */
async function openEditor(tree) {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  view += 1;
  document.body.classList.add("reviewing");
  treesNav.replaceChildren();
  await showEditor(outline, tree.treeId, tree.name, () => void showTreeList()).catch(showFailure);
}

/** Builds the backup warning row, or null when the backup is healthy or unreadable. */
async function backupWarning() {
  const res = await fetch("/api/backup").catch(() => null);
  if (res === null || !res.ok) return null;
  /** @type {{ok: boolean, ageHours: number | null}} */
  const health = await res.json();
  if (health.ok) return null;
  const age = health.ageHours === null ? "No backup on record." : `Last backup ${health.ageHours} hours ago.`;
  return el("p", "warn", `Backup is stale. ${age}`);
}

/** Shows a failure on screen: a phone has no console, and a blank page hides the cause. */
function showFailure(error) {
  if (!(outline instanceof HTMLElement)) return;
  const back = el("button", "back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "Back to trees");
  back.onclick = () => void showTreeList();
  const message = error instanceof Error ? error.message : String(error);
  outline.replaceChildren(back, el("p", "warn", `Could not open this: ${message}`));
}

/** Loads the queue and runs a one-card review pass. */
async function showReview(treeId, treeName) {
  await openReview(treeId, treeName).catch(showFailure);
}

async function openReview(treeId, treeName) {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  const extra = extraToday(localStorage, new Date());
  const res = await fetch(`/api/plan/${encodeURIComponent(treeId)}?extra=${extra}`);
  if (!res.ok) {
    outline.replaceChildren(el("p", "empty", "Queue failed to load."));
    return;
  }
  document.body.classList.add("reviewing");
  treesNav.replaceChildren();
  view += 1;
  quizzes.clear();
  primers.clear();
  picked = null;
  flagging = null;
  primerFlagging = null;
  const queue = await res.json();
  waitingNew = queue.waitingNew;
  const session = new ReviewSession(queue.leaves);
  draw(session, treeId, treeName);
}

/** Draws the current card: running head, question, answer, four buttons. */
function draw(session, treeId, treeName) {
  if (!(outline instanceof HTMLElement)) return;
  const card = session.current();
  const page = el("section", "page");

  // One slim row: the way back, the tree name, then the count and stage.
  const head = el("header", "head");
  const back = el("button", "back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "Back to trees");
  back.onclick = () => void showTreeList();
  const status = el("span", "count", card === null ? "Nothing due." : `${session.remaining} left · ${card.stage}`);
  head.append(back, el("span", "tree", treeName), status);

  const noticeLine = notice === null ? null : noticeRow(session, treeId, treeName);

  if (card === null) {
    page.append(head);
    if (noticeLine !== null) page.append(noticeLine);
    if (waitingNew > 0) page.append(learnMore(treeId, treeName));
    outline.replaceChildren(page);
    return;
  }

  // The primer and the question load side by side; the primer screen comes first.
  const primer = loadPrimer(treeId, card);
  const load = loadQuiz(treeId, card);
  const next = session.upcoming();
  if (next !== null) {
    loadPrimer(treeId, next);
    loadQuiz(treeId, next);
  }
  const step = cardStep(primer);
  if (step === "wait") {
    page.append(head, el("p", "empty", "Getting ready…"));
    outline.replaceChildren(page);
    const shown = view;
    void primer.promise.then(() => {
      if (shown === view && session.current() === card) draw(session, treeId, treeName);
    });
    return;
  }
  if (step === "primer") {
    page.append(head);
    if (noticeLine !== null) page.append(noticeLine);
    page.append(primerBody(session, treeId, treeName, card, primer), primerGo(session, treeId, treeName, card, primer));
    outline.replaceChildren(page);
    return;
  }
  if (!load.done) {
    page.append(head, el("p", "empty", "Writing a question…"));
    outline.replaceChildren(page);
    const shown = view;
    void load.promise.then(() => {
      if (shown === view && session.current() === card) draw(session, treeId, treeName);
    });
    return;
  }
  const quiz = load.quiz;

  const question = session.question();
  const body = el("div", "body");
  if (quiz === null) {
    body.append(el("h2", "prompt", question?.prompt || "Say it from memory."));
  } else {
    body.append(el("p", "trail", card.breadcrumb.join(" › ")), el("h2", "prompt", quiz.question));
    if (!isReveal(quiz)) body.append(optionList(session, treeId, treeName, quiz));
    body.append(flagControl(session, treeId, treeName, card));
  }
  if (session.revealed) {
    for (const line of answerLines(quiz, card.body)) body.append(el("p", "answer", line));
    const explanation = answerExplanation(primer);
    if (explanation !== null) body.append(el("p", "explain", explanation.text));
    body.append(startOverButton(session, treeId, treeName, card.leafId));
  }

  const grades = el("div", "grades");
  // A choice card takes its first press on an option, so the grades wait for it.
  const waiting = quiz !== null && !isReveal(quiz) && !session.revealed;
  for (const grade of waiting ? [] : /** @type {const} */ (["again", "hard", "good", "easy"])) {
    // Before the answer shows, the middle two buttons read "Show"; any button reveals.
    const label = session.revealed || grade === "again" || grade === "easy" ? grade : "show";
    const button = el("button", "", label);
    button.type = "button";
    button.onclick = () => void press(session, treeId, treeName, grade);
    grades.append(button);
  }
  page.append(head);
  if (noticeLine !== null) page.append(noticeLine);
  page.append(body, grades);
  outline.replaceChildren(page);
}

/** Starts the primer request for a card once, and returns the same load afterwards. */
function loadPrimer(treeId, card) {
  const known = primers.get(card.leafId);
  if (known !== undefined) return known;
  const load = createPrimerLoad((url, init) => fetch(url, init), treeId, card.leafId, QUIZ_WAIT_MS);
  primers.set(card.leafId, load);
  return load;
}

/** The "Before you answer" text, with a Flag link when the app wrote it. */
function primerBody(session, treeId, treeName, card, primer) {
  const priming = primer.primer.priming;
  const body = el("div", "body primer");
  body.append(el("p", "trail", card.breadcrumb.join(" › ")), el("h2", "prompt", "Before you answer"), el("p", "primertext", priming.text));
  if (canFlag(priming)) body.append(primerFlagControl(session, treeId, treeName, card, primer));
  return body;
}

/** Records that the primer screen showed, so it does not come back for a week. A lost record only shows it again sooner. */
function recordPrimed(treeId, leafId) {
  void fetch("/api/primed", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ treeId, leafId }),
  }).catch(() => {});
}

/** The one button of the primer screen: on to the question. */
function primerGo(session, treeId, treeName, card, primer) {
  const grades = el("div", "grades");
  const go = el("button", "", "Continue");
  go.type = "button";
  go.onclick = () => {
    primer.acknowledged = true;
    primerFlagging = null;
    recordPrimed(treeId, card.leafId);
    draw(session, treeId, treeName);
  };
  grades.append(go);
  return grades;
}

/** "Flag this text": a one-line reason form. A flag deletes the app's text from the note and moves on to the question. */
function primerFlagControl(session, treeId, treeName, card, primer) {
  if (primerFlagging !== card.leafId) {
    const open = el("button", "startover", "Flag this text");
    open.type = "button";
    open.onclick = () => {
      primerFlagging = card.leafId;
      draw(session, treeId, treeName);
    };
    return open;
  }
  const form = el("form", "flagform");
  const input = el("input");
  input.type = "text";
  input.maxLength = 200;
  input.placeholder = "Why? (optional)";
  input.setAttribute("aria-label", "Reason for the flag");
  const send = el("button", "", "Flag");
  send.type = "submit";
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => {
    primerFlagging = null;
    draw(session, treeId, treeName);
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    send.disabled = true;
    const res = await fetch("/api/flag-priming", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ treeId, leafId: card.leafId, reason: input.value }),
    }).catch(() => null);
    const reply = res !== null && res.ok ? await res.json().catch(() => null) : null;
    primerFlagging = null;
    if (reply?.flagged === true) {
      // The text is gone from the note: go on to the question without it.
      primer.primer = { priming: null, explanation: null };
      primer.acknowledged = true;
      recordPrimed(treeId, card.leafId);
      notice = { leafId: card.leafId, text: "Text flagged." };
    } else {
      notice = { leafId: card.leafId, text: reply === null ? "Flag failed." : "Could not flag: the text changed." };
    }
    draw(session, treeId, treeName);
  };
  form.append(input, send, cancel);
  queueMicrotask(() => input.focus());
  return form;
}

/** Offers five more new leaves today when the daily limit holds some back. */
function learnMore(treeId, treeName) {
  const box = el("div", "learnmore");
  box.append(el("p", "empty", `${waitingNew} new ${waitingNew === 1 ? "leaf waits" : "leaves wait"} behind the daily limit.`));
  const more = el("button", "", "Learn 5 more today");
  more.type = "button";
  more.onclick = () => {
    addExtra(localStorage, new Date(), 5);
    void showReview(treeId, treeName);
  };
  box.append(more);
  return box;
}

/** Starts the question load for a card once, and returns the same load afterwards. */
function loadQuiz(treeId, card) {
  const known = quizzes.get(card.leafId);
  if (known !== undefined) return known;
  const load = { done: false, quiz: null, promise: Promise.resolve() };
  const query = new URLSearchParams({ treeId, leafId: card.leafId, stage: card.stage });
  load.promise = fetch(`/api/quiz?${query}`, { signal: AbortSignal.timeout(QUIZ_WAIT_MS) })
    .then((res) => (res.ok ? res.json() : { question: null }))
    .then((reply) => {
      load.quiz = reply.question;
    })
    // Offline or too slow: the plain card still works.
    .catch(() => {})
    .finally(() => {
      load.done = true;
    });
  quizzes.set(card.leafId, load);
  return load;
}

/** The numbered options. A press picks one; then the right one and a wrong pick are marked. */
function optionList(session, treeId, treeName, quiz) {
  const list = el("div", "options");
  quiz.options.forEach((text, index) => {
    const mark = !session.revealed ? "" : index === quiz.answer ? "right" : index === picked ? "wrong" : "";
    const sign = mark === "right" ? "✓" : mark === "wrong" ? "✗" : String(index + 1);
    const button = el("button", `option ${mark}`.trim());
    button.type = "button";
    button.disabled = session.revealed;
    button.append(el("span", "sign", sign), el("span", "", text));
    button.onclick = () => {
      picked = index;
      session.reveal();
      draw(session, treeId, treeName);
    };
    list.append(button);
  });
  return list;
}

/** "Flag question": opens a one-line reason form. A flag drops the question and the review does not count. */
function flagControl(session, treeId, treeName, card) {
  if (flagging !== card.leafId) {
    const open = el("button", "startover", "Flag question");
    open.type = "button";
    open.onclick = () => {
      flagging = card.leafId;
      draw(session, treeId, treeName);
    };
    return open;
  }
  const form = el("form", "flagform");
  const input = el("input");
  input.type = "text";
  input.maxLength = 200;
  input.placeholder = "Why? (optional)";
  input.setAttribute("aria-label", "Reason for the flag");
  const send = el("button", "", "Flag");
  send.type = "submit";
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => {
    flagging = null;
    draw(session, treeId, treeName);
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    send.disabled = true;
    const res = await fetch("/api/flag", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ treeId, leafId: card.leafId, reason: input.value }),
    }).catch(() => null);
    flagging = null;
    if (res !== null && res.ok) {
      // The next draw asks for a new question; the old answer must not show.
      quizzes.delete(card.leafId);
      picked = null;
      session.hide();
      notice = { leafId: card.leafId, text: "Question flagged." };
    } else {
      notice = { leafId: card.leafId, text: "Flag failed." };
    }
    draw(session, treeId, treeName);
  };
  form.append(input, send, cancel);
  queueMicrotask(() => input.focus());
  return form;
}

/** The "Start over" control: the first tap asks, the second tap resets the leaf. */
function startOverButton(session, treeId, treeName, leafId) {
  const asking = confirmingReset === leafId;
  const button = el("button", "startover", asking ? "Tap again to start over" : "Start over");
  button.type = "button";
  button.onclick = async () => {
    if (!asking) {
      confirmingReset = leafId;
      draw(session, treeId, treeName);
      return;
    }
    confirmingReset = null;
    if (await postLeaf("/api/reset", treeId, leafId)) {
      session.drop();
      quizzes.delete(leafId);
      primers.delete(leafId);
      picked = null;
      notice = { leafId, text: "Started over." };
    }
    draw(session, treeId, treeName);
  };
  return button;
}

/** The line that confirms a start-over and offers the undo. */
function noticeRow(session, treeId, treeName) {
  const row = el("p", "notice", notice?.text ?? "");
  if (notice?.text === "Started over.") {
    const undo = el("button", "undo", "Undo");
    undo.type = "button";
    undo.onclick = async () => {
      const leafId = notice?.leafId ?? "";
      const ok = await postLeaf("/api/unreset", treeId, leafId);
      notice = { leafId, text: ok ? "Undone." : "Undo failed." };
      draw(session, treeId, treeName);
    };
    row.append(" ", undo);
  }
  return row;
}

/** Posts a leaf reference; true when the server accepted it. */
async function postLeaf(path, treeId, leafId) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ treeId, leafId }),
  });
  return res.ok;
}

/** First press reveals; a press after the reveal saves the grade and moves on. */
async function press(session, treeId, treeName, grade) {
  const card = session.current();
  if (card === null) return;
  confirmingReset = null;
  if (!session.revealed) {
    session.reveal();
    draw(session, treeId, treeName);
    return;
  }
  const res = await fetch("/api/grade", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ treeId, leafId: card.leafId, grade, asked: quizzes.get(card.leafId)?.quiz != null }),
  });
  // A failed save keeps the card on screen so the grade is not lost.
  if (res.ok) {
    session.grade(grade);
    notice = null;
    picked = null;
    flagging = null;
    // A card that returns asks again, so it can get a different question.
    quizzes.delete(card.leafId);
    primers.delete(card.leafId);
  }
  draw(session, treeId, treeName);
}

void showTreeList();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
