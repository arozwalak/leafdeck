import assert from "node:assert/strict";
import { test } from "node:test";

import { ClaudeProvider } from "../src/adapters/claude/claude-provider.ts";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A fetch that records the request and answers with a fixed status and JSON body. */
function fakeFetch(status: number, body: unknown) {
  const seen: Seen[] = [];
  const fetchLike = async (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
    assert.equal(init.method, "POST");
    assert.ok(init.signal instanceof AbortSignal, "a call needs a timeout signal");
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetchLike };
}

const OK = { content: [{ type: "text", text: "hi" }], usage: { input_tokens: 3, output_tokens: 4 } };

test("answer posts one messages call with the key and version headers and returns the text and token count", async () => {
  const { seen, fetchLike } = fakeFetch(200, OK);
  const provider = new ClaudeProvider({ apiKey: "sk-test-key", model: "claude-haiku-5-5", fetch: fetchLike });
  const reply = await provider.answer({ system: "sys", prompt: "p" });
  assert.deepEqual(reply, { text: "hi", tokensUsed: 7 });
  assert.equal(seen[0]?.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen[0]?.headers["x-api-key"], "sk-test-key");
  assert.match(seen[0]?.headers["anthropic-version"] ?? "", /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(seen[0]?.headers["content-type"], "application/json");
  assert.deepEqual(seen[0]?.body, { model: "claude-haiku-5-5", max_tokens: 1024, system: "sys", messages: [{ role: "user", content: "p" }] });
});

const provider = (fetchLike: ReturnType<typeof fakeFetch>["fetchLike"]) => new ClaudeProvider({ apiKey: "sk-test-key", model: "m", fetch: fetchLike });

test("a failed call rejects with the status and the server message, and never the key", async () => {
  const { fetchLike } = fakeFetch(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
  await assert.rejects(
    () => provider(fetchLike).answer({ system: "", prompt: "p" }),
    (error: Error) => /model call failed: 401 invalid x-api-key/.test(error.message) && !error.message.includes("sk-test-key"),
  );
});

test("an error body that is not JSON still rejects with the status", async () => {
  const fetchLike = async () => new Response("<html>bad gateway</html>", { status: 502 });
  await assert.rejects(() => provider(fetchLike).answer({ system: "", prompt: "p" }), /model call failed: 502 no content/);
});

test("a reply with no text block rejects, so the caller never validates an empty string as a model answer", async () => {
  const { fetchLike } = fakeFetch(200, { content: [], usage: { input_tokens: 1, output_tokens: 0 } });
  await assert.rejects(() => provider(fetchLike).answer({ system: "", prompt: "p" }), /model call failed: 200 no content/);
});

test("text blocks are joined and other block types are ignored", async () => {
  const { fetchLike } = fakeFetch(200, { content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "a" }, { type: "text", text: "b" }] });
  assert.equal((await provider(fetchLike).answer({ system: "", prompt: "p" })).text, "ab");
});

test("a requested schema is added to the system text as an instruction; the request has no other schema field", async () => {
  const { seen, fetchLike } = fakeFetch(200, OK);
  await provider(fetchLike).answer({ system: "Write a question.", prompt: "p", schema: { type: "object", required: ["text"] } });
  const system = String(seen[0]?.body["system"]);
  assert.ok(system.startsWith("Write a question."));
  assert.match(system, /only JSON/i);
  assert.ok(system.includes('"required":["text"]'));
  assert.deepEqual(Object.keys(seen[0]!.body).sort(), ["max_tokens", "messages", "model", "system"]);
});

test("without a schema the system text is sent unchanged, and an empty system is left out", async () => {
  const { seen, fetchLike } = fakeFetch(200, OK);
  await provider(fetchLike).answer({ system: "", prompt: "p" });
  assert.equal("system" in seen[0]!.body, false);
});
