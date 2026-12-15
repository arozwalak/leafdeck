import { isAbsolute } from "node:path";

import { ConfigError } from "./vault-config.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** Where the hourly backup goes: an ssh host and a folder on it. */
export interface SnapshotConfig {
  host: string;
  dir: string;
}

const WHY = "The backup job copies the review history to another machine over ssh. The backup is optional, so it has no default place.";

/**
 * Reads the backup target from the environment. Throws ConfigError when a setting is
 * missing, so a job that was never set up fails loudly and does not guess a host.
 */
export function readSnapshotConfig(env: Env): SnapshotConfig {
  const host = env["LEAFDECK_SNAPSHOT_HOST"]?.trim();
  const dir = env["LEAFDECK_SNAPSHOT_DIR"]?.trim();
  if (host === undefined || host === "") {
    throw new ConfigError("LEAFDECK_SNAPSHOT_HOST is not set.", WHY, "Set LEAFDECK_SNAPSHOT_HOST to an ssh host name that you can reach without a password, or do not run this job.");
  }
  if (dir === undefined || dir === "") {
    throw new ConfigError("LEAFDECK_SNAPSHOT_DIR is not set.", WHY, `Set LEAFDECK_SNAPSHOT_DIR to a full path of a folder on ${host}, or do not run this job.`);
  }
  if (!isAbsolute(dir)) {
    throw new ConfigError(`LEAFDECK_SNAPSHOT_DIR is "${dir}", which is not an absolute path.`, WHY, `Set LEAFDECK_SNAPSHOT_DIR to a full path on ${host} that starts with "/".`);
  }
  return { host, dir };
}
