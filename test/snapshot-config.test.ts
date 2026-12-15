import assert from "node:assert/strict";
import { test } from "node:test";

import { readSnapshotConfig } from "../src/core/snapshot-config.ts";
import { ConfigError } from "../src/core/config-error.ts";

test("host and directory come from LEAFDECK_SNAPSHOT_HOST and LEAFDECK_SNAPSHOT_DIR, trimmed", () => {
  assert.deepEqual(readSnapshotConfig({ LEAFDECK_SNAPSHOT_HOST: " backup-box ", LEAFDECK_SNAPSHOT_DIR: " /srv/leafdeck " }), { host: "backup-box", dir: "/srv/leafdeck" });
});

/** The error the reader raises for these settings. */
function failure(env: Record<string, string>): ConfigError {
  try {
    readSnapshotConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError, "expected a ConfigError");
    return error;
  }
  throw new assert.AssertionError({ message: "expected the reader to refuse" });
}

test("a missing or empty setting is refused with the variable to set; no personal default exists", () => {
  assert.match(failure({}).fact, /LEAFDECK_SNAPSHOT_HOST/);
  assert.match(failure({ LEAFDECK_SNAPSHOT_HOST: "box" }).fact, /LEAFDECK_SNAPSHOT_DIR/);
  assert.match(failure({ LEAFDECK_SNAPSHOT_DIR: "/srv/x" }).fact, /LEAFDECK_SNAPSHOT_HOST/);
  assert.match(failure({ LEAFDECK_SNAPSHOT_HOST: "  ", LEAFDECK_SNAPSHOT_DIR: "/srv/x" }).fact, /LEAFDECK_SNAPSHOT_HOST/);
  const none = failure({});
  assert.match(none.reason, /optional/i);
  assert.match(none.fix, /ssh/i);
});

test("the backup directory must be an absolute path", () => {
  assert.match(failure({ LEAFDECK_SNAPSHOT_HOST: "box", LEAFDECK_SNAPSHOT_DIR: "backups/leafdeck" }).fact, /not an absolute path/);
});
