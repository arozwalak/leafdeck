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
import { startStaticServer, type StaticServer } from "./static-server.ts";

/** What the server needs from the question service. */
export type QuestionDesk = Pick<QuestionService, "questionFor" | "used" | "flag">;

/** What the server needs from the priming service. */
export type PrimingDesk = Pick<PrimingService, "primingFor" | "explanationFor" | "shown" | "flag">;

/** What the server needs from the batch service. */
export type BatchDesk = Pick<BatchService, "build">;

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

/** A row without the fields that came with priming. */
function oldRowShape(row: LeafRow): LeafRow {
  const { explanation: _explanation, primingTag: _primingTag, ...rest } = row;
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
        return { priming, explanation: await options.priming.explanationFor({ treeId, leafId }) };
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
