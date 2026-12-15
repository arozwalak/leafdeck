import assert from "node:assert/strict";
import { test } from "node:test";

import { SnapshotJob, expiredSnapshots } from "../src/core/snapshot-job.ts";
import { MemoryBackupStatus } from "../src/adapters/memory/memory-backup-status.ts";
import type { SnapshotFile, SnapshotSource, SnapshotTarget } from "../src/ports/snapshot.ts";

const NOW = new Date("2026-12-10T12:30:00Z");
const name = (iso: string) => `review-log-${iso.replace(/[-:]/g, "").replace(/\.\d+/, "")}.db`;

test("snapshots from the last 48 hours are all kept", () => {
  const names = ["2026-12-10T11:00:00Z", "2026-12-10T05:00:00Z", "2026-12-09T05:00:00Z", "2026-12-08T13:00:00Z"].map(name);
  assert.deepEqual(expiredSnapshots(names, NOW), []);
});

test("older than 48 hours keeps only the newest snapshot of each day", () => {
  const names = ["2026-12-05T01:00:00Z", "2026-12-05T09:00:00Z", "2026-12-05T23:00:00Z", "2026-12-06T02:00:00Z"].map(name);
  assert.deepEqual(expiredSnapshots(names, NOW).sort(), [name("2026-12-05T01:00:00Z"), name("2026-12-05T09:00:00Z")]);
});

test("snapshots older than 30 days all expire", () => {
  const names = ["2026-11-01T23:00:00Z", "2026-11-09T23:00:00Z", "2026-11-12T23:00:00Z"].map(name);
  assert.deepEqual(expiredSnapshots(names, NOW).sort(), [name("2026-11-01T23:00:00Z"), name("2026-11-09T23:00:00Z")]);
});

test("files that do not match the snapshot pattern are never expired", () => {
  assert.deepEqual(expiredSnapshots(["notes.txt", "review-log-final.db", name("2026-10-01T00:00:00Z")], NOW), [name("2026-10-01T00:00:00Z")]);
});

/** Fakes that record what the job does. */
function fakes(options: { putFails?: boolean; existing?: string[] } = {}) {
  const calls: string[] = [];
  const stored = new Set(options.existing ?? []);
  const source: SnapshotSource = {
    async create(): Promise<SnapshotFile> {
      calls.push("create");
      return { path: "/tmp/copy.db", release: async () => void calls.push("release") };
    },
  };
  const target: SnapshotTarget = {
    async put(path, snapshotName) {
      calls.push(`put ${path} ${snapshotName}`);
      if (options.putFails) throw new Error("ssh down");
      stored.add(snapshotName);
    },
    async list() {
      return [...stored];
    },
    async remove(names) {
      calls.push(`remove ${[...names].join(",")}`);
      for (const entry of names) stored.delete(entry);
    },
  };
  return { calls, stored, source, target };
}

test("a run uploads a timestamped copy, then releases the temp file", async () => {
  const { calls, source, target } = fakes();
  const result = await new SnapshotJob(source, target, new MemoryBackupStatus()).run(NOW);
  assert.equal(result.name, "review-log-20261210T123000Z.db");
  assert.deepEqual(calls, ["create", "put /tmp/copy.db review-log-20261210T123000Z.db", "release"]);
});

test("a run prunes expired snapshots after a good upload", async () => {
  const old = name("2026-10-01T00:00:00Z");
  const { calls, stored, source, target } = fakes({ existing: [old] });
  const result = await new SnapshotJob(source, target, new MemoryBackupStatus()).run(NOW);
  assert.deepEqual(result.removed, [old]);
  assert.ok(calls.includes(`remove ${old}`));
  assert.equal(stored.has(old), false);
});

test("a failed upload releases the temp file, prunes nothing and reports the error", async () => {
  const old = name("2026-10-01T00:00:00Z");
  const { calls, stored, source, target } = fakes({ putFails: true, existing: [old] });
  await assert.rejects(() => new SnapshotJob(source, target, new MemoryBackupStatus()).run(NOW), /ssh down/);
  assert.ok(calls.includes("release"));
  assert.equal(calls.some((call) => call.startsWith("remove")), false);
  assert.equal(stored.has(old), true);
});

test("a good run records its time as the last success", async () => {
  const { source, target } = fakes();
  const status = new MemoryBackupStatus();
  await new SnapshotJob(source, target, status).run(NOW);
  assert.deepEqual(await status.lastSuccess(), NOW);
});

test("a failed run leaves the last success unchanged", async () => {
  const { source, target } = fakes({ putFails: true });
  const status = new MemoryBackupStatus();
  const before = new Date("2026-12-10T10:30:00Z");
  await status.record(before);
  await assert.rejects(() => new SnapshotJob(source, target, status).run(NOW), /ssh down/);
  assert.deepEqual(await status.lastSuccess(), before);
});
