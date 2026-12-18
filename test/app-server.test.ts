import { ExtractionError } from "../src/core/extraction-service.ts";
import type { ApplyDesk, ExtractionDesk, NotesDesk, PictureDesk, QuestionTypesDesk, SettingsDesk, SettingsPreviewDesk } from "../src/core/app-server.ts";
import { PictureCatalog } from "../src/core/picture-catalog.ts";
import { PictureError } from "../src/ports/picture-source.ts";
import { NoteError } from "../src/ports/note-source.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startAppServer, type PrimingDesk, type QuestionDesk } from "../src/core/app-server.ts";
import { BatchService } from "../src/core/batch-service.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";
import { fixedSettings, StoredSettingsSource, type SettingsView } from "../src/core/settings-source.ts";
import { SettingsService } from "../src/core/settings-service.ts";
import type { TypesScreen } from "../src/core/question-types-service.ts";
import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { ReviewQueue } from "../src/core/review-queue.ts";
import { MemoryBackupStatus } from "../src/adapters/memory/memory-backup-status.ts";
import { VaultEditError, type TreeEditor } from "../src/ports/tree-editor.ts";
import type { LeafRow, VaultStore } from "../src/ports/vault-store.ts";
import type { Scheduler } from "../src/ports/scheduler.ts";

/** One tree, one identified leaf, one fresh branch row without an id. */
function twoRowStore(): VaultStore {
  return new MemoryVaultStore([
    { id: "ld-new", parentId: null, body: "Bipolar disorder" },
    { id: null, parentId: null, body: "Unidentified branch" },
  ]);
}

/** Builds the full wiring around one temp content root. */
function buildStack(root: string, parts?: { log?: MemoryReviewLog; store?: VaultStore; backup?: MemoryBackupStatus; editor?: TreeEditor; questions?: QuestionDesk; priming?: PrimingDesk; ai?: { provider: "ollama" | "claude"; model: string }; scheduler?: Scheduler; newPerDay?: number; notes?: NotesDesk; extraction?: ExtractionDesk; apply?: ApplyDesk; pictures?: PictureDesk; catalog?: PictureCatalog; settings?: SettingsDesk; questionTypes?: QuestionTypesDesk; settingsPreview?: SettingsPreviewDesk; queueSettings?: SettingsView<"newPerDay" | "retention"> }) {
  const log = parts?.log ?? new MemoryReviewLog();
  const store = parts?.store ?? twoRowStore();
  const queue = new ReviewQueue(store, log, parts?.scheduler ?? new FsrsScheduler(), parts?.queueSettings ?? fixedSettings(parts?.newPerDay === undefined ? {} : { newPerDay: parts.newPerDay }));
  const backup = parts?.backup ?? new MemoryBackupStatus();
  const editor = parts?.editor ?? idleEditor();
  const questions = parts?.questions ?? { questionFor: async () => null, used: async () => undefined, flag: async () => true };
  const priming = parts?.priming ?? { primingFor: async () => null, explanationFor: async () => null, shown: async () => undefined, flag: async () => false };
  const batch = new BatchService({ store, queue, editor, questions, priming, ...(parts?.catalog === undefined ? {} : { catalog: parts.catalog }) });
  return { log, server: startAppServer({ root, port: 0, store, queue, log, backup, editor, questions, priming, batch, ai: parts?.ai ?? { provider: "ollama", model: "test-model" }, ...(parts?.notes === undefined ? {} : { notes: parts.notes }), ...(parts?.extraction === undefined ? {} : { extraction: parts.extraction }), ...(parts?.apply === undefined ? {} : { apply: parts.apply }), ...(parts?.pictures === undefined ? {} : { pictures: parts.pictures }), ...(parts?.catalog === undefined ? {} : { catalog: parts.catalog }), ...(parts?.settings === undefined ? {} : { settings: parts.settings }), ...(parts?.questionTypes === undefined ? {} : { questionTypes: parts.questionTypes }), ...(parts?.settingsPreview === undefined ? {} : { settingsPreview: parts.settingsPreview }) }) };
}

/** An editor that accepts every edit and records nothing. */
function idleEditor(): TreeEditor {
  return { addLeaf: async () => ({ leafId: "ld-new" }), rewordLeaf: async () => undefined, stampIds: async () => 0 };
}

async function withTreeDir(fn: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-app-"));
  await writeFile(join(root, "index.html"), "<h1>Leafdeck</h1>", "utf8");
  await fn(root);
}

test("GET /api/trees returns the tree list as JSON", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/trees", server.url));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), [{ treeId: "t1", name: "t1" }]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/queue/t1 lists fresh leaves and skips unidentified rows", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/queue/t1", server.url));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), [{ leafId: "ld-new", body: "Bipolar disorder", breadcrumb: [], stage: "new", reason: "new" }]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/queue keeps its original shape, a plain list, so an old page on a phone still works", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.ok(Array.isArray(await (await fetch(new URL("/api/queue/t1?extra=5", server.url))).json()));
    } finally {
      server.close();
    }
  });
});

test("GET /api/queue for an unknown tree answers 404", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/queue/missing", server.url));
      assert.equal(res.status, 404);
    } finally {
      server.close();
    }
  });
});

test("POST /api/grade appends the event to the log", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/grade", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ treeId: "t1", leafId: "ld-new", grade: "good" }),
      });
      assert.equal(res.status, 200);
      const events = await log.readAll();
      assert.equal(events.length, 1);
      const first = events[0];
      assert.equal(first !== undefined && "grade" in first ? first.grade : undefined, "good");
    } finally {
      server.close();
    }
  });
});

test("GET /api/batch serves a leaf with its question, priming and explanation for offline study", async () => {
  await withTreeDir(async (root) => {
    const question = { type: "true-false", question: "Is JavaScript single-threaded?", options: ["True", "False"], answer: 0 };
    const questions: QuestionDesk = { questionFor: async () => question, used: async () => undefined, flag: async () => true };
    const priming: PrimingDesk = {
      primingFor: async () => ({ text: "Think about the event loop.", source: "app" }),
      explanationFor: async () => ({ text: "One call stack runs at a time.", source: "yours" }),
      shown: async () => undefined,
      flag: async () => false,
    };
    const { server } = buildStack(root, { questions, priming });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/batch", server.url));
      assert.equal(res.status, 200);
      const batch = (await res.json()) as { generatedAt: string; leaves: unknown[] };
      assert.equal(Number.isNaN(Date.parse(batch.generatedAt)), false);
      assert.deepEqual(batch.leaves, [
        {
          treeId: "t1",
          leafId: "ld-new",
          body: "Bipolar disorder",
          breadcrumb: [],
          stage: "new",
          reason: "new",
          question,
          priming: { text: "Think about the event loop.", source: "app" },
          explanation: { text: "One call stack runs at a time.", source: "yours" },
          pictures: [],
        },
      ]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/batch holds leaves due in the next 14 days and no later ones", async () => {
  await withTreeDir(async (root) => {
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    const due: Record<string, string> = { "ld-soon": inDays(10), "ld-late": inDays(20) };
    const scheduler: Scheduler = { nextDue: async ({ leafId }) => ({ leafId, dueAt: due[leafId] ?? inDays(0), stability: 5 }) };
    const log = new MemoryReviewLog();
    const longAgo = "2026-12-01T10:00:00.000Z";
    await log.append([
      { treeId: "t1", leafId: "ld-soon", grade: "good", reviewedAt: longAgo },
      { treeId: "t1", leafId: "ld-late", grade: "good", reviewedAt: longAgo },
    ]);
    const store = new MemoryVaultStore([
      { id: "ld-soon", parentId: null, body: "JavaScript promises" },
      { id: "ld-late", parentId: null, body: "Python generators" },
    ]);
    const questions: QuestionDesk = {
      questionFor: async () => ({ type: "true-false", question: "Does this hold?", options: ["True", "False"], answer: 0 }),
      used: async () => undefined,
      flag: async () => true,
    };
    const { server } = buildStack(root, { log, store, questions, scheduler });
    try {
      await server.ready;
      const batch = (await (await fetch(new URL("/api/batch", server.url))).json()) as { leaves: Array<{ leafId: string }> };
      assert.deepEqual(batch.leaves.map((leaf) => leaf.leafId), ["ld-soon"]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/batch holds no more new leaves than the daily limit, across all trees", async () => {
  await withTreeDir(async (root) => {
    const trees: Record<string, LeafRow[]> = {
      a: [
        { id: "a1", parentId: null, body: "JavaScript arrays" },
        { id: "a2", parentId: null, body: "JavaScript objects" },
      ],
      b: [
        { id: "b1", parentId: null, body: "Python lists" },
        { id: "b2", parentId: null, body: "Python dicts" },
      ],
    };
    const store: VaultStore = {
      listTrees: async () => Object.keys(trees).map((treeId) => ({ treeId, name: treeId })),
      readTree: async (treeId) => ({ treeId, name: treeId, leaves: trees[treeId] ?? [] }),
    };
    const questions: QuestionDesk = {
      questionFor: async () => ({ type: "true-false", question: "Does this hold?", options: ["True", "False"], answer: 0 }),
      used: async () => undefined,
      flag: async () => true,
    };
    const { server } = buildStack(root, { store, questions, newPerDay: 2 });
    try {
      await server.ready;
      const batch = (await (await fetch(new URL("/api/batch", server.url))).json()) as { leaves: Array<{ treeId: string; leafId: string }> };
      assert.deepEqual(batch.leaves.map((leaf) => `${leaf.treeId}/${leaf.leafId}`), ["a/a1", "a/a2"]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/batch names the trees, so a device can list them offline", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const batch = (await (await fetch(new URL("/api/batch", server.url))).json()) as { trees: unknown };
      assert.deepEqual(batch.trees, [{ treeId: "t1", name: "t1" }]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/batch keeps a leaf with no question as a plain card", async () => {
  await withTreeDir(async (root) => {
    const store = new MemoryVaultStore([
      { id: "ld-asked", parentId: null, body: "JavaScript closures" },
      { id: "ld-plain", parentId: null, body: "Python decorators" },
    ]);
    const questions: QuestionDesk = {
      questionFor: async ({ leafId }) => (leafId === "ld-asked" ? { type: "true-false", question: "Can a closure read outer variables?", options: ["True", "False"], answer: 0 } : null),
      used: async () => undefined,
      flag: async () => true,
    };
    const priming: PrimingDesk = {
      primingFor: async ({ leafId }) => (leafId === "ld-plain" ? { text: "Think about wrapping a function.", source: "app" } : null),
      explanationFor: async () => null,
      shown: async () => undefined,
      flag: async () => false,
    };
    const { server } = buildStack(root, { store, questions, priming });
    try {
      await server.ready;
      const batch = (await (await fetch(new URL("/api/batch", server.url))).json()) as { leaves: Array<{ leafId: string; question: unknown; priming: unknown }> };
      assert.deepEqual(batch.leaves.map((leaf) => leaf.leafId), ["ld-asked", "ld-plain"]);
      assert.equal(batch.leaves[1]?.question, null);
      assert.deepEqual(batch.leaves[1]?.priming, { text: "Think about wrapping a function.", source: "app" });
      assert.equal("withoutQuestion" in batch, false);
    } finally {
      server.close();
    }
  });
});

test("POST /api/sync stores device events with the time graded on the device", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/sync", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          events: [
            { eventId: "dev-1", type: "grade", treeId: "t1", leafId: "ld-new", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" },
            { eventId: "dev-2", type: "reset", treeId: "t1", leafId: "ld-new", reviewedAt: "2026-12-10T09:00:00.000Z" },
          ],
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { accepted: ["dev-1", "dev-2"] });
      assert.deepEqual(await log.readAll(), [
        { eventId: "dev-1", treeId: "t1", leafId: "ld-new", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" },
        { eventId: "dev-2", treeId: "t1", leafId: "ld-new", marker: "reset", reviewedAt: "2026-12-10T09:00:00.000Z" },
      ]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/sync stores an event once when the device sends it again", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const send = (events: object[]) =>
        fetch(new URL("/api/sync", server.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) });
      const first = { eventId: "dev-1", type: "grade", treeId: "t1", leafId: "ld-new", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" };
      const second = { eventId: "dev-2", type: "grade", treeId: "t1", leafId: "ld-new", grade: "easy", reviewedAt: "2026-12-10T09:00:00.000Z" };
      await send([first]);
      const again = await send([first, second]);
      assert.equal(again.status, 200);
      assert.deepEqual(await again.json(), { accepted: ["dev-1", "dev-2"] });
      const stored = await log.readAll();
      assert.deepEqual(
        stored.map((entry) => entry.eventId),
        ["dev-1", "dev-2"],
      );
    } finally {
      server.close();
    }
  });
});

test("POST /api/sync answers 400 and stores nothing when any event is malformed", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const good = { eventId: "dev-1", type: "grade", treeId: "t1", leafId: "ld-new", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" };
      const post = (body: string) =>
        fetch(new URL("/api/sync", server.url), { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(2000) });
      const bad: Array<[string, string]> = [
        ["not JSON", "{oops"],
        ["no events list", JSON.stringify({})],
        ["events not a list", JSON.stringify({ events: "x" })],
        ["event not an object", JSON.stringify({ events: [null] })],
        ["empty event id", JSON.stringify({ events: [{ ...good, eventId: "" }] })],
        ["unknown type", JSON.stringify({ events: [{ ...good, type: "delete" }] })],
        ["grade event without a grade", JSON.stringify({ events: [{ ...good, grade: undefined }] })],
        ["unknown grade", JSON.stringify({ events: [{ ...good, grade: "super" }] })],
        ["empty leaf id", JSON.stringify({ events: [{ ...good, leafId: "" }] })],
        ["time that is not a date", JSON.stringify({ events: [{ ...good, reviewedAt: "yesterday" }] })],
        ["asked that is not a boolean", JSON.stringify({ events: [{ ...good, asked: "yes" }] })],
        ["one bad event beside a good one", JSON.stringify({ events: [good, { ...good, eventId: "dev-2", grade: "super" }] })],
      ];
      for (const [name, body] of bad) {
        const res = await post(body);
        assert.equal(res.status, 400, name);
        assert.equal(typeof ((await res.json()) as { error: unknown }).error, "string", name);
      }
      assert.deepEqual(await log.readAll(), []);
    } finally {
      server.close();
    }
  });
});

test("POST /api/sync counts one question use for each new grade that was asked, and none for a repeat", async () => {
  await withTreeDir(async (root) => {
    const uses: string[] = [];
    const questions: QuestionDesk = { questionFor: async () => null, used: async (leafId) => void uses.push(leafId), flag: async () => true };
    const { server } = buildStack(root, { questions });
    try {
      await server.ready;
      const send = (events: object[]) =>
        fetch(new URL("/api/sync", server.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) });
      const base = { type: "grade", treeId: "t1", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" };
      const asked = { ...base, eventId: "dev-1", leafId: "ld-asked", asked: true };
      const plain = { ...base, eventId: "dev-2", leafId: "ld-plain", asked: false };
      const silent = { ...base, eventId: "dev-3", leafId: "ld-silent" };
      const marker = { eventId: "dev-4", type: "reset", treeId: "t1", leafId: "ld-reset", asked: true, reviewedAt: "2026-12-10T08:00:00.000Z" };
      assert.equal((await send([asked, plain, silent, marker])).status, 200);
      assert.deepEqual(uses, ["ld-asked"]);
      assert.equal((await send([asked])).status, 200);
      assert.deepEqual(uses, ["ld-asked"]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/sync still answers 200 and keeps the grade when the use count fails", async () => {
  await withTreeDir(async (root) => {
    const questions: QuestionDesk = { questionFor: async () => null, used: async () => Promise.reject(new Error("disk")), flag: async () => true };
    const { log, server } = buildStack(root, { questions });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/sync", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: [{ eventId: "dev-1", type: "grade", treeId: "t1", leafId: "ld-new", grade: "good", asked: true, reviewedAt: "2026-12-10T08:00:00.000Z" }] }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { accepted: ["dev-1"] });
      assert.equal((await log.readAll()).length, 1);
    } finally {
      server.close();
    }
  });
});

test("POST /api/grade with an unknown grade answers 400 and stores nothing", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/grade", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ treeId: "t1", leafId: "ld-new", grade: "super" }),
      });
      assert.equal(res.status, 400);
      assert.deepEqual(await log.readAll(), []);
    } finally {
      server.close();
    }
  });
});

test("POST /api/grade with a missing leaf answers 400", async () => {
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/grade", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ treeId: "t1", grade: "good" }),
      });
      assert.equal(res.status, 400);
      assert.deepEqual(await log.readAll(), []);
    } finally {
      server.close();
    }
  });
});

test("static files still serve beside the api", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(server.url);
      assert.equal(res.status, 200);
      assert.match(await res.text(), /Leafdeck/);
    } finally {
      server.close();
    }
  });
});

test("api answers are never cached", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/trees", server.url));
      assert.equal(res.headers.get("cache-control"), "no-cache");
    } finally {
      server.close();
    }
  });
});

async function postJson(base: string, path: string, body: unknown): Promise<Response> {
  return fetch(new URL(path, base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("POST /api/reset and /api/unreset append start-over markers", async () => {
  await withTreeDir(async (root) => {
    const { server, log } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await postJson(server.url, "/api/reset", { treeId: "t1", leafId: "ld-new" })).status, 200);
      assert.equal((await postJson(server.url, "/api/unreset", { treeId: "t1", leafId: "ld-new" })).status, 200);
      const markers = (await log.readAll()).map((entry) => ("marker" in entry ? entry.marker : "grade"));
      assert.deepEqual(markers, ["reset", "unreset"]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/reset with a missing leaf answers 400 and stores nothing", async () => {
  await withTreeDir(async (root) => {
    const { server, log } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await postJson(server.url, "/api/reset", { treeId: "t1" })).status, 400);
      assert.deepEqual(await log.readAll(), []);
    } finally {
      server.close();
    }
  });
});

test("GET /api/provider names the AI provider and model, and nothing else, even if the option holds more", async () => {
  await withTreeDir(async (root) => {
    const withKey = { provider: "claude" as const, model: "claude-haiku-5-5", apiKey: "sk-test-secret" };
    const { server } = buildStack(root, { ai: withKey });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/provider", server.url));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-cache");
      assert.deepEqual(await res.json(), { provider: "claude", model: "claude-haiku-5-5" });
    } finally {
      server.close();
    }
  });
});

test("GET /api/backup reports a recent snapshot as ok", async () => {
  await withTreeDir(async (root) => {
    const backup = new MemoryBackupStatus();
    await backup.record(new Date(Date.now() - 3_600_000));
    const { server } = buildStack(root, { backup });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/backup", server.url));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-cache");
      const body = (await res.json()) as { ok: boolean; ageHours: number };
      assert.equal(body.ok, true);
      assert.equal(body.ageHours, 1);
    } finally {
      server.close();
    }
  });
});

test("GET /api/backup reports no snapshot on record as not ok", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/backup", server.url));
      assert.deepEqual(await res.json(), { ok: false, lastAt: null, ageHours: null });
    } finally {
      server.close();
    }
  });
});

async function postEdit(path: string, editor: TreeEditor, body: unknown): Promise<{ status: number; json: unknown }> {
  let out: { status: number; json: unknown } | undefined;
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { editor });
    try {
      await server.ready;
      const res = await fetch(new URL(path, server.url), { method: "POST", body: JSON.stringify(body) });
      out = { status: res.status, json: await res.json() };
    } finally {
      server.close();
    }
  });
  return out ?? { status: 0, json: null };
}

test("POST /api/leaf adds a leaf and returns its id", async () => {
  const seen: unknown[] = [];
  const editor: TreeEditor = { ...idleEditor(), addLeaf: async (input) => (seen.push(input), { leafId: "ld-abc123" }), rewordLeaf: async () => undefined };
  const out = await postEdit("/api/leaf", editor, { treeId: "t1", parentId: "ld-p", body: "New leaf" });
  assert.deepEqual(out, { status: 200, json: { leafId: "ld-abc123" } });
  assert.deepEqual(seen, [{ treeId: "t1", parentId: "ld-p", body: "New leaf" }]);
});

test("POST /api/leaf without a parent adds at the top", async () => {
  const seen: unknown[] = [];
  const editor: TreeEditor = { ...idleEditor(), addLeaf: async (input) => (seen.push(input), { leafId: "ld-abc123" }), rewordLeaf: async () => undefined };
  await postEdit("/api/leaf", editor, { treeId: "t1", body: "Top" });
  assert.deepEqual(seen, [{ treeId: "t1", parentId: null, body: "Top" }]);
});

test("POST /api/reword rewords a leaf", async () => {
  const seen: unknown[] = [];
  const editor: TreeEditor = { ...idleEditor(), addLeaf: async () => ({ leafId: "x" }), rewordLeaf: async (input) => void seen.push(input) };
  const out = await postEdit("/api/reword", editor, { treeId: "t1", leafId: "ld-1", body: "Better" });
  assert.deepEqual(out, { status: 200, json: { ok: true } });
  assert.deepEqual(seen, [{ treeId: "t1", leafId: "ld-1", body: "Better" }]);
});

test("edit routes answer 400 for a bad body", async () => {
  assert.equal((await postEdit("/api/leaf", idleEditor(), { body: "no tree" })).status, 400);
  assert.equal((await postEdit("/api/leaf", idleEditor(), { treeId: "t1", body: 5 })).status, 400);
  assert.equal((await postEdit("/api/reword", idleEditor(), { treeId: "t1", body: "no leaf" })).status, 400);
});

test("edit failures map to 400, 404 and 409", async () => {
  for (const [kind, status] of [["invalid", 400], ["unknown", 404], ["conflict", 409]] as const) {
    const editor: TreeEditor = { ...idleEditor(), addLeaf: async () => { throw new VaultEditError(kind, `${kind} happened`); }, rewordLeaf: async () => undefined };
    const out = await postEdit("/api/leaf", editor, { treeId: "t1", body: "x" });
    assert.deepEqual(out, { status, json: { error: `${kind} happened` } });
  }
});

test("reading a tree or its queue stamps ids first, and a stamp failure does not block the read", async () => {
  const seen: string[] = [];
  const editor: TreeEditor = { ...idleEditor(), stampIds: async (treeId) => { seen.push(treeId); throw new VaultEditError("conflict", "busy"); } };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { editor });
    try {
      await server.ready;
      for (const path of ["/api/trees/t1", "/api/queue/t1"]) {
        assert.equal((await fetch(new URL(path, server.url))).status, 200);
      }
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, ["t1", "t1"]);
});

test("GET /api/question passes the card on and returns the question", async () => {
  const seen: unknown[] = [];
  const served = { type: "true-false" as const, question: "S", options: ["True", "False"], answer: 0 };
  const questions: QuestionDesk = { questionFor: async (input) => (seen.push(input), served), used: async () => undefined, flag: async () => true };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questions });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/question?treeId=t1&leafId=ld-new&stage=new", server.url));
      assert.deepEqual(await res.json(), { question: served });
      for (const bad of ["/api/question?treeId=t1&stage=new", "/api/question?treeId=t1&leafId=x&stage=huge"]) {
        assert.equal((await fetch(new URL(bad, server.url))).status, 400);
      }
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, [{ treeId: "t1", leafId: "ld-new", stage: "new" }]);
});

test("a grade counts a question use only when a question was asked, and a count failure keeps the grade", async () => {
  const counted: string[] = [];
  const questions: QuestionDesk = { questionFor: async () => null, flag: async () => true, used: async (leafId) => { counted.push(leafId); throw new Error("disk"); } };
  await withTreeDir(async (root) => {
    const { log, server } = buildStack(root, { questions });
    try {
      await server.ready;
      const post = (body: object) => fetch(new URL("/api/grade", server.url), { method: "POST", body: JSON.stringify(body) });
      assert.equal((await post({ treeId: "t1", leafId: "a", grade: "good" })).status, 200);
      assert.equal((await post({ treeId: "t1", leafId: "b", grade: "good", asked: true })).status, 200);
      assert.equal((await log.readAll()).length, 2);
    } finally {
      server.close();
    }
  });
  assert.deepEqual(counted, ["b"]);
});

test("POST /api/flag passes the leaf and the reason on", async () => {
  const seen: unknown[] = [];
  const questions: QuestionDesk = { questionFor: async () => null, used: async () => undefined, flag: async (leafId, reason) => (seen.push([leafId, reason]), true) };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questions });
    try {
      await server.ready;
      const post = (body: object) => fetch(new URL("/api/flag", server.url), { method: "POST", body: JSON.stringify(body) });
      assert.deepEqual(await (await post({ treeId: "t1", leafId: "ld-1", reason: "bad" })).json(), { ok: true });
      assert.equal((await post({ treeId: "t1", leafId: "ld-2" })).status, 200);
      assert.equal((await post({ treeId: "t1" })).status, 400);
      assert.equal((await post({ treeId: "t1", leafId: "ld-3", reason: 5 })).status, 400);
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, [["ld-1", "bad"], ["ld-2", ""]]);
});

test("GET /api/plan returns the queue with the waiting count, takes an extra count and rejects a bad one", async () => {
  await withTreeDir(async (root) => {
    const rowsMany = Array.from({ length: 12 }, (_, i) => ({ id: `ld-${i}`, parentId: null, body: `Leaf ${i}` }));
    const { server } = buildStack(root, { store: new MemoryVaultStore(rowsMany) });
    try {
      await server.ready;
      const get = async (path: string) => (await fetch(new URL(path, server.url)));
      const base = (await (await get("/api/plan/t1")).json()) as { leaves: unknown[]; waitingNew: number };
      assert.deepEqual([base.leaves.length, base.waitingNew], [10, 2]);
      const more = (await (await get("/api/plan/t1?extra=5")).json()) as { leaves: unknown[]; waitingNew: number };
      assert.deepEqual([more.leaves.length, more.waitingNew], [12, 0]);
      for (const bad of ["abc", "-1", "1.5", "9999"]) assert.equal((await get(`/api/plan/t1?extra=${bad}`)).status, 400);
    } finally {
      server.close();
    }
  });
});

test("GET /api/quiz asks for any shape; /api/question still asks for choice only", async () => {
  const seen: unknown[] = [];
  const served = { type: "why" as const, question: "Why?", options: [], answer: -1, reveal: "Because." };
  const questions: QuestionDesk = { questionFor: async (input) => (seen.push(input), served), used: async () => undefined, flag: async () => true };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questions });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/quiz?treeId=t1&leafId=ld-new&stage=learning", server.url));
      assert.deepEqual(await res.json(), { question: served });
      assert.equal((await fetch(new URL("/api/quiz?treeId=t1&stage=learning", server.url))).status, 400);
      await fetch(new URL("/api/question?treeId=t1&leafId=ld-new&stage=learning", server.url));
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, [
    { treeId: "t1", leafId: "ld-new", stage: "learning", shapes: "any" },
    { treeId: "t1", leafId: "ld-new", stage: "learning" },
  ]);
});

test("GET /api/trees/:id keeps its original row shape: no explanation, source, pictures or priming tag, so an old page sees what it always saw", async () => {
  const store = new MemoryVaultStore([
    { id: "ld-a", parentId: null, body: "JavaScript", primingTag: "off" },
    { id: "ld-b", parentId: "ld-a", body: "const is fixed", yieldTag: "high", explanation: "A binding stays.", source: "JavaScript notes", pictures: [{ name: "binding.png", alt: "" }] },
  ]);
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { store });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/trees/t1", server.url));
      assert.deepEqual(await res.json(), {
        treeId: "t1",
        name: "t1",
        leaves: [
          { id: "ld-a", parentId: null, body: "JavaScript" },
          { id: "ld-b", parentId: "ld-a", body: "const is fixed", yieldTag: "high" },
        ],
      });
      const queue = (await (await fetch(new URL("/api/queue/t1", server.url))).json()) as Array<Record<string, unknown>>;
      assert.deepEqual(Object.keys(queue[0] ?? {}).sort(), ["body", "breadcrumb", "leafId", "reason", "stage"]);
    } finally {
      server.close();
    }
  });
});

test("GET /api/primer returns the priming and the explanation of a leaf; priming is asked first so a new text is also the explanation", async () => {
  const order: string[] = [];
  const priming: PrimingDesk = {
    primingFor: async (input) => (order.push(`priming ${input.treeId} ${input.leafId}`), { text: "Context.", source: "app" }),
    explanationFor: async (input) => (order.push(`explanation ${input.treeId} ${input.leafId}`), { text: "Context.", source: "app" }),
    shown: async () => undefined,
    flag: async () => false,
  };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { priming });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/primer?treeId=t1&leafId=ld-new", server.url));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { priming: { text: "Context.", source: "app" }, explanation: { text: "Context.", source: "app" }, pictures: [] });
    } finally {
      server.close();
    }
  });
  assert.deepEqual(order, ["priming t1 ld-new", "explanation t1 ld-new"]);
});

test("GET /api/primer answers null for both when there is nothing, 400 without ids, 404 for an unknown tree", async () => {
  const priming: PrimingDesk = {
    primingFor: async (input) => (input.treeId === "t1" ? null : Promise.reject(new Error(`unknown tree: ${input.treeId}`))),
    explanationFor: async () => null,
    shown: async () => undefined,
    flag: async () => false,
  };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { priming });
    try {
      await server.ready;
      assert.deepEqual(await (await fetch(new URL("/api/primer?treeId=t1&leafId=ld-new", server.url))).json(), { priming: null, explanation: null, pictures: [] });
      assert.equal((await fetch(new URL("/api/primer?treeId=t1", server.url))).status, 400);
      assert.equal((await fetch(new URL("/api/primer?leafId=ld-new", server.url))).status, 400);
      assert.equal((await fetch(new URL("/api/primer?treeId=nope&leafId=ld-new", server.url))).status, 404);
    } finally {
      server.close();
    }
  });
});

test("POST /api/primed records the showing; a missing leaf answers 400 and records nothing", async () => {
  const seen: string[] = [];
  const priming: PrimingDesk = { primingFor: async () => null, explanationFor: async () => null, shown: async (leafId) => void seen.push(leafId), flag: async () => false };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { priming });
    try {
      await server.ready;
      const ok = await postJson(server.url.toString(), "/api/primed", { treeId: "t1", leafId: "ld-new" });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true });
      assert.equal((await postJson(server.url.toString(), "/api/primed", { treeId: "t1" })).status, 400);
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, ["ld-new"]);
});

test("POST /api/flag-priming passes the leaf and reason on and says whether text was deleted; failures keep their status", async () => {
  const seen: unknown[] = [];
  let outcome: boolean | Error = true;
  const priming: PrimingDesk = {
    primingFor: async () => null,
    explanationFor: async () => null,
    shown: async () => undefined,
    flag: async (input) => (seen.push(input), outcome instanceof Error ? Promise.reject(outcome) : outcome),
  };
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { priming });
    try {
      await server.ready;
      const url = server.url.toString();
      const yes = await postJson(url, "/api/flag-priming", { treeId: "t1", leafId: "ld-new", reason: "too vague" });
      assert.deepEqual(await yes.json(), { ok: true, flagged: true });
      outcome = false;
      assert.deepEqual(await (await postJson(url, "/api/flag-priming", { treeId: "t1", leafId: "ld-new" })).json(), { ok: true, flagged: false });
      outcome = new VaultEditError("conflict", "busy");
      assert.equal((await postJson(url, "/api/flag-priming", { treeId: "t1", leafId: "ld-new" })).status, 409);
      assert.equal((await postJson(url, "/api/flag-priming", { treeId: "t1" })).status, 400);
      assert.equal((await postJson(url, "/api/flag-priming", { treeId: "t1", leafId: "ld-new", reason: 5 })).status, 400);
    } finally {
      server.close();
    }
  });
  assert.deepEqual(seen, [
    { treeId: "t1", leafId: "ld-new", reason: "too vague" },
    { treeId: "t1", leafId: "ld-new", reason: "" },
    { treeId: "t1", leafId: "ld-new", reason: "" },
  ]);
});

/** Notes and extraction fakes: they record what the server asked. */
function extractionParts(extract: ExtractionDesk["extract"] = async (noteId) => ({ noteId, title: "T", proposals: [], dropped: 0, hidden: 0, truncated: false })) {
  const queries: string[] = [];
  const extracted: string[] = [];
  const rejected: Array<{ noteId: string; proposalIds: readonly string[] }> = [];
  const notes: NotesDesk = {
    async listNotes(query) {
      queries.push(query ?? "");
      return [{ noteId: "Projects/Decorators.md", title: "Decorators" }];
    },
  };
  const extraction: ExtractionDesk = {
    async extract(noteId) {
      extracted.push(noteId);
      return extract(noteId);
    },
    async reject(noteId, proposalIds) {
      rejected.push({ noteId, proposalIds });
    },
  };
  return { queries, extracted, rejected, notes, extraction };
}

test("GET /api/notes lists notes and passes the query on", async () => {
  await withTreeDir(async (root) => {
    const parts = extractionParts();
    const { server } = buildStack(root, parts);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/notes?q=dec", server.url));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { notes: [{ noteId: "Projects/Decorators.md", title: "Decorators" }] });
      assert.deepEqual(parts.queries, ["dec"]);
    } finally {
      server.close();
    }
  });
});

test("the notes and extract paths answer 501 when notes are not set up", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/notes", server.url))).status, 501);
      assert.equal((await postJson(server.url, "/api/extract", { noteId: "a.md" })).status, 501);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract gives ids to every tree first, then returns the proposals", async () => {
  await withTreeDir(async (root) => {
    const order: string[] = [];
    const editor: TreeEditor = { ...idleEditor(), stampIds: async (treeId) => (order.push(`stamp ${treeId}`), 0) };
    const parts = extractionParts(async (noteId) => {
      order.push("extract");
      return { noteId, title: "Decorators", proposals: [], dropped: 2, hidden: 1, truncated: false };
    });
    const { server } = buildStack(root, { ...parts, editor });
    try {
      await server.ready;
      const res = await postJson(server.url, "/api/extract", { noteId: "Projects/Decorators.md" });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { noteId: "Projects/Decorators.md", title: "Decorators", proposals: [], dropped: 2, hidden: 1, truncated: false });
      assert.deepEqual(order, ["stamp t1", "extract"]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract without a note id answers 400 and asks no model", async () => {
  await withTreeDir(async (root) => {
    const parts = extractionParts();
    const { server } = buildStack(root, parts);
    try {
      await server.ready;
      for (const body of [{}, { noteId: "" }, { noteId: 5 }]) assert.equal((await postJson(server.url, "/api/extract", body)).status, 400);
      assert.deepEqual(parts.extracted, []);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract keeps the meaning of each failure: bad note 400, missing note 404, model 502, other 500", async () => {
  await withTreeDir(async (root) => {
    const failures: [Error, number][] = [
      [new NoteError("invalid", "bad id"), 400],
      [new NoteError("unknown", "no note"), 404],
      [new ExtractionError("the model call failed: down"), 502],
      [new Error("boom"), 500],
    ];
    for (const [error, status] of failures) {
      const { server } = buildStack(root, extractionParts(async () => Promise.reject(error)));
      try {
        await server.ready;
        const res = await postJson(server.url, "/api/extract", { noteId: "a.md" });
        assert.equal(res.status, status);
        assert.equal(((await res.json()) as { error: string }).error, error.message);
      } finally {
        server.close();
      }
    }
  });
});

/** An apply fake that records the calls and gives each item an ok result. */
function applyParts(run?: ApplyDesk["apply"]) {
  const calls: Array<{ noteId: string; items: unknown }> = [];
  const apply: ApplyDesk = {
    async apply(noteId, items) {
      calls.push({ noteId, items });
      return run === undefined ? items.map((_, at) => ({ ok: true as const, leafId: `ld-${at}`, replaced: false })) : run(noteId, items);
    },
  };
  return { calls, apply };
}

const APPLY_ITEM = { treeId: "t1", parentId: "ld-a", branches: ["Syntax"], body: "The at sign is sugar", explanation: "It means f = log(f).", replaceLeafId: null, proposalId: null };

test("POST /api/extract/apply writes the items and returns one result each", async () => {
  await withTreeDir(async (root) => {
    const parts = applyParts();
    const { server } = buildStack(root, { ...extractionParts(), ...parts });
    try {
      await server.ready;
      const res = await postJson(server.url, "/api/extract/apply", { noteId: "Projects/Decorators.md", items: [APPLY_ITEM, { ...APPLY_ITEM, replaceLeafId: "ld-b" }] });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { results: [{ ok: true, leafId: "ld-0", replaced: false }, { ok: true, leafId: "ld-1", replaced: false }] });
      assert.equal(parts.calls[0]?.noteId, "Projects/Decorators.md");
      assert.deepEqual(parts.calls[0]?.items, [APPLY_ITEM, { ...APPLY_ITEM, replaceLeafId: "ld-b" }]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/apply fills the optional fields: no parent, no branches, no explanation, no replace", async () => {
  await withTreeDir(async (root) => {
    const parts = applyParts();
    const { server } = buildStack(root, { ...extractionParts(), ...parts });
    try {
      await server.ready;
      await postJson(server.url, "/api/extract/apply", { noteId: "a.md", items: [{ treeId: "t1", body: "A fact" }] });
      assert.deepEqual(parts.calls[0]?.items, [{ treeId: "t1", parentId: null, branches: [], body: "A fact", explanation: "", replaceLeafId: null, proposalId: null }]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/apply refuses a bad body with 400 and writes nothing", async () => {
  await withTreeDir(async (root) => {
    const parts = applyParts();
    const { server } = buildStack(root, { ...extractionParts(), ...parts });
    try {
      await server.ready;
      const bad: unknown[] = [
        {},
        { noteId: "", items: [APPLY_ITEM] },
        { noteId: "a.md" },
        { noteId: "a.md", items: [] },
        { noteId: "a.md", items: "x" },
        { noteId: "a.md", items: Array.from({ length: 101 }, () => APPLY_ITEM) },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, body: undefined }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, treeId: "" }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, parentId: 5 }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, branches: "Syntax" }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, branches: [1] }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, explanation: 3 }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, replaceLeafId: 3 }] },
        { noteId: "a.md", items: [{ ...APPLY_ITEM, proposalId: 3 }] },
        { noteId: "a.md", items: ["x"] },
      ];
      for (const body of bad) assert.equal((await postJson(server.url, "/api/extract/apply", body)).status, 400, JSON.stringify(body));
      assert.deepEqual(parts.calls, []);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/apply keeps the meaning of a bad note: 404", async () => {
  await withTreeDir(async (root) => {
    const parts = applyParts(async () => Promise.reject(new NoteError("unknown", "no note")));
    const { server } = buildStack(root, { ...extractionParts(), ...parts });
    try {
      await server.ready;
      assert.equal((await postJson(server.url, "/api/extract/apply", { noteId: "a.md", items: [APPLY_ITEM] })).status, 404);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/apply answers 501 when notes are not set up", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await postJson(server.url, "/api/extract/apply", { noteId: "a.md", items: [APPLY_ITEM] })).status, 501);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/apply passes the proposal id on", async () => {
  await withTreeDir(async (root) => {
    const parts = applyParts();
    const { server } = buildStack(root, { ...extractionParts(), ...parts });
    try {
      await server.ready;
      await postJson(server.url, "/api/extract/apply", { noteId: "a.md", items: [{ ...APPLY_ITEM, proposalId: "0123456789abcdef" }] });
      assert.deepEqual(parts.calls[0]?.items, [{ ...APPLY_ITEM, proposalId: "0123456789abcdef" }]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/reject records the proposal ids for the note", async () => {
  await withTreeDir(async (root) => {
    const parts = extractionParts();
    const { server } = buildStack(root, parts);
    try {
      await server.ready;
      const res = await postJson(server.url, "/api/extract/reject", { noteId: "a.md", proposalIds: ["p1", "p2"] });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
      assert.deepEqual(parts.rejected, [{ noteId: "a.md", proposalIds: ["p1", "p2"] }]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/reject refuses a bad body with 400 and records nothing", async () => {
  await withTreeDir(async (root) => {
    const parts = extractionParts();
    const { server } = buildStack(root, parts);
    try {
      await server.ready;
      const bad: unknown[] = [{}, { noteId: "", proposalIds: ["p"] }, { noteId: "a.md" }, { noteId: "a.md", proposalIds: [] }, { noteId: "a.md", proposalIds: "p" }, { noteId: "a.md", proposalIds: [""] }, { noteId: "a.md", proposalIds: [4] }, { noteId: "a.md", proposalIds: Array.from({ length: 201 }, (_, i) => `p${i}`) }];
      for (const body of bad) assert.equal((await postJson(server.url, "/api/extract/reject", body)).status, 400, JSON.stringify(body));
      assert.deepEqual(parts.rejected, []);
    } finally {
      server.close();
    }
  });
});

test("POST /api/extract/reject answers 501 when notes are not set up", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await postJson(server.url, "/api/extract/reject", { noteId: "a.md", proposalIds: ["p"] })).status, 501);
    } finally {
      server.close();
    }
  });
});

/** A picture desk that serves the names in the map, and fails the others as the map says. */
function picturesOf(files: Record<string, { mime: string; bytes: string } | PictureError>): PictureDesk {
  return {
    get: async (name) => {
      const hit = files[name];
      if (hit === undefined) throw new PictureError("not-found", `no picture "${name}"`);
      if (hit instanceof PictureError) throw hit;
      return { bytes: new TextEncoder().encode(hit.bytes), mime: hit.mime, path: name };
    },
  };
}

test("GET /api/picture/<name> serves the picture with its type; a name with a folder travels encoded", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { pictures: picturesOf({ "98 Attachments/scope.png": { mime: "image/png", bytes: "PNGDATA" } }) });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/picture/98%20Attachments%2Fscope.png", server.url));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "image/png");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("cache-control"), "private, no-cache");
      assert.equal(await res.text(), "PNGDATA");
    } finally {
      server.close();
    }
  });
});

test("an svg picture is served with a policy that blocks scripts", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { pictures: picturesOf({ "a.svg": { mime: "image/svg+xml", bytes: "<svg/>" } }) });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/picture/a.svg", server.url));
      assert.equal(res.headers.get("content-type"), "image/svg+xml");
      assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
      assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/);
    } finally {
      server.close();
    }
  });
});

test("a picture that cannot be served answers with a status and a kind: 404, 503, 413, 422", async () => {
  const pictures = picturesOf({ "cloud.png": new PictureError("not-ready", "not downloaded"), "huge.png": new PictureError("too-large", "too big"), "bad.png": new PictureError("bad-file", "not a picture") });
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { pictures });
    try {
      await server.ready;
      const seen: Array<[number, unknown]> = [];
      for (const name of ["missing.png", "cloud.png", "huge.png", "bad.png"]) {
        const res = await fetch(new URL(`/api/picture/${name}`, server.url));
        seen.push([res.status, ((await res.json()) as { kind: string }).kind]);
      }
      assert.deepEqual(seen, [[404, "not-found"], [503, "not-ready"], [413, "too-large"], [422, "bad-file"]]);
    } finally {
      server.close();
    }
  });
});

test("the picture path answers 501 without a vault folder, and 404 for an empty or broken name", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/picture/a.png", server.url))).status, 501);
    } finally {
      server.close();
    }
  });
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { pictures: picturesOf({}) });
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/picture/", server.url))).status, 404);
      assert.equal((await fetch(new URL("/api/picture/%E0%A4%A", server.url))).status, 404);
    } finally {
      server.close();
    }
  });
});

test("the primer and the batch list the pictures of a leaf next to its explanation", async () => {
  const store = new MemoryVaultStore([{ id: "ld-new", parentId: null, body: "Closures", pictures: [{ name: "98 Attachments/scope.png", alt: "Scope chain" }] }]);
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { store, catalog: new PictureCatalog({ store }) });
    try {
      await server.ready;
      const links = [{ name: "98 Attachments/scope.png", url: "/api/picture/98%20Attachments%2Fscope.png", alt: "Scope chain" }];
      const primer = (await (await fetch(new URL("/api/primer?treeId=t1&leafId=ld-new", server.url))).json()) as { pictures: unknown };
      assert.deepEqual(primer.pictures, links);
      const batch = (await (await fetch(new URL("/api/batch", server.url))).json()) as { leaves: Array<{ pictures: unknown }> };
      assert.deepEqual(batch.leaves[0]?.pictures, links);
    } finally {
      server.close();
    }
  });
});

/** A stack whose settings desk and queue share one store, as in the real app. */
function settingsStack(root: string, rows: ReadonlyArray<{ id: string; body: string }> = []) {
  const settingsStore = new MemorySettingsStore();
  const source = new StoredSettingsSource(settingsStore, {});
  const store = rows.length === 0 ? undefined : new MemoryVaultStore(rows.map((row) => ({ id: row.id, parentId: null, body: row.body })));
  return { settingsStore, ...buildStack(root, { settings: new SettingsService({ store: settingsStore, source }), queueSettings: source, ...(store === undefined ? {} : { store }) }) };
}

async function putJson(base: string, path: string, body: unknown): Promise<Response> {
  return fetch(new URL(path, base), { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) });
}

test("GET /api/settings answers each study setting with value, default, source and limits", async () => {
  await withTreeDir(async (root) => {
    const { server } = settingsStack(root);
    try {
      await server.ready;
      const res = await fetch(new URL("/api/settings", server.url));
      assert.equal(res.status, 200);
      const body = (await res.json()) as { settings: Record<string, unknown> };
      assert.deepEqual(Object.keys(body.settings), ["newPerDay", "retentionLow", "retentionMedium", "retentionHigh", "maxIntervalDays", "primingEnabled", "primingDays"]);
      assert.deepEqual(body.settings["retentionHigh"], { value: 93, default: 93, fallback: 93, source: "default", kind: "percent", min: 70, max: 99 });
    } finally {
      server.close();
    }
  });
});

test("PUT /api/settings saves, answers with the new settings, and a later GET shows them", async () => {
  await withTreeDir(async (root) => {
    const { server, settingsStore } = settingsStack(root);
    try {
      await server.ready;
      const put = await putJson(server.url, "/api/settings", { retentionHigh: 95, primingEnabled: false });
      assert.equal(put.status, 200);
      const saved = (await put.json()) as { settings: Record<string, { value: unknown; source: string }> };
      assert.deepEqual([saved.settings["retentionHigh"]?.value, saved.settings["retentionHigh"]?.source], [95, "saved"]);
      const got = (await (await fetch(new URL("/api/settings", server.url))).json()) as typeof saved;
      assert.equal(got.settings["primingEnabled"]?.value, false);
      assert.deepEqual(await settingsStore.readAll(), { retentionHigh: 95, primingEnabled: false });
      const reset = (await (await putJson(server.url, "/api/settings", { retentionHigh: null })).json()) as typeof saved;
      assert.deepEqual([reset.settings["retentionHigh"]?.value, reset.settings["retentionHigh"]?.source], [93, "default"]);
    } finally {
      server.close();
    }
  });
});

test("PUT /api/settings with a bad field answers 400 with a message per field, and saves nothing", async () => {
  await withTreeDir(async (root) => {
    const { server, settingsStore } = settingsStack(root);
    try {
      await server.ready;
      const res = await putJson(server.url, "/api/settings", { newPerDay: 5, retentionLow: 12, bogus: 1 });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string; errors: Record<string, string> };
      assert.equal(typeof body.error, "string");
      assert.deepEqual(Object.keys(body.errors).sort(), ["bogus", "retentionLow"]);
      assert.deepEqual(await settingsStore.readAll(), {});
    } finally {
      server.close();
    }
  });
});

test("PUT /api/settings with a body that is not a JSON object answers 400", async () => {
  await withTreeDir(async (root) => {
    const { server } = settingsStack(root);
    try {
      await server.ready;
      for (const body of ["not json", "[1,2]", "7"]) {
        const res = await putJson(server.url, "/api/settings", body);
        assert.equal(res.status, 400, body);
        assert.equal(typeof ((await res.json()) as { error: string }).error, "string");
      }
    } finally {
      server.close();
    }
  });
});

test("the settings paths answer 501 when no settings are set up", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/settings", server.url))).status, 501);
      assert.equal((await putJson(server.url, "/api/settings", {})).status, 501);
    } finally {
      server.close();
    }
  });
});

test("a saved new-leaves-a-day number changes the very next queue answer", async () => {
  await withTreeDir(async (root) => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `ld-fresh${i}`, body: `Fresh ${i}` }));
    const { server } = settingsStack(root, rows);
    try {
      await server.ready;
      const count = async () => ((await (await fetch(new URL("/api/queue/t1", server.url))).json()) as unknown[]).length;
      assert.equal(await count(), 5);
      assert.equal((await putJson(server.url, "/api/settings", { newPerDay: 2 })).status, 200);
      assert.equal(await count(), 2);
      assert.equal((await putJson(server.url, "/api/settings", { newPerDay: null })).status, 200);
      assert.equal(await count(), 5);
    } finally {
      server.close();
    }
  });
});

const TYPES_ANSWER: TypesScreen = {
  builtIn: ["recall", "true-or-false", "multiple-choice", "why", "case"],
  types: [{ name: "patient-case", shape: "reveal", stage: "solid", default: false, instruction: "Write a vignette." }],
  problems: ['"Broken": shape must be reveal or choice'],
  noteFound: true,
};

test("GET /api/question-types answers the types, the problems and the built-in names", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questionTypes: { read: async () => TYPES_ANSWER } });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/question-types", server.url));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), TYPES_ANSWER);
    } finally {
      server.close();
    }
  });
});

test("GET /api/question-types answers 501 when no types source is set up", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root);
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/question-types", server.url))).status, 501);
    } finally {
      server.close();
    }
  });
});

test("GET /api/question-types with a missing note answers noteFound false", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questionTypes: { read: async () => ({ builtIn: [], types: [], problems: [], noteFound: false }) } });
    try {
      await server.ready;
      const body = (await (await fetch(new URL("/api/question-types", server.url))).json()) as { noteFound: boolean; types: unknown[] };
      assert.equal(body.noteFound, false);
      assert.deepEqual(body.types, []);
    } finally {
      server.close();
    }
  });
});

test("the question types path is read-only: a PUT is not an endpoint", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { questionTypes: { read: async () => TYPES_ANSWER } });
    try {
      await server.ready;
      assert.equal((await fetch(new URL("/api/question-types", server.url), { method: "PUT", body: "{}" })).status, 404);
    } finally {
      server.close();
    }
  });
});

const PREVIEW_ANSWER = { sooner: 2, later: 1, same: 5, dueNow: { before: 3, after: 4 } };

test("POST /api/settings/preview answers the counts and passes the change on", async () => {
  await withTreeDir(async (root) => {
    const seen: unknown[] = [];
    const { server } = buildStack(root, { settingsPreview: { preview: async (change) => (seen.push(change), { ok: true as const, preview: PREVIEW_ANSWER }) } });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/settings/preview", server.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ retentionHigh: 94 }) });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), PREVIEW_ANSWER);
      assert.deepEqual(seen, [{ retentionHigh: 94 }]);
    } finally {
      server.close();
    }
  });
});

test("POST /api/settings/preview answers 400 with a message per field for a bad change", async () => {
  await withTreeDir(async (root) => {
    const { server } = buildStack(root, { settingsPreview: { preview: async () => ({ ok: false as const, errors: { retentionHigh: "too high" } }) } });
    try {
      await server.ready;
      const res = await fetch(new URL("/api/settings/preview", server.url), { method: "POST", body: "{}" });
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "settings not previewed", errors: { retentionHigh: "too high" } });
    } finally {
      server.close();
    }
  });
});

test("POST /api/settings/preview answers 400 for a body that is not an object and 501 without a preview desk", async () => {
  await withTreeDir(async (root) => {
    const withDesk = buildStack(root, { settingsPreview: { preview: async () => ({ ok: true as const, preview: PREVIEW_ANSWER }) } });
    try {
      await withDesk.server.ready;
      assert.equal((await fetch(new URL("/api/settings/preview", withDesk.server.url), { method: "POST", body: "[1]" })).status, 400);
    } finally {
      withDesk.server.close();
    }
    const without = buildStack(root);
    try {
      await without.server.ready;
      assert.equal((await fetch(new URL("/api/settings/preview", without.server.url), { method: "POST", body: "{}" })).status, 501);
      assert.equal((await fetch(new URL("/api/settings/preview", without.server.url))).status, 404);
    } finally {
      without.server.close();
    }
  });
});

