import assert from "node:assert/strict";
import { test } from "node:test";

import { readProviderConfig } from "../src/core/provider-config.ts";
import { ConfigError } from "../src/core/config-error.ts";

test("with no settings the provider is the local Ollama server and its cloud model", () => {
  assert.deepEqual(readProviderConfig({}), { kind: "ollama", baseUrl: "http://localhost:11434", model: "glm-5.3-flash:cloud" });
});

test("LEAFDECK_OLLAMA_URL and LEAFDECK_MODEL override the Ollama defaults; values are trimmed and empty counts as unset", () => {
  assert.deepEqual(readProviderConfig({ LEAFDECK_OLLAMA_URL: " http://box:11434 ", LEAFDECK_MODEL: " llama3.2 " }), { kind: "ollama", baseUrl: "http://box:11434", model: "llama3.2" });
  assert.deepEqual(readProviderConfig({ LEAFDECK_OLLAMA_URL: "  ", LEAFDECK_MODEL: "" }), { kind: "ollama", baseUrl: "http://localhost:11434", model: "glm-5.3-flash:cloud" });
});

test("LEAFDECK_PROVIDER=claude selects Claude with the key and its own default model", () => {
  assert.deepEqual(readProviderConfig({ LEAFDECK_PROVIDER: "claude", ANTHROPIC_API_KEY: "sk-test-key" }), { kind: "claude", apiKey: "sk-test-key", model: "claude-haiku-5-5" });
});

test("for Claude, LEAFDECK_MODEL sets the model; the Ollama settings do not apply; the name is trimmed and case-blind", () => {
  const config = readProviderConfig({ LEAFDECK_PROVIDER: " Claude ", ANTHROPIC_API_KEY: " sk-test-key ", LEAFDECK_MODEL: "claude-sonnet-5-5", LEAFDECK_OLLAMA_URL: "http://box:11434" });
  assert.deepEqual(config, { kind: "claude", apiKey: "sk-test-key", model: "claude-sonnet-5-5" });
});

test("LEAFDECK_PROVIDER=ollama is the same as no setting", () => {
  assert.deepEqual(readProviderConfig({ LEAFDECK_PROVIDER: "ollama" }), readProviderConfig({}));
});

/** The error the reader raises for these settings. */
function failure(env: Record<string, string>): ConfigError {
  try {
    readProviderConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError, "expected a ConfigError");
    return error;
  }
  throw new assert.AssertionError({ message: "expected the reader to refuse" });
}

test("Claude without a key is refused and names ANTHROPIC_API_KEY, even for a blank key", () => {
  for (const env of [{ LEAFDECK_PROVIDER: "claude" }, { LEAFDECK_PROVIDER: "claude", ANTHROPIC_API_KEY: "   " }]) {
    const error = failure(env);
    assert.match(error.fact, /ANTHROPIC_API_KEY/);
    assert.match(error.fix, /LEAFDECK_PROVIDER=ollama/);
  }
});

test("an unknown provider is refused, with the allowed names, and no key text is echoed", () => {
  const error = failure({ LEAFDECK_PROVIDER: "gpt", ANTHROPIC_API_KEY: "sk-secret-value" });
  assert.match(error.fact, /"gpt"/);
  assert.match(error.fix, /ollama/);
  assert.match(error.fix, /claude/);
  assert.doesNotMatch(`${error.fact} ${error.reason} ${error.fix}`, /sk-secret-value/);
});
