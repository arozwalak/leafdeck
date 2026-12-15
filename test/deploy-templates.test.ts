import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

const read = (name: string) => readFile(new URL(`../deploy/${name}`, import.meta.url), "utf8");

test("the launchd templates carry placeholders, no personal path", async () => {
  for (const name of ["leafdeck.plist.template", "leafdeck-snapshot.plist.template"]) {
    const text = await read(name);
    assert.ok(!/\/Users\/|\/home\//.test(text), `${name} holds a personal path`);
    assert.ok(text.includes("__REPO__") && text.includes("__HOME__"), `${name} needs the __REPO__ and __HOME__ placeholders`);
  }
});

test("the service template sets the vault through LEAFDECK_VAULT", async () => {
  const text = await read("leafdeck.plist.template");
  assert.match(text, /<key>LEAFDECK_VAULT<\/key><string>__VAULT__<\/string>/);
});

test("the templates use neutral launchd labels", async () => {
  assert.match(await read("leafdeck.plist.template"), /<key>Label<\/key><string>dev\.leafdeck\.server<\/string>/);
  assert.match(await read("leafdeck-snapshot.plist.template"), /<key>Label<\/key><string>dev\.leafdeck\.snapshot<\/string>/);
});

test("the snapshot template sets the backup target through placeholders", async () => {
  const text = await read("leafdeck-snapshot.plist.template");
  assert.match(text, /<key>LEAFDECK_SNAPSHOT_HOST<\/key><string>__BACKUP_HOST__<\/string>/);
  assert.match(text, /<key>LEAFDECK_SNAPSHOT_DIR<\/key><string>__BACKUP_DIR__<\/string>/);
});
