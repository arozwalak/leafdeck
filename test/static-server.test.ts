import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startStaticServer } from "../src/core/static-server.ts";

test("serves index.html at the root", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-static-"));
  await writeFile(join(root, "index.html"), "<h1>Leafdeck</h1>", "utf8");
  const server = startStaticServer({ root, port: 0 });
  try {
    await server.ready;
    const res = await fetch(server.url);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Leafdeck/);
  } finally {
    server.close();
  }
});

test("serves css with its content type", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-static-"));
  await writeFile(join(root, "style.css"), "h1{color:green}", "utf8");
  const server = startStaticServer({ root, port: 0 });
  try {
    await server.ready;
    const res = await fetch(new URL("style.css", server.url));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/css; charset=utf-8");
  } finally {
    server.close();
  }
});

test("rejects paths outside the content root", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-static-"));
  const server = startStaticServer({ root, port: 0 });
  try {
    await server.ready;
    const res = await fetch(new URL("../etc/passwd", server.url));
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test("static files ask caches to revalidate so edits reach the phone", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-static-"));
  await writeFile(join(root, "app.js"), "1", "utf8");
  const server = startStaticServer({ root, port: 0 });
  try {
    await server.ready;
    const res = await fetch(new URL("app.js", server.url));
    assert.equal(res.headers.get("cache-control"), "no-cache");
  } finally {
    server.close();
  }
});
