import type { IncomingMessage, ServerResponse } from "node:http";

import { isMarker, type Grade, type LogEntry, type ReviewLog } from "../ports/review-log.ts";
import type { BackupStatus } from "../ports/backup-status.ts";
import { backupHealth } from "./backup-health.ts";
import type { ProviderKind } from "./provider-config.ts";
import { VaultEditError, type TreeEditor } from "../ports/tree-editor.ts";
import type { ReviewQueue, Stage } from "./review-queue.ts";
import type { PrimingService } from "./priming-service.ts";
import type { QuestionService } from "./question-service.ts";
import type { LeafRow, VaultStore } from "../ports/vault-store.ts";
import type { BatchService } from "./batch-service.ts";
import type { ApplyItem, ApplyService } from "./apply-service.ts";
import { ExtractionError, type ExtractionService } from "./extraction-service.ts";
import { NoteError, type NoteSource } from "../ports/note-source.ts";
import { PictureError, type PictureFailure } from "../ports/picture-source.ts";
import type { PictureCatalog } from "./picture-catalog.ts";
import type { PictureService } from "./picture-service.ts";
import type { QuestionTypesService } from "./question-types-service.ts";
import type { RetentionPreviewService } from "./retention-preview-service.ts";
import type { SettingsService } from "./settings-service.ts";
import { startStaticServer, type StaticServer } from "./static-server.ts";

/** What the server needs from the question service. */
export type QuestionDesk = Pick<QuestionService, "questionFor" | "used" | "flag">;

/** What the server needs from the priming service. */
export type PrimingDesk = Pick<PrimingService, "primingFor" | "explanationFor" | "shown" | "flag">;

/** What the server needs from the batch service. */
export type BatchDesk = Pick<BatchService, "build">;

/** What the server needs from the picture service. */
export type PictureDesk = Pick<PictureService, "get">;

/** What the server needs from the question types service. */
export type QuestionTypesDesk = Pick<QuestionTypesService, "read">;

/** What the server needs from the retention preview service. */
export type SettingsPreviewDesk = Pick<RetentionPreviewService, "preview">;

/** What the server needs from the settings service. */
export type SettingsDesk = Pick<SettingsService, "read" | "save">;

/** What the server needs from the note source. */
export type NotesDesk = Pick<NoteSource, "listNotes">;

/** What the server needs from the extraction service. */
export type ExtractionDesk = Pick<ExtractionService, "extract" | "reject">;

/** What the server needs from the apply service. */
export type ApplyDesk = Pick<ApplyService, "apply">;

export interface AppServerOptions {
  /** Directory with the static frontend files. */
  root: string;
  /** TCP port to listen on. Port 0 picks a free port for tests. */
  port: number;
  /** Bind address. Defaults to 127.0.0.1; pass a LAN address to accept tunnel traffic. */
  host?: string;
  /** The vault port the API reads from. Injected at the composition root. */
  store: VaultStore;
  /** The queue service the review endpoints use. Injected at the composition root. */
  queue: ReviewQueue;
  /** The review log the grade endpoint appends to. Injected at the composition root. */
  log: ReviewLog;
  /** Where the last good snapshot time is read from. Injected at the composition root. */
  backup: BackupStatus;
  /** The write side of the vault. Injected at the composition root. */
  editor: TreeEditor;
  /** Writes and counts quiz questions. Injected at the composition root. */
  questions: QuestionDesk;
  /** Picks, writes and flags priming text. Injected at the composition root. */
  priming: PrimingDesk;
  /** Builds the batch a device studies offline. Injected at the composition root. */
  batch: BatchDesk;
  /** Serves the shrunk pictures of the vault. Absent when no vault folder is set: the picture path answers 501. */
  pictures?: PictureDesk;
  /** Lists the pictures of a leaf for the primer. Absent: no leaf has pictures. */
  catalog?: Pick<PictureCatalog, "picturesFor">;
  /** Shows the custom question types the app understood. Absent: the question types path answers 501. */
  questionTypes?: QuestionTypesDesk;
  /** Shows how a settings change would move the due dates. Absent: the preview path answers 501. */
  settingsPreview?: SettingsPreviewDesk;
  /** Shows and saves the study settings. Absent: the settings paths answer 501. */
  settings?: SettingsDesk;
  /** Lists the notes of the vault. Absent when no vault folder is set: the notes paths answer 501. */
  notes?: NotesDesk;
  /** Turns a note into proposed leaves. Absent together with `notes`. */
  extraction?: ExtractionDesk;
  /** Writes the approved proposals into the trees. Absent together with `notes`. */
  apply?: ApplyDesk;
  /** Which AI provider and model answer. Shown by GET /api/provider; only these two fields are served. */
  ai: { provider: ProviderKind; model: string };
}

const GRADES: Readonly<Record<Grade, true>> = { again: true, hard: true, good: true, easy: true };
const STAGES: Readonly<Record<Stage, true>> = { new: true, learning: true, solid: true };
const UNKNOWN_TREE = /^unknown tree/;

/** Starts the app server: JSON API routes answer before the static files. */
export function startAppServer(options: AppServerOptions): StaticServer {
  return startStaticServer({
    root: options.root,
    port: options.port,
    ...(options.host !== undefined ? { host: options.host } : {}),
    routes: (req, res) => routeApi(options, req, res),
  });
}

/** Every API answer is live data: caches must revalidate. */
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-cache" };

/** Sends a JSON body. Unknown-tree errors become 404, the rest 500. */
async function replyJson(res: ServerResponse, data: Promise<unknown>): Promise<void> {
  await data.then(
    (body) => {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(body));
    },
    (error: unknown) => {
      const status = error instanceof Error && UNKNOWN_TREE.test(error.message) ? 404 : 500;
      res.writeHead(status, JSON_HEADERS);
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    },
  );
}

const EDIT_STATUS = { invalid: 400, unknown: 404, conflict: 409 } as const;
const NOTE_STATUS = { invalid: 400, unknown: 404 } as const;

/** Runs a note job and answers with its result. A bad note is the caller's fault; a failed model is a bad gateway. */
async function replyNote(res: ServerResponse, job: Promise<unknown>): Promise<void> {
  await job.then(
    (body) => {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(body));
    },
    (error: unknown) => {
      const status = error instanceof NoteError ? NOTE_STATUS[error.kind] : error instanceof ExtractionError ? 502 : 500;
      replyError(res, status, error instanceof Error ? error.message : String(error));
    },
  );
}

/** Runs an edit and answers with its result. Edit errors keep their meaning as HTTP status. */
async function replyEdit(res: ServerResponse, edit: Promise<unknown>): Promise<void> {
  await edit.then(
    (body) => {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(body));
    },
    (error: unknown) => {
      const status = error instanceof VaultEditError ? EDIT_STATUS[error.kind] : 500;
      replyError(res, status, error instanceof Error ? error.message : String(error));
    },
  );
}

/** Status codes for a picture that cannot be served. */
const PICTURE_STATUS: Readonly<Record<PictureFailure, number>> = { "not-found": 404, "not-ready": 503, "too-large": 413, "bad-file": 422 };

/** The picture name in a "/api/picture/<name>" path. An empty or broken name gives "", which is never found. */
function readPictureName(path: string): string {
  try {
    return decodeURIComponent(path.slice("/api/picture/".length));
  } catch {
    return "";
  }
}

/** Sends a picture, or an error with a status and a kind that the card can show. */
async function replyPicture(res: ServerResponse, job: Promise<{ bytes: Uint8Array; mime: string }>): Promise<void> {
  await job.then(
    (picture) => {
      const headers: Record<string, string> = { "Content-Type": picture.mime, "Content-Length": String(picture.bytes.length), "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
      // An svg that someone opens on its own must not run scripts.
      if (picture.mime === "image/svg+xml") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
      res.writeHead(200, headers);
      res.end(Buffer.from(picture.bytes));
    },
    (error: unknown) => {
      const kind = error instanceof PictureError ? error.kind : null;
      res.writeHead(kind === null ? 500 : PICTURE_STATUS[kind], JSON_HEADERS);
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error), kind: kind ?? "failed" }));
    },
  );
}

function replyError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify({ error: message }));
}

/** Reads a request body as JSON. Returns null when it is not valid JSON. */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const body = await new Promise<string>((done) => {
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk));
    req.on("end", () => done(text));
  });
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A row without the fields that came after the first release: explanation, priming tag, source and pictures. */
function oldRowShape(row: LeafRow): LeafRow {
  const { explanation: _explanation, primingTag: _primingTag, source: _source, pictures: _pictures, ...rest } = row;
  return rest;
}

/** Picks a non-empty tree id and leaf id out of a request body. */
function leafRef(body: Record<string, unknown> | null): { treeId: string; leafId: string } | null {
  const treeId = body?.["treeId"];
  const leafId = body?.["leafId"];
  if (typeof treeId !== "string" || treeId === "") return null;
  if (typeof leafId !== "string" || leafId === "") return null;
  return { treeId, leafId };
}

/** Reads and checks one grade request body. Returns null on bad input. */
function readGrade(body: Record<string, unknown> | null): { treeId: string; leafId: string; grade: Grade } | null {
  const ref = leafRef(body);
  const grade = body?.["grade"];
  if (ref === null || typeof grade !== "string" || !(grade in GRADES)) return null;
  return { ...ref, grade: grade as Grade };
}

/** Reads a field that must be a non-empty text. */
function textField(source: Record<string, unknown>, name: string): string | null {
  const value = source[name];
  return typeof value === "string" && value !== "" ? value : null;
}

/** One checked device event: the log entry, and whether the card showed a question. */
interface SyncEntry {
  entry: LogEntry;
  asked: boolean;
}

/** Checks one device event. Returns the entry, or the first problem as text. */
function readSyncEvent(raw: unknown, index: number): SyncEntry | string {
  const where = `event ${index}`;
  if (typeof raw !== "object" || raw === null) return `${where} must be an object`;
  const event = raw as Record<string, unknown>;
  const eventId = textField(event, "eventId");
  const treeId = textField(event, "treeId");
  const leafId = textField(event, "leafId");
  const reviewedAt = textField(event, "reviewedAt");
  if (eventId === null || treeId === null || leafId === null || reviewedAt === null) {
    return `${where} needs eventId, treeId, leafId and reviewedAt`;
  }
  if (Number.isNaN(Date.parse(reviewedAt))) return `${where} has a reviewedAt that is not a date`;
  const asked = event["asked"];
  if (asked !== undefined && typeof asked !== "boolean") return `${where} has an asked that is not true or false`;
  const base = { eventId, treeId, leafId, reviewedAt };
  const type = event["type"];
  if (type === "reset" || type === "unreset") return { entry: { ...base, marker: type }, asked: false };
  if (type !== "grade") return `${where} has an unknown type`;
  const grade = event["grade"];
  if (typeof grade !== "string" || !(grade in GRADES)) return `${where} needs one of again hard good easy`;
  return { entry: { ...base, grade: grade as Grade }, asked: asked === true };
}

/** Checks the whole sync body. One bad event rejects the batch. */
function readSyncEvents(body: Record<string, unknown> | null): SyncEntry[] | string {
  const list = body?.["events"];
  if (!Array.isArray(list)) return "sync needs a list of events";
  const entries: SyncEntry[] = [];
  for (const [index, raw] of list.entries()) {
    const checked = readSyncEvent(raw, index);
    if (typeof checked === "string") return checked;
    entries.push(checked);
  }
  return entries;
}

const MAX_APPLY_ITEMS = 100;
const MAX_REJECT_IDS = 200;

/** Reads the items of an apply request. Returns the reason as a string when the body is not right. */
function readApplyItems(body: Record<string, unknown> | null): ApplyItem[] | string {
  const list = body?.["items"];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_APPLY_ITEMS) return `items must be a list of 1 to ${MAX_APPLY_ITEMS}`;
  const items: ApplyItem[] = [];
  for (const raw of list as unknown[]) {
    const item = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
    const treeId = item?.["treeId"];
    const text = item?.["body"];
    const parentId = item?.["parentId"] ?? null;
    const branches = item?.["branches"] ?? [];
    const explanation = item?.["explanation"] ?? "";
    const replaceLeafId = item?.["replaceLeafId"] ?? null;
    const proposalId = item?.["proposalId"] ?? null;
    if (typeof treeId !== "string" || treeId === "") return "every item needs a treeId";
    if (typeof text !== "string" || text === "") return "every item needs a body";
    if (parentId !== null && typeof parentId !== "string") return "parentId must be a string or null";
    if (!Array.isArray(branches) || !branches.every((name) => typeof name === "string")) return "branches must be a list of strings";
    if (typeof explanation !== "string") return "explanation must be a string";
    if (replaceLeafId !== null && typeof replaceLeafId !== "string") return "replaceLeafId must be a string or null";
    if (proposalId !== null && typeof proposalId !== "string") return "proposalId must be a string or null";
    items.push({ treeId, parentId, branches: branches as string[], body: text, explanation, replaceLeafId, proposalId });
  }
  return items;
}

/** Stamps ids before a read. A failed stamp is logged; the read goes on. */
async function stamp(editor: TreeEditor, treeId: string): Promise<void> {
  await editor.stampIds(treeId).catch((error: unknown) => {
    console.error(`stamp ${treeId} failed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

async function routeApi(options: AppServerOptions, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  const method = req.method ?? "GET";

  if (method === "GET" && path === "/api/trees") {
    await replyJson(res, Promise.resolve(options.store.listTrees()));
    return true;
  }
  if (method === "GET" && path === "/api/provider") {
    await replyJson(res, Promise.resolve({ provider: options.ai.provider, model: options.ai.model }));
    return true;
  }
  if (method === "GET" && path === "/api/batch") {
    await replyJson(res, options.batch.build());
    return true;
  }
  if (method === "GET" && path.startsWith("/api/picture/")) {
    if (options.pictures === undefined) {
      replyError(res, 501, "pictures are not set up: set LEAFDECK_VAULT");
      return true;
    }
    await replyPicture(res, options.pictures.get(readPictureName(path)));
    return true;
  }
  if (method === "GET" && path === "/api/notes") {
    if (options.notes === undefined) {
      replyError(res, 501, "notes are not set up: set LEAFDECK_VAULT");
      return true;
    }
    const query = new URL(req.url ?? "/", "http://x").searchParams.get("q") ?? "";
    await replyNote(res, options.notes.listNotes(query).then((notes) => ({ notes })));
    return true;
  }
  if (method === "POST" && path === "/api/extract/reject") {
    if (options.extraction === undefined) {
      replyError(res, 501, "notes are not set up: set LEAFDECK_VAULT");
      return true;
    }
    const body = await readJson(req);
    const noteId = body?.["noteId"];
    const ids = body?.["proposalIds"];
    if (typeof noteId !== "string" || noteId === "") {
      replyError(res, 400, "reject needs a noteId");
      return true;
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_REJECT_IDS || !ids.every((id) => typeof id === "string" && id !== "")) {
      replyError(res, 400, `proposalIds must be a list of 1 to ${MAX_REJECT_IDS} ids`);
      return true;
    }
    await replyNote(res, options.extraction.reject(noteId, ids as string[]).then(() => ({ ok: true })));
    return true;
  }
  if (method === "POST" && path === "/api/extract/apply") {
    if (options.apply === undefined) {
      replyError(res, 501, "notes are not set up: set LEAFDECK_VAULT");
      return true;
    }
    const body = await readJson(req);
    const noteId = body?.["noteId"];
    const items = readApplyItems(body);
    if (typeof noteId !== "string" || noteId === "") {
      replyError(res, 400, "apply needs a noteId");
      return true;
    }
    if (typeof items === "string") {
      replyError(res, 400, items);
      return true;
    }
    await replyNote(res, options.apply.apply(noteId, items).then((results) => ({ results })));
    return true;
  }
  if (method === "POST" && path === "/api/extract") {
    if (options.extraction === undefined) {
      replyError(res, 501, "notes are not set up: set LEAFDECK_VAULT");
      return true;
    }
    const noteId = (await readJson(req))?.["noteId"];
    if (typeof noteId !== "string" || noteId === "") {
      replyError(res, 400, "extract needs a noteId");
      return true;
    }
    const extraction = options.extraction;
    // Every bullet needs an id before the model may name it as a parent.
    const job = options.store.listTrees().then(async (trees) => {
      for (const info of trees) await stamp(options.editor, info.treeId);
      return extraction.extract(noteId);
    });
    await replyNote(res, job);
    return true;
  }
  if (method === "GET" && path === "/api/question-types") {
    if (options.questionTypes === undefined) {
      replyError(res, 501, "question types are not set up");
      return true;
    }
    await replyJson(res, options.questionTypes.read());
    return true;
  }
  if (method === "POST" && path === "/api/settings/preview") {
    if (options.settingsPreview === undefined) {
      replyError(res, 501, "settings preview is not set up");
      return true;
    }
    try {
      const body = await readJson(req);
      if (body === null || Array.isArray(body)) {
        replyError(res, 400, "the body must be a JSON object");
        return true;
      }
      const outcome = await options.settingsPreview.preview(body);
      if (outcome.ok) {
        await replyJson(res, Promise.resolve(outcome.preview));
      } else {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: "settings not previewed", errors: outcome.errors }));
      }
    } catch (error) {
      replyError(res, 500, error instanceof Error ? error.message : "settings preview failed");
    }
    return true;
  }
  if (path === "/api/settings" && (method === "GET" || method === "PUT")) {
    if (options.settings === undefined) {
      replyError(res, 501, "settings are not set up");
      return true;
    }
    try {
      if (method === "GET") {
        await replyJson(res, options.settings.read());
        return true;
      }
      const body = await readJson(req);
      if (body === null || Array.isArray(body)) {
        replyError(res, 400, "the body must be a JSON object");
        return true;
      }
      const outcome = await options.settings.save(body);
      if (outcome.ok) {
        await replyJson(res, Promise.resolve(outcome.report));
      } else {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: "settings not saved", errors: outcome.errors }));
      }
    } catch (error) {
      replyError(res, 500, error instanceof Error ? error.message : String(error));
    }
    return true;
  }
  if (method === "GET" && path === "/api/backup") {
    await replyJson(res, options.backup.lastSuccess().then((last) => backupHealth(last, new Date())));
    return true;
  }
  const tree = method === "GET" ? /^\/api\/trees\/([^/]+)$/.exec(path) : null;
  if (tree !== null) {
    const treeId = decodeURIComponent(tree[1] ?? "");
    await stamp(options.editor, treeId);
    // The tree route keeps the row shape that pages already on phones know (explanations travel on /api/primer).
    await replyJson(res, options.store.readTree(treeId).then((snapshot) => ({ ...snapshot, leaves: snapshot.leaves.map(oldRowShape) })));
    return true;
  }
  // /api/queue keeps its original shape, a plain list: an old copy of the page on a phone still calls it.
  const queuePath = method === "GET" ? /^\/api\/(queue|plan)\/([^/]+)$/.exec(path) : null;
  if (queuePath !== null) {
    const treeId = decodeURIComponent(queuePath[2] ?? "");
    const extra = new URL(req.url ?? "/", "http://x").searchParams.get("extra") ?? "0";
    if (queuePath[1] === "plan" && !/^\d{1,3}$/.test(extra)) {
      replyError(res, 400, "extra must be a whole number from 0 to 999");
      return true;
    }
    await stamp(options.editor, treeId);
    const plan = options.queue.plan({ treeId, now: new Date().toISOString(), extraNew: queuePath[1] === "plan" ? Number(extra) : 0 });
    await replyJson(res, queuePath[1] === "plan" ? plan : plan.then((p) => p.leaves));
    return true;
  }
  // "/api/question" stays choice-only for pages cached on phones. "/api/quiz" may also serve reveal cards.
  if (method === "GET" && (path === "/api/question" || path === "/api/quiz")) {
    const query = new URL(req.url ?? "/", "http://x").searchParams;
    const treeId = query.get("treeId") ?? "";
    const leafId = query.get("leafId") ?? "";
    const stage = query.get("stage") ?? "";
    if (treeId === "" || leafId === "" || !Object.hasOwn(STAGES, stage)) {
      replyError(res, 400, "question needs treeId, leafId and a stage");
      return true;
    }
    const asked = options.questions.questionFor({ treeId, leafId, stage: stage as Stage, ...(path === "/api/quiz" ? { shapes: "any" as const } : {}) });
    await replyJson(res, asked.then((question) => ({ question })));
    return true;
  }
  // Priming data lives on its own paths: no existing response gains a field.
  if (method === "GET" && path === "/api/primer") {
    const query = new URL(req.url ?? "/", "http://x").searchParams;
    const treeId = query.get("treeId") ?? "";
    const leafId = query.get("leafId") ?? "";
    if (treeId === "" || leafId === "") {
      replyError(res, 400, "primer needs treeId and leafId");
      return true;
    }
    // Priming first: a text that it just wrote is then also the leaf's explanation.
    await replyJson(
      res,
      (async () => {
        const priming = await options.priming.primingFor({ treeId, leafId });
        const explanation = await options.priming.explanationFor({ treeId, leafId });
        return { priming, explanation, pictures: (await options.catalog?.picturesFor({ treeId, leafId })) ?? [] };
      })(),
    );
    return true;
  }
  if (method === "POST" && path === "/api/primed") {
    const ref = leafRef(await readJson(req));
    if (ref === null) {
      replyError(res, 400, "primed needs treeId and leafId");
      return true;
    }
    await replyEdit(res, options.priming.shown(ref.leafId).then(() => ({ ok: true })));
    return true;
  }
  // "/api/flag" belongs to questions; priming text has its own path.
  if (method === "POST" && path === "/api/flag-priming") {
    const body = await readJson(req);
    const ref = leafRef(body);
    const reason = body?.["reason"] ?? "";
    if (ref === null || typeof reason !== "string") {
      replyError(res, 400, "flag-priming needs treeId, leafId and an optional text reason");
      return true;
    }
    await replyEdit(res, options.priming.flag({ ...ref, reason }).then((flagged) => ({ ok: true, flagged })));
    return true;
  }
  if (method === "POST" && path === "/api/flag") {
    const body = await readJson(req);
    const ref = leafRef(body);
    const reason = body?.["reason"] ?? "";
    if (ref === null || typeof reason !== "string") {
      replyError(res, 400, "flag needs treeId, leafId and an optional text reason");
      return true;
    }
    await options.questions.flag(ref.leafId, reason);
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (method === "POST" && path === "/api/grade") {
    const body = await readJson(req);
    const grade = readGrade(body);
    if (grade === null) {
      replyError(res, 400, "grade needs treeId, leafId and one of again hard good easy");
      return true;
    }
    await options.log.append([{ ...grade, reviewedAt: new Date().toISOString() }]);
    if (body?.["asked"] === true) {
      // The grade is saved already; a lost use count only delays a fresh question.
      await options.questions.used(grade.leafId).catch((error: unknown) => console.error(`use count failed: ${String(error)}`));
    }
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (method === "POST" && path === "/api/sync") {
    const body = await readJson(req);
    const events = readSyncEvents(body);
    if (typeof events === "string") {
      replyError(res, 400, events);
      return true;
    }
    const stored = await options.log.append(events.map((event) => event.entry));
    // A question wears out by use, as with an online grade. A repeat is not stored, so it does not count again.
    const askedIds = new Set(events.filter((event) => event.asked).map((event) => event.entry.eventId));
    for (const entry of stored) {
      if (isMarker(entry) || !askedIds.has(entry.eventId)) continue;
      // The grade is saved already; a lost use count only delays a fresh question.
      await options.questions.used(entry.leafId).catch((error: unknown) => console.error(`use count failed: ${String(error)}`));
    }
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify({ accepted: events.map((event) => event.entry.eventId) }));
    return true;
  }
  const markerPath = method === "POST" ? /^\/api\/(reset|unreset)$/.exec(path) : null;
  if (markerPath !== null) {
    const ref = leafRef(await readJson(req));
    if (ref === null) {
      replyError(res, 400, "start over needs treeId and leafId");
      return true;
    }
    const marker = markerPath[1] === "reset" ? "reset" : "unreset";
    await options.log.append([{ ...ref, marker, reviewedAt: new Date().toISOString() }]);
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (method === "POST" && (path === "/api/leaf" || path === "/api/reword")) {
    const body = await readJson(req);
    const treeId = body?.["treeId"];
    const text = body?.["body"];
    if (typeof treeId !== "string" || treeId === "" || typeof text !== "string") {
      replyError(res, 400, "edit needs treeId and body");
      return true;
    }
    if (path === "/api/leaf") {
      const parent = body?.["parentId"];
      if (parent !== undefined && parent !== null && typeof parent !== "string") {
        replyError(res, 400, "parentId must be text or empty");
        return true;
      }
      await replyEdit(res, options.editor.addLeaf({ treeId, parentId: parent ?? null, body: text }));
      return true;
    }
    const leafId = body?.["leafId"];
    if (typeof leafId !== "string" || leafId === "") {
      replyError(res, 400, "reword needs leafId");
      return true;
    }
    await replyEdit(res, options.editor.rewordLeaf({ treeId, leafId, body: text }).then(() => ({ ok: true })));
    return true;
  }
  if (path.startsWith("/api/")) {
    replyError(res, 404, "unknown endpoint");
    return true;
  }
  return false;
}
