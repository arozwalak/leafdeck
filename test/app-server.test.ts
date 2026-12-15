import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startAppServer, type PrimingDesk, type QuestionDesk } from "../src/core/app-server.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";
import { ReviewQueue } from "../src/core/review-queue.ts";
import { MemoryBackupStatus } from "../src/adapters/memory/memory-backup-status.ts";
import { VaultEditError, type TreeEditor } from "../src/ports/tree-editor.ts";
import type { VaultStore } from "../src/ports/vault-store.ts";

/** One tree, one identified leaf, one fresh branch row without an id. */
function twoRowStore(): VaultStore {
  return new MemoryVaultStore([
    { id: "ld-new", parentId: null, body: "Bipolar disorder" },
    { id: null, parentId: null, body: "Unidentified branch" },
  ]);
}

/** Builds the full wiring around one temp content root. */
function buildStack(root: string, parts?: { log?: MemoryReviewLog; store?: VaultStore; backup?: MemoryBackupStatus; editor?: TreeEditor; questions?: QuestionDesk; priming?: PrimingDesk; ai?: { provider: "ollama" | "claude"; model: string } }) {
  const log = parts?.log ?? new MemoryReviewLog();
  const store = parts?.store ?? twoRowStore();
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const backup = parts?.backup ?? new MemoryBackupStatus();
  const editor = parts?.editor ?? idleEditor();
  const questions = parts?.questions ?? { questionFor: async () => null, used: async () => undefined, flag: async () => true };
  const priming = parts?.priming ?? { primingFor: async () => null, explanationFor: async () => null, shown: async () => undefined, flag: async () => false };
  return { log, server: startAppServer({ root, port: 0, store, queue, log, backup, editor, questions, priming, ai: parts?.ai ?? { provider: "ollama", model: "test-model" } }) };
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

test("GET /api/trees/:id keeps its original row shape: no explanation or priming tag, so an old page sees what it always saw", async () => {
  const store = new MemoryVaultStore([
    { id: "ld-a", parentId: null, body: "JavaScript", primingTag: "off" },
    { id: "ld-b", parentId: "ld-a", body: "const is fixed", yieldTag: "high", explanation: "A binding stays." },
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
      assert.deepEqual(await res.json(), { priming: { text: "Context.", source: "app" }, explanation: { text: "Context.", source: "app" } });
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
      assert.deepEqual(await (await fetch(new URL("/api/primer?treeId=t1&leafId=ld-new", server.url))).json(), { priming: null, explanation: null });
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
