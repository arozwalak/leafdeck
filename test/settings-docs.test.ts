import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

/** Every setting name the source code reads (LEAFDECK_* names, ANTHROPIC_API_KEY, PORT). */
async function settingsInSource(): Promise<string[]> {
  const found = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".ts")) {
        const text = await readFile(path, "utf8");
        for (const match of text.matchAll(/\b(LEAFDECK_[A-Z_]+|ANTHROPIC_API_KEY)\b/g)) found.add(match[1]!);
        if (/env\["PORT"\]|env\.PORT/.test(text)) found.add("PORT");
      }
    }
  };
  await walk(join(root, "src"));
  return [...found].sort();
}

test("every setting the code reads is listed in .env.example", async () => {
  const example = await readFile(join(root, ".env.example"), "utf8");
  for (const name of await settingsInSource()) assert.ok(new RegExp(`^#?\\s*${name}=`, "m").test(example), `${name} is missing from .env.example`);
});

test("every setting the code reads is explained in the README", async () => {
  const readme = await readFile(join(root, "README.md"), "utf8");
  for (const name of await settingsInSource()) assert.ok(readme.includes(name), `${name} is missing from the README`);
});

test("npm start loads .env when the file exists", async () => {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.match(pkg.scripts.start, /--env-file-if-exists=\.env/);
});

test("package.json demands Node 26 and npm enforces it, as the README says", async () => {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.equal(pkg.engines?.node, ">=26");
  assert.match(await readFile(join(root, ".npmrc"), "utf8"), /^engine-strict=true$/m);
});

test("deploy/README.md names the vault settings a service needs", async () => {
  const deploy = await readFile(join(root, "deploy", "README.md"), "utf8");
  for (const name of ["LEAFDECK_VAULT", "LEAFDECK_TREES_FOLDER", "LEAFDECK_TREES"]) assert.ok(deploy.includes(name), `${name} is missing from deploy/README.md`);
});
