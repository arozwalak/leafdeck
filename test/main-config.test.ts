import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAIN = new URL("../src/main.ts", import.meta.url).pathname;

/** Runs main.ts with only the given settings. The database is always a temp file, never the live one. */
async function runMain(env: Record<string, string>, waitFor: (out: { stdout: string; stderr: string }) => boolean) {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-main-"));
  const child = spawn("node", [MAIN], {
    env: { PATH: process.env["PATH"] ?? "", HOME: dir, LEAFDECK_DB: join(dir, "db.sqlite"), PORT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk: Buffer) => (out.stdout += chunk));
  child.stderr.on("data", (chunk: Buffer) => (out.stderr += chunk));
  const code = await new Promise<number | null>((done) => {
    const timer = setTimeout(() => done(null), 8000);
    const poll = setInterval(() => waitFor(out) && (clearTimeout(timer), done(null)), 50);
    child.on("exit", (exitCode) => (clearTimeout(timer), clearInterval(poll), done(exitCode)));
    timer.unref();
  });
  child.kill();
  return { code, ...out };
}

test("with no vault set the app refuses to start and says what to set", async () => {
  const run = await runMain({}, () => false);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /No vault folder is set/);
  assert.match(run.stderr, /LEAFDECK_VAULT/);
  assert.equal(run.stdout, "");
});

test("LEAFDECK_VAULT starts the app on <vault>/Leafdeck", async () => {
  const vault = await mkdtemp(join(tmpdir(), "leafdeck-vault-"));
  await mkdir(join(vault, "Leafdeck"));
  const run = await runMain({ LEAFDECK_VAULT: vault }, (out) => out.stdout.includes("trees:"));
  assert.equal(run.code, null, "the app keeps running");
  assert.ok(run.stdout.includes(`trees: ${join(vault, "Leafdeck")}`), run.stdout);
});

/** A vault that exists, so the provider setting is the only thing under test. */
async function readyVault(): Promise<string> {
  const vault = await mkdtemp(join(tmpdir(), "leafdeck-vault-"));
  await mkdir(join(vault, "Leafdeck"));
  return vault;
}

test("Claude without a key stops the start and names ANTHROPIC_API_KEY", async () => {
  const run = await runMain({ LEAFDECK_VAULT: await readyVault(), LEAFDECK_PROVIDER: "claude" }, () => false);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /ANTHROPIC_API_KEY/);
  assert.equal(run.stdout, "");
});

test("an unknown provider stops the start", async () => {
  const run = await runMain({ LEAFDECK_VAULT: await readyVault(), LEAFDECK_PROVIDER: "gpt" }, () => false);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /not a known provider/);
});

test("the start line names the provider and model, and never the key", async () => {
  const claude = await runMain({ LEAFDECK_VAULT: await readyVault(), LEAFDECK_PROVIDER: "claude", ANTHROPIC_API_KEY: "sk-test-secret" }, (out) => out.stdout.includes("trees:"));
  assert.match(claude.stdout, /ai: claude claude-haiku-5-5/);
  assert.doesNotMatch(claude.stdout + claude.stderr, /sk-test-secret/);
  const ollama = await runMain({ LEAFDECK_VAULT: await readyVault() }, (out) => out.stdout.includes("trees:"));
  assert.match(ollama.stdout, /ai: ollama glm-5\.3-flash:cloud/);
});
