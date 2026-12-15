import assert from "node:assert/strict";
import { test } from "node:test";

import { ConfigError } from "../src/core/config-error.ts";
import { stopOnConfigError } from "../src/stop-on-config-error.ts";

/** An exit that records its code and throws, so the code after it never runs. */
class Exited extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`exit ${code}`);
    this.code = code;
  }
}
const exit = (code: number): never => {
  throw new Exited(code);
};

test("a good read returns its value and prints nothing", () => {
  const printed: string[] = [];
  assert.equal(stopOnConfigError(() => 42, { print: (text) => printed.push(text), exit }), 42);
  assert.deepEqual(printed, []);
});

test("a ConfigError prints the What/Why/Fix text and exits with code 1", () => {
  const printed: string[] = [];
  assert.throws(
    () => stopOnConfigError(() => { throw new ConfigError("A.", "B.", "C."); }, { print: (text) => printed.push(text), exit }),
    (error: unknown) => error instanceof Exited && error.code === 1,
  );
  assert.deepEqual(printed, ["leafdeck cannot start.\n  What: A.\n  Why:  B.\n  Fix:  C."]);
});

test("any other error is not hidden: it goes up unchanged", () => {
  const bug = new TypeError("bug");
  assert.throws(() => stopOnConfigError(() => { throw bug; }, { print: () => undefined, exit }), (error: unknown) => error === bug);
});
