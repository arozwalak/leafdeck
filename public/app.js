/**
 * Tree list and the one-card review screen.
 * Card state lives in ReviewSession; this file only draws and talks to the API.
 *
 * @typedef {{ treeId: string, name: string }} TreeInfo
 */
import { el, icon } from "./dom.js";
import { addExtra, extraToday } from "./extra-allowance.js";
import { showEditor } from "./editor.js";
import { answerExplanation, canFlag, cardStep, createPrimerLoad } from "./priming-view.js";
import { answerLines, isReveal } from "./quiz-shape.js";
import { offlineCards } from "./offline-session.js";
import { batchAgeMs, batchStore, localOutboxStorage, settledStore } from "./offline-store.js";
import { decideUpdate, healApp, readServerBuild } from "./app-update.js";
import { notesAvailable, showExtract } from "./extract-screen.js";
import { showQuestionTypes } from "./question-types-screen.js";
import { showSettings } from "./settings-screen.js";
import { capRow, pictureList } from "./picture-dom.js";
import { PICTURE_CACHE, pictureUsage, syncPictures } from "./picture-store.js";
import { readCapMb, readPictures } from "./picture-view.js";
import { Outbox } from "./outbox.js";
import { otherMode, readViewMode, saveViewMode } from "./tree-view.js";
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
const BUILD = "20";
/** Fresh leaves that the daily limit holds back, from the last queue load. */
let waitingNew = 0;
/** The leaf whose flag form is open, or null. */
let flagging = null;
/** Rises on every screen change, so a late question does not redraw an old screen. */
let view = 0;
/** How long the card waits for a question before it shows plain. The server keeps writing. */
const QUIZ_WAIT_MS = 8000;

/** The batch for offline study is asked for again when it is older than this. */
const BATCH_MAX_AGE_MS = 60 * 60 * 1000;
/** The server may write many questions for a batch, so it gets a long wait. */
const BATCH_WAIT_MS = 180000;

const batches = batchStore(localStorage);
const settled = settledStore(localStorage);
/** Grades given on this device that the server has not confirmed. */
const outboxReady = Outbox.open({
  storage: localOutboxStorage(localStorage),
  fetch: (url, init) => fetch(url, init),
  newId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
/** The result of the last sync, or null before the first. */
let lastSync = null;
/** The line on the tree list that shows the sync state, or null when that screen is not open. */
let syncSlot = null;
// One node for the update line. It lives across redraws of the tree list.
const updateSlot = el("p", "notice");
updateSlot.hidden = true;
/** The sync and the batch request in progress, so a second trigger joins them. */
let syncRun = null;
let batchRun = null;

/** Sends the stored grades, notes which ones the server took, then refreshes an old batch. */
function syncNow() {
  if (syncRun !== null) return syncRun;
  syncRun = (async () => {
    const outbox = await outboxReady;
    const before = outbox.pending;
    lastSync = await outbox.sync();
    const left = new Set(outbox.pending.map((event) => event.eventId));
    const taken = before.filter((event) => !left.has(event.eventId));
    // The stored batch does not know these grades yet: keep their leaves out of offline study.
    if (taken.length > 0) settled.add(taken, Date.now());
    if (lastSync.ok) {
      await refreshBatch();
      await refreshPictures();
    }
    paintSync();
  })().finally(() => {
    syncRun = null;
  });
  return syncRun;
}

/** Asks the server for a new batch when the stored one is old. Keeps the old batch on any failure. */
function refreshBatch() {
  if (batchRun !== null) return batchRun;
  if (batchAgeMs(batches.load(), Date.now()) < BATCH_MAX_AGE_MS) return Promise.resolve();
  batchRun = (async () => {
    const askedAt = Date.now();
    const res = await fetch("/api/batch", { signal: AbortSignal.timeout(BATCH_WAIT_MS) }).catch(() => null);
    if (res === null || !res.ok) return;
    const batch = await res.json().catch(() => null);
    if (batch === null || !Array.isArray(batch.leaves) || !Array.isArray(batch.trees)) return;
    if (batches.save(batch)) settled.dropBefore(askedAt);
  })().finally(() => {
    batchRun = null;
  });
  return batchRun;
}

/** The pictures sync in progress, and what the last one skipped for the cap. */
let pictureRun = null;
let skippedPictures = 0;

/** Makes the device keep the pictures of the stored batch, up to the cap. Any failure keeps what is saved. */
function refreshPictures() {
  if (pictureRun !== null) return pictureRun;
  const batch = batches.load();
  if (batch === null || !Array.isArray(batch.leaves) || !("caches" in window)) return Promise.resolve();
  pictureRun = (async () => {
    const cache = await caches.open(PICTURE_CACHE);
    const result = await syncPictures({ leaves: batch.leaves, cache, storage: localStorage, fetchFn: (url, init) => fetch(url, init), capBytes: readCapMb(localStorage) * 1024 * 1024 });
    skippedPictures = result.skipped.length;
  })()
    .catch(() => undefined)
    .finally(() => {
      pictureRun = null;
    });
  return pictureRun;
}

/** How many grades wait for the server. Zero before the outbox has opened. */
let unsyncedCount = 0;

/** Redraws the sync line, when the tree list is open. */
async function paintSync() {
  const outbox = await outboxReady;
  unsyncedCount = outbox.unsynced;
  if (syncSlot === null || !syncSlot.isConnected) return;
  const login = lastSync !== null && !lastSync.ok && lastSync.reason === "login";
  const text = unsyncedCount === 0 ? "" : `${unsyncedCount} ${unsyncedCount === 1 ? "grade waits" : "grades wait"} to sync.${login ? " Sign in again to send them." : ""}`;
  syncSlot.replaceChildren();
  if (text === "") return;
  const retry = el("button", "undo", "Sync now");
  retry.type = "button";
  retry.onclick = () => void syncNow();
  syncSlot.append(text, " ", retry);
}

/** The trees from the server, or from the stored batch when the server cannot be reached. */
async function loadTrees() {
  const res = await fetch("/api/trees").catch(() => null);
  if (res !== null && res.ok) return { trees: /** @type {TreeInfo[]} */ (await res.json()), offline: false };
  const batch = batches.load();
  if (batch === null) throw new Error("No connection, and no batch stored for offline study yet.");
  return { trees: /** @type {TreeInfo[]} */ (batch.trees), offline: true };
}

/** Renders the tree list into the nav. */
async function showTreeList() {
  if (!(treesNav instanceof HTMLElement) || !(outline instanceof HTMLElement)) return;
  view += 1;
  document.body.classList.remove("reviewing");
  if (titleEl) titleEl.textContent = "Leafdeck";
  outline.replaceChildren(el("p", "empty", `Pick a tree. · build ${BUILD}`));
  const { trees, offline } = await loadTrees();
  const warning = offline ? el("p", "warn", "Offline. Studying from the batch stored on this device.") : await backupWarning();
  syncSlot = el("p", "notice");
  paintTrees(trees, offline, warning, readViewMode(localStorage));
  void paintSync();
  if (!offline) void offerExtract(view);
  paintSettingsButton();
}

/** Whether the server offers notes: asked once per page load. Null until it answered. */
let notesOffered = null;

/** Adds the "Add from a note" button under the trees, when the server has notes and the tree list is still open. */
async function offerExtract(shownView) {
  if (notesOffered === null) notesOffered = await notesAvailable();
  if (!notesOffered || view !== shownView || !(outline instanceof HTMLElement)) return;
  const button = el("button", "extract", "Add from a note");
  button.type = "button";
  button.onclick = () => void openExtract();
  outline.append(button);
}

/** Shows the gear that opens the settings screen. */
function paintSettingsButton() {
  const button = document.getElementById("settingsbtn");
  if (button === null) return;
  button.hidden = false;
  button.replaceChildren(icon("gear"));
  button.onclick = () => openSettings();
}

/** Opens the settings screen; Back returns to the tree list. */
function openSettings() {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  view += 1;
  syncSlot = null;
  document.body.classList.add("reviewing");
  treesNav.replaceChildren();
  showSettings(outline, {
    onBack: () => void showTreeList(),
    onOpenTypes: () => {
      if (outline instanceof HTMLElement) showQuestionTypes(outline, { onBack: () => openSettings(), storage: localStorage });
    },
    storage: localStorage,
    // The picture limit row needs the picture state of this file. After a change the pictures sync again.
    deviceRows: () => [
      capRow({
        storage: localStorage,
        usedBytes: pictureUsage(localStorage),
        skipped: skippedPictures,
        onChange: () => void refreshPictures(),
      }),
    ],
  });
}

/** Opens the note extraction flow; Back returns to the tree list. */
function openExtract() {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  view += 1;
  syncSlot = null;
  document.body.classList.add("reviewing");
  treesNav.replaceChildren();
  showExtract(outline, () => void showTreeList());
}

/** Draws the trees as a grid of tiles or a list of rows, and sets the toggle that switches between them. */
function paintTrees(trees, offline, warning, mode) {
  if (!(treesNav instanceof HTMLElement)) return;
  treesNav.className = mode;
  treesNav.replaceChildren(
    ...(warning === null ? [] : [warning]),
    updateSlot,
    ...(syncSlot === null ? [] : [syncSlot]),
    ...trees.map((tree) => {
      const open = el("button", "open");
      open.type = "button";
      open.append(el("span", "name", tree.name));
      open.onclick = () => void showReview(tree.treeId, tree.name);
      const item = el("div", "tree-item");
      item.append(open);
      // The editor needs the server, so a pencil shows only online.
      if (!offline) {
        const edit = el("button", "edit");
        edit.type = "button";
        edit.setAttribute("aria-label", `Edit ${tree.name}`);
        edit.append(icon("pencil"));
        edit.onclick = () => void openEditor(tree);
        item.append(edit);
      }
      return item;
    }),
  );
  const toggle = document.getElementById("viewtoggle");
  if (toggle === null) return;
  const next = otherMode(mode);
  toggle.hidden = false;
  toggle.setAttribute("aria-label", `Show as ${next}`);
  // The icon shows the view that a tap switches to.
  toggle.replaceChildren(icon(next === "list" ? "list" : "grid"));
  toggle.onclick = () => {
    saveViewMode(localStorage, next);
    paintTrees(trees, offline, warning, next);
  };
}

/** Opens the editor for one tree; Back returns to the tree list. */
async function openEditor(tree) {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  view += 1;
  syncSlot = null;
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
  const res = await fetch(`/api/plan/${encodeURIComponent(treeId)}?extra=${extra}`).catch(() => null);
  // No answer from the server (offline, or the login ran out): study from the stored batch.
  if (res === null || res.status === 401 || res.status === 403) {
    await openOfflineReview(treeId, treeName);
    return;
  }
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
  syncSlot = null;
  const queue = await res.json();
  waitingNew = queue.waitingNew;
  const session = new ReviewSession(queue.leaves);
  draw(session, treeId, treeName);
}

/** One review pass from the stored batch. Cards carry their question and texts; flags and new-leaf extras need the server. */
async function openOfflineReview(treeId, treeName) {
  if (!(outline instanceof HTMLElement) || !(treesNav instanceof HTMLElement)) return;
  const batch = batches.load();
  if (batch === null) {
    outline.replaceChildren(el("p", "empty", "No connection, and no batch stored for offline study yet."));
    return;
  }
  const outbox = await outboxReady;
  const cards = offlineCards(batch, [...outbox.pending, ...settled.all()])
    .filter((card) => card.treeId === treeId)
    .map((card) => ({ ...card, offline: true }));
  document.body.classList.add("reviewing");
  treesNav.replaceChildren();
  syncSlot = null;
  view += 1;
  quizzes.clear();
  primers.clear();
  picked = null;
  flagging = null;
  primerFlagging = null;
  waitingNew = 0;
  draw(new ReviewSession(cards), treeId, treeName);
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
  const status = el("span", "count", card === null ? "Nothing due." : `${session.remaining} left · ${card.stage}${unsyncedCount > 0 ? ` · ${unsyncedCount} unsynced` : ""}`);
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
    if (card.offline !== true) body.append(flagControl(session, treeId, treeName, card));
  }
  if (session.revealed) {
    for (const line of answerLines(quiz, card.body)) body.append(el("p", "answer", line));
    const explanation = answerExplanation(primer);
    if (explanation !== null) body.append(el("p", "explain", explanation.text));
    const answerPictures = pictureList(primer.primer?.pictures ?? [], (url, init) => fetch(url, init));
    if (answerPictures !== null) body.append(answerPictures);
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
  if (card.offline === true) {
    const stored = { done: true, primer: { priming: card.priming, explanation: card.explanation, pictures: readPictures(card.pictures) }, acknowledged: false, promise: Promise.resolve() };
    primers.set(card.leafId, stored);
    return stored;
  }
  const load = createPrimerLoad((url, init) => fetch(url, init), treeId, card.leafId, QUIZ_WAIT_MS);
  primers.set(card.leafId, load);
  return load;
}

/** The "Before you answer" text, with a Flag link when the app wrote it. */
function primerBody(session, treeId, treeName, card, primer) {
  const priming = primer.primer.priming;
  const body = el("div", "body primer");
  body.append(el("p", "trail", card.breadcrumb.join(" › ")), el("h2", "prompt", "Before you answer"), el("p", "primertext", priming.text));
  const primerPictures = pictureList(primer.primer.pictures, (url, init) => fetch(url, init));
  if (primerPictures !== null) body.append(primerPictures);
  if (canFlag(priming) && card.offline !== true) body.append(primerFlagControl(session, treeId, treeName, card, primer));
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
    if (card.offline !== true) recordPrimed(treeId, card.leafId);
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
      primer.primer = { priming: null, explanation: null, pictures: primer.primer?.pictures ?? [] };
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
  if (card.offline === true) {
    const stored = { done: true, quiz: card.quiz, promise: Promise.resolve() };
    quizzes.set(card.leafId, stored);
    return stored;
  }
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
    const offline = session.current()?.offline === true;
    if (await postMarker("reset", treeId, leafId, offline)) {
      session.drop();
      quizzes.delete(leafId);
      primers.delete(leafId);
      picked = null;
      notice = { leafId, text: "Started over.", offline };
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
      const ok = await postMarker("unreset", treeId, leafId, notice?.offline === true);
      notice = { leafId, text: ok ? "Undone." : "Undo failed." };
      draw(session, treeId, treeName);
    };
    row.append(" ", undo);
  }
  return row;
}

/** Posts a leaf reference; true when the server accepted it. A server that cannot be reached is null. */
async function postLeaf(path, treeId, leafId) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ treeId, leafId }),
  }).catch(() => null);
  return res === null ? null : res.ok;
}

/** Saves a start-over marker. Offline cards, or a server that cannot be reached, keep it in the outbox. True when it is saved. */
async function postMarker(type, treeId, leafId, offline) {
  const sent = offline ? null : await postLeaf(`/api/${type}`, treeId, leafId);
  if (sent !== null) return sent;
  const outbox = await outboxReady;
  const saved = await outbox.add({ type, treeId, leafId }).then(() => true, () => false);
  unsyncedCount = outbox.unsynced;
  if (saved) void syncNow();
  return saved;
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
  const res =
    card.offline === true
      ? null
      : await fetch("/api/grade", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ treeId, leafId: card.leafId, grade, asked: quizzes.get(card.leafId)?.quiz != null }),
        }).catch(() => null);
  let saved = res !== null && res.ok;
  if (res === null) {
    // No server: the grade waits in the outbox on this device.
    const outbox = await outboxReady;
    saved = await outbox.add({ type: "grade", treeId, leafId: card.leafId, grade, asked: quizzes.get(card.leafId)?.quiz != null }).then(() => true, () => false);
    unsyncedCount = outbox.unsynced;
    if (!saved) notice = { leafId: card.leafId, text: "This grade could not be saved on the device." };
  } else if (saved) {
    // The server took it, but a stored batch does not know it yet.
    settled.add([{ type: "grade", treeId, leafId: card.leafId, grade, reviewedAt: new Date().toISOString() }], Date.now());
  }
  // A failed save keeps the card on screen so the grade is not lost.
  if (saved) {
    session.grade(grade);
    notice = null;
    picked = null;
    flagging = null;
    // A card that returns asks again, so it can get a different question.
    quizzes.delete(card.leafId);
    primers.delete(card.leafId);
    void syncNow();
  }
  draw(session, treeId, treeName);
}

void showTreeList().catch(showFailure);
// Send waiting grades when the app opens, when it comes back to the front and when the network returns.
void syncNow();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void syncNow();
});
window.addEventListener("online", () => void syncNow());
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
void checkForUpdate();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void checkForUpdate();
});

/** The real browser ports for a heal: drop the workers, drop the caches, reload. */
const healPorts = {
  async unregisterWorkers() {
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
  },
  async clearCaches() {
    for (const name of await caches.keys()) await caches.delete(name);
  },
  reload: () => location.reload(),
};

/** Asks the server for its build. Skips every cache, so a stale copy cannot answer. */
async function fetchServerBuild() {
  try {
    const answer = await fetch("sw.js", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(8000) });
    return answer.ok ? readServerBuild(await answer.text()) : null;
  } catch {
    return null;
  }
}

/** Compares the build on the server with this one, and shows a line on the tree list when they differ or the check fails. */
async function checkForUpdate() {
  if ("serviceWorker" in navigator) void navigator.serviceWorker.getRegistration().then((registration) => registration?.update().catch(() => {}));
  const serverBuild = await fetchServerBuild();
  const verdict = decideUpdate(BUILD, serverBuild);
  updateSlot.replaceChildren();
  updateSlot.hidden = verdict === "current" || (verdict === "unknown" && !navigator.onLine);
  if (verdict === "update") {
    const button = el("button", "", `New version (build ${serverBuild}). Tap to update.`);
    button.type = "button";
    button.onclick = () => void healApp(healPorts);
    updateSlot.append(button);
  } else if (verdict === "unknown") {
    updateSlot.append(`Running build ${BUILD}. Cannot check for updates. Login may have expired.`);
  }
}
