import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

import { FileBackupStatus } from "./adapters/files/file-backup-status.ts";
import { SqliteSnapshotSource } from "./adapters/sqlite/sqlite-snapshot-source.ts";
import { SshSnapshotTarget } from "./adapters/ssh/ssh-snapshot-target.ts";
import { SnapshotJob } from "./core/snapshot-job.ts";
import { readSnapshotConfig } from "./core/snapshot-config.ts";
import { stopOnConfigError } from "./stop-on-config-error.ts";

/**
 * Composition root of the backup job: one run, then exit. launchd starts it
 * every hour. The only place that reads the environment for this job.
 */

const dbPath = process.env["LEAFDECK_DB"] ?? join(homedir(), ".local", "share", "leafdeck", "review-log.db");
const { host, dir } = stopOnConfigError(() => readSnapshotConfig(process.env));

const statusPath = process.env["LEAFDECK_BACKUP_STATUS"] ?? join(dirname(dbPath), "last-snapshot");

const job = new SnapshotJob(
  new SqliteSnapshotSource({ path: dbPath }),
  new SshSnapshotTarget({ host, dir }),
  new FileBackupStatus({ path: statusPath }),
);

job.run(new Date()).then(
  (result) => {
    console.log(`${new Date().toISOString()} snapshot ${result.name} stored on ${host}:${dir}, pruned ${result.removed.length}`);
  },
  (error: unknown) => {
    console.error(`${new Date().toISOString()} snapshot FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
