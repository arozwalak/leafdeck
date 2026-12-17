import { isAbsolute, join } from "node:path";

import { ConfigError, readSetting } from "./config-error.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** What the reader needs from the machine. Injected, so tests touch no disk. */
export interface VaultProbe {
  isDirectory(path: string): boolean;
  /** The home folder, for a path that starts with "~". */
  home: string;
}

const WHY = "Leafdeck reads and writes your trees as markdown files in this folder.";

/** Checks one path: absolute, and an existing folder. `variable` names the setting to fix. */
function checked(path: string, variable: string, probe: VaultProbe): string {
  if (!isAbsolute(path)) {
    throw new ConfigError(`${variable} is "${path}", which is not an absolute path.`, "A service has no useful working folder, so a relative path points nowhere.", `Set ${variable} to a full path that starts with "/".`);
  }
  if (!probe.isDirectory(path)) {
    throw new ConfigError(`${variable} points to "${path}", which is not a folder.`, WHY, `Create the folder, or set ${variable} to an existing one.`);
  }
  return path;
}

/**
 * Finds the folder that holds the tree files.
 * LEAFDECK_TREES is a full path. Otherwise LEAFDECK_VAULT is the Obsidian vault
 * and LEAFDECK_TREES_FOLDER (default "Leafdeck") is the subfolder inside it.
 * Throws ConfigError when no folder can be found.
 */
export function readVaultConfig(env: Env, probe: VaultProbe): string {
  const setting = (name: string): string | undefined => {
    const value = readSetting(env, name);
    if (value === undefined) return undefined;
    // A leading "~" is the home folder; a launchd plist does not expand it.
    return value === "~" || value.startsWith("~/") ? join(probe.home, value.slice(1)) : value;
  };
  const trees = setting("LEAFDECK_TREES");
  if (trees !== undefined) return checked(trees, "LEAFDECK_TREES", probe);
  const vault = setting("LEAFDECK_VAULT");
  if (vault === undefined) {
    throw new ConfigError("No vault folder is set.", "Leafdeck needs to know where your Obsidian trees are.", "Set LEAFDECK_VAULT to the full path of your Obsidian vault (see the README, section Setup).");
  }
  const folder = readSetting(env, "LEAFDECK_TREES_FOLDER") ?? "Leafdeck";
  checked(vault, "LEAFDECK_VAULT", probe);
  const path = join(vault, folder);
  if (!probe.isDirectory(path)) {
    throw new ConfigError(`The trees folder "${path}" does not exist.`, WHY, `Create the folder "${folder}" in your vault, or set LEAFDECK_TREES_FOLDER to the name of an existing one.`);
  }
  return path;
}

/**
 * Finds the folder that holds the user's notes: the vault itself, when LEAFDECK_VAULT is set.
 * Returns null when it is not set: then the app offers no notes.
 * Throws ConfigError when the setting does not point to a folder.
 */
export function readNotesRoot(env: Env, probe: VaultProbe): string | null {
  const value = readSetting(env, "LEAFDECK_VAULT");
  if (value === undefined) return null;
  const path = value === "~" || value.startsWith("~/") ? join(probe.home, value.slice(1)) : value;
  return checked(path, "LEAFDECK_VAULT", probe);
}
