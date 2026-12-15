import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SshSnapshotTarget, type CommandRunner } from "../src/adapters/ssh/ssh-snapshot-target.ts";

// A placeholder sum for runners that never get verified.
const GOOD_SUM = "dc0b1ff2c0b0b3e1ee1f5be6bd78b1ee8d1b7b5be1f45fcd3ec1e01cdbbd16bf";

async function localFile(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-ssh-")), "copy.db");
  await writeFile(path, "snapshot-bytes");
  return path;
}

/** A runner that records commands and answers sha256sum with the given sum. */
function runner(remoteSum: string) {
  const calls: string[] = [];
  const run: CommandRunner = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    if (line.includes("sha256sum")) return `${remoteSum}  /x\n`;
    if (line.includes("ls -1")) return "review-log-20261210T123000Z.db\nnotes.txt\n";
    return "";
  };
  return { calls, run };
}

const OPTIONS = { host: "backup-box", dir: "/srv/backups/leafdeck" };

test("put uploads, verifies the checksum, then promotes the file", async () => {
  const { calls, run } = runner(await sumOfFixture());
  await new SshSnapshotTarget(OPTIONS, run).put(await localFile(), "review-log-20261210T123000Z.db");
  const kinds = calls.map((call) => (call.startsWith("rsync") ? "rsync" : call.includes("sha256sum") ? "verify" : call.includes(" mv ") ? "promote" : "other"));
  assert.deepEqual(kinds.filter((kind) => kind !== "other"), ["rsync", "verify", "promote"]);
});

test("put rejects and never promotes when the remote checksum differs", async () => {
  const { calls, run } = runner("0".repeat(64));
  await assert.rejects(async () => new SshSnapshotTarget(OPTIONS, run).put(await localFile(), "review-log-20261210T123000Z.db"), /checksum/);
  assert.equal(calls.some((call) => call.includes(" mv ")), false);
});

test("list returns names only, one per line", async () => {
  const { run } = runner(GOOD_SUM);
  assert.deepEqual(await new SshSnapshotTarget(OPTIONS, run).list(), ["review-log-20261210T123000Z.db", "notes.txt"]);
});

test("remove refuses a name that is not a plain snapshot name", async () => {
  const { calls, run } = runner(GOOD_SUM);
  const target = new SshSnapshotTarget(OPTIONS, run);
  await assert.rejects(() => target.remove(["../etc/passwd"]), /unsafe/);
  await assert.rejects(() => target.remove(["review-log-20261210T123000Z.db; rm -rf ~"]), /unsafe/);
  assert.equal(calls.length, 0);
});

test("a destination directory with shell characters is refused", () => {
  const run: CommandRunner = async () => "";
  assert.throws(() => new SshSnapshotTarget({ host: "backup-box", dir: "/tmp/a; rm -rf ~" }, run), /unsafe/);
  assert.throws(() => new SshSnapshotTarget({ host: "backup box", dir: "/tmp/a" }, run), /unsafe/);
});

/** The real sha256 of the fixture bytes, computed once with node:crypto. */
async function sumOfFixture(): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update("snapshot-bytes").digest("hex");
}
