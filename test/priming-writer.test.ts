import assert from "node:assert/strict";
import { test } from "node:test";

import { AiPrimingWriter } from "../src/core/priming-writer.ts";
import type { PromptRequest, Provider } from "../src/ports/provider.ts";

function replies(...texts: string[]) {
  const asked: PromptRequest[] = [];
  const provider: Provider = {
    async answer(request) {
      asked.push(request);
      return { text: texts[asked.length - 1] ?? "" };
    },
  };
  return { asked, writer: new AiPrimingWriter(provider) };
}

const LEAF = { trail: ["JavaScript", "Variables"], body: "const cannot be reassigned", avoid: [] } as const;
const GOOD = JSON.stringify({ language: "English", text: "A const binding points at one value for its whole life. The value itself can still change if it is an object." });

test("a reply becomes the text; the prompt carries the path and the fact, and asks for the language first", async () => {
  const { asked, writer } = replies(GOOD);
  assert.equal(await writer.write(LEAF), "A const binding points at one value for its whole life. The value itself can still change if it is an object.");
  const request = asked[0];
  assert.ok(request?.prompt.includes("JavaScript > Variables"));
  assert.ok(request?.prompt.includes("Fact: const cannot be reassigned"));
  assert.match(request?.prompt ?? "", /language/);
  assert.match(request?.prompt ?? "", /2 to 3 sentences/);
  const schema = request?.schema as { required: string[]; properties: Record<string, unknown> };
  assert.deepEqual(schema.required, ["language", "text"]);
  assert.deepEqual(Object.keys(schema.properties), ["language", "text"]);
});

test("a reply in a markdown fence is read", async () => {
  const { writer } = replies(`\`\`\`json\n${GOOD}\n\`\`\``);
  assert.match(await writer.write(LEAF), /^A const binding/);
});

const BAD: Array<[string, string]> = [
  ["not json", "nonsense"],
  ["empty text", JSON.stringify({ language: "English", text: "  " })],
  ["no language", JSON.stringify({ text: "Fine text." })],
  ["blank language", JSON.stringify({ language: " ", text: "Fine text." })],
  ["too long", JSON.stringify({ language: "English", text: "x".repeat(1001) })],
  ["repeats the fact", JSON.stringify({ language: "English", text: "Remember that CONST cannot be reassigned. Always." })],
];

test("a bad reply is retried once with the reason; a good second reply wins", async () => {
  for (const [name, bad] of BAD) {
    const { asked, writer } = replies(bad, GOOD);
    assert.match(await writer.write(LEAF), /^A const binding/, name);
    assert.equal(asked.length, 2, name);
    assert.match(asked[1]?.prompt ?? "", /Your last reply was rejected: \S/, name);
    assert.ok(!(asked[0]?.prompt ?? "").includes("rejected"), name);
  }
});

test("two bad replies fail; a provider error is not retried and is passed on", async () => {
  for (const [name, bad] of BAD) {
    const { asked, writer } = replies(bad, bad);
    await assert.rejects(() => writer.write(LEAF), /no usable priming text/, name);
    assert.equal(asked.length, 2, name);
  }
  const down = new AiPrimingWriter({ answer: async () => Promise.reject(new Error("model down")) });
  await assert.rejects(() => down.write(LEAF), /model down/);
});

test("flagged texts go into the prompt, with their reasons, so the model does not repeat them", async () => {
  const { asked, writer } = replies(GOOD);
  await writer.write({ ...LEAF, avoid: [{ text: "Old text one.", reason: "too vague" }, { text: "Old text two.", reason: "" }] });
  const prompt = asked[0]?.prompt ?? "";
  assert.ok(prompt.includes('- "Old text one." (reason: too vague)'));
  assert.ok(prompt.includes('- "Old text two."\n') || prompt.endsWith('- "Old text two."'));
  const clean = replies(GOOD);
  await clean.writer.write(LEAF);
  assert.ok(!(clean.asked[0]?.prompt ?? "").includes("flagged"));
});

test("a reply with the model's stray trailing quote-and-brace is repaired, not retried", async () => {
  const { asked, writer } = replies('{"language":"English","text":"A const binding points at one value for its whole life.","}');
  assert.equal(await writer.write(LEAF), "A const binding points at one value for its whole life.");
  assert.equal(asked.length, 1);
});
