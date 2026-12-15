import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAIN = new URL("../src/snapshot-main.ts", import.meta.url).pathname;

/**
 * Runs the backup job with only the given settings. PATH holds an empty folder, so no `ssh`
 * exists and nothing can reach a real host; the database is a temp file.
 */
async function runJob(env: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-snap-"));
  const empty = join(dir, "no-binaries");
  await mkdir(empty);
  const child = spawn(process.execPath, [MAIN], { env: { PATH: empty, HOME: dir, LEAFDECK_DB: join(dir, "db.sqlite"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  const code = await new Promise<number | null>((done) => child.on("exit", done));
  return { code, stderr };
}

test("with no backup target set the job refuses and says what to set", async () => {
  const run = await runJob({});
  assert.equal(run.code, 1);
  assert.match(run.stderr, /What: LEAFDECK_SNAPSHOT_HOST is not set/);
  assert.match(run.stderr, /Fix:/);
});

test("with a target set the job goes on to run (here it fails at the missing ssh, not at the settings)", async () => {
  const run = await runJob({ LEAFDECK_SNAPSHOT_HOST: "backup-box", LEAFDECK_SNAPSHOT_DIR: "/srv/leafdeck" });
  assert.equal(run.code, 1);
  assert.match(run.stderr, /snapshot FAILED/);
  assert.doesNotMatch(run.stderr, /cannot start/);
});
