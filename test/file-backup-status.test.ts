import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileBackupStatus } from "../src/adapters/files/file-backup-status.ts";

async function tempPath(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), "leafdeck-status-")), "last-snapshot");
}

test("a fresh store has no snapshot on record", async () => {
  assert.equal(await new FileBackupStatus({ path: await tempPath() }).lastSuccess(), null);
});

test("a recorded success reads back, also from a new instance", async () => {
  const path = await tempPath();
  await new FileBackupStatus({ path }).record(new Date("2026-12-10T12:30:00Z"));
  assert.deepEqual(await new FileBackupStatus({ path }).lastSuccess(), new Date("2026-12-10T12:30:00Z"));
});

test("a later record replaces the earlier one", async () => {
  const status = new FileBackupStatus({ path: await tempPath() });
  await status.record(new Date("2026-12-10T10:00:00Z"));
  await status.record(new Date("2026-12-10T11:00:00Z"));
  assert.deepEqual(await status.lastSuccess(), new Date("2026-12-10T11:00:00Z"));
});

test("a damaged file counts as no snapshot on record", async () => {
  const path = await tempPath();
  await writeFile(path, "garbage", "utf8");
  assert.equal(await new FileBackupStatus({ path }).lastSuccess(), null);
});
