import assert from "node:assert/strict";
import { test } from "node:test";

import { ConfigError } from "../src/core/config-error.ts";
import { readNotesRoot, readVaultConfig } from "../src/core/vault-config.ts";

/** Folders that "exist" in a test: the check is injected, so no disk is touched. */
const folders = (...paths: string[]) => ({ isDirectory: (path: string) => paths.includes(path), home: "/tmp/reader" });

test("LEAFDECK_VAULT plus the default subfolder name gives <vault>/Leafdeck", () => {
  const env = { LEAFDECK_VAULT: "/vaults/notes" };
  assert.equal(readVaultConfig(env, folders("/vaults/notes", "/vaults/notes/Leafdeck")), "/vaults/notes/Leafdeck");
});

test("LEAFDECK_TREES_FOLDER names another subfolder, also a nested one", () => {
  const env = { LEAFDECK_VAULT: "/vaults/notes", LEAFDECK_TREES_FOLDER: "Study/Trees" };
  assert.equal(readVaultConfig(env, folders("/vaults/notes", "/vaults/notes/Study/Trees")), "/vaults/notes/Study/Trees");
});

test("LEAFDECK_TREES is a full path that wins over the vault settings", () => {
  const env = { LEAFDECK_TREES: "/elsewhere/trees", LEAFDECK_VAULT: "/vaults/notes" };
  assert.equal(readVaultConfig(env, folders("/elsewhere/trees")), "/elsewhere/trees");
});

/** Runs the reader and returns the error it raised. */
function failure(env: Record<string, string>, probe = folders()): ConfigError {
  try {
    readVaultConfig(env, probe);
  } catch (error) {
    assert.ok(error instanceof ConfigError, "expected a ConfigError");
    return error;
  }
  throw new assert.AssertionError({ message: "expected the reader to refuse" });
}

test("with nothing set the reader refuses and names the variable to set", () => {
  const error = failure({});
  assert.match(error.fact, /no vault/i);
  assert.ok(error.reason.length > 0);
  assert.match(error.fix, /LEAFDECK_VAULT/);
  assert.equal(error.message, `${error.fact} ${error.reason} ${error.fix}`);
});

test("a relative path is refused: a service has no useful working folder", () => {
  for (const env of [{ LEAFDECK_VAULT: "notes/vault" }, { LEAFDECK_TREES: "./trees" }]) {
    const error = failure(env, folders("notes/vault", "notes/vault/Leafdeck", "./trees"));
    assert.match(error.fact, /not an absolute path/);
    assert.match(error.fact, /notes\/vault|\.\/trees/);
  }
});

test("a vault, trees folder or trees path that is not a folder is refused, with the path in the message", () => {
  const noVault = failure({ LEAFDECK_VAULT: "/vaults/missing" });
  assert.match(noVault.fact, /\/vaults\/missing/);
  assert.match(noVault.fix, /LEAFDECK_VAULT/);

  const noFolder = failure({ LEAFDECK_VAULT: "/vaults/notes" }, folders("/vaults/notes"));
  assert.match(noFolder.fact, /\/vaults\/notes\/Leafdeck/);
  assert.match(noFolder.fix, /create the folder|LEAFDECK_TREES_FOLDER/i);

  const noTrees = failure({ LEAFDECK_TREES: "/elsewhere/trees" });
  assert.match(noTrees.fact, /\/elsewhere\/trees/);
  assert.match(noTrees.fix, /LEAFDECK_TREES/);
});

test("a leading ~ means the home folder; spaces around a value are ignored", () => {
  const probe = folders("/tmp/reader/Documents/vault", "/tmp/reader/Documents/vault/Leafdeck", "/tmp/reader/trees");
  assert.equal(readVaultConfig({ LEAFDECK_VAULT: "  ~/Documents/vault  " }, probe), "/tmp/reader/Documents/vault/Leafdeck");
  assert.equal(readVaultConfig({ LEAFDECK_TREES: "~/trees" }, probe), "/tmp/reader/trees");
  assert.match(failure({ LEAFDECK_VAULT: "~other/vault" }, probe).fact, /not an absolute path/);
});

test("an empty value counts as not set", () => {
  const probe = folders("/vaults/notes", "/vaults/notes/Leafdeck");
  assert.equal(readVaultConfig({ LEAFDECK_TREES: "", LEAFDECK_VAULT: "/vaults/notes", LEAFDECK_TREES_FOLDER: " " }, probe), "/vaults/notes/Leafdeck");
  assert.match(failure({ LEAFDECK_VAULT: "  ", LEAFDECK_TREES: "" }, probe).fact, /no vault/i);
});

test("the notes root is the vault folder when LEAFDECK_VAULT is set", () => {
  assert.equal(readNotesRoot({ LEAFDECK_VAULT: "/vaults/notes" }, folders("/vaults/notes")), "/vaults/notes");
});

test("a leading ~ in the vault path is the home folder", () => {
  assert.equal(readNotesRoot({ LEAFDECK_VAULT: "~/vault" }, folders("/tmp/reader/vault")), "/tmp/reader/vault");
});

test("without LEAFDECK_VAULT there is no notes root: notes stay off", () => {
  assert.equal(readNotesRoot({ LEAFDECK_TREES: "/elsewhere/trees" }, folders("/elsewhere/trees")), null);
});

test("a vault path that is not a folder is a config error, also when LEAFDECK_TREES is set", () => {
  assert.throws(() => readNotesRoot({ LEAFDECK_VAULT: "/missing", LEAFDECK_TREES: "/elsewhere/trees" }, folders("/elsewhere/trees")), ConfigError);
});
