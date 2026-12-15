import assert from "node:assert/strict";
import { test } from "node:test";

import { ConfigError, formatConfigError, readSetting } from "../src/core/config-error.ts";

test("a ConfigError keeps what, why and fix, and joins them into its message", () => {
  const error = new ConfigError("A is wrong.", "B matters.", "Do C.");
  assert.deepEqual([error.fact, error.reason, error.fix, error.message], ["A is wrong.", "B matters.", "Do C.", "A is wrong. B matters. Do C."]);
});

test("formatConfigError prints What, Why and Fix on separate lines", () => {
  assert.equal(formatConfigError(new ConfigError("A is wrong.", "B matters.", "Do C.")), "leafdeck cannot start.\n  What: A is wrong.\n  Why:  B matters.\n  Fix:  Do C.");
});

test("readSetting trims the value, and a missing or empty value is undefined", () => {
  assert.equal(readSetting({ X: "  value  " }, "X"), "value");
  assert.equal(readSetting({ X: "   " }, "X"), undefined);
  assert.equal(readSetting({ X: "" }, "X"), undefined);
  assert.equal(readSetting({}, "X"), undefined);
});
