import assert from "node:assert/strict";
import { test } from "node:test";

import { OllamaProvider } from "../src/adapters/ollama/ollama-provider.ts";

function fakeFetch(status: number, body: unknown) {
  const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchLike = async (url: string, init: { body: string }) => {
    seen.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetchLike };
}

test("answer posts one non-streaming chat call without thinking and returns the text", async () => {
  const { seen, fetchLike } = fakeFetch(200, { message: { content: "hi" }, prompt_eval_count: 3, eval_count: 4 });
  const provider = new OllamaProvider({ baseUrl: "http://x:1", model: "m", fetch: fetchLike });
  const reply = await provider.answer({ system: "sys", prompt: "p", schema: { type: "object" } });
  assert.deepEqual(reply, { text: "hi", tokensUsed: 7 });
  assert.equal(seen[0]?.url, "http://x:1/api/chat");
  assert.deepEqual(seen[0]?.body, {
    model: "m",
    stream: false,
    think: false,
    format: { type: "object" },
    messages: [{ role: "system", content: "sys" }, { role: "user", content: "p" }],
  });
});

test("answer rejects with the server error text", async () => {
  const { fetchLike } = fakeFetch(429, { error: "slow down" });
  const provider = new OllamaProvider({ baseUrl: "http://x:1", model: "m", fetch: fetchLike });
  await assert.rejects(() => provider.answer({ system: "", prompt: "p" }), /429.*slow down/);
});
