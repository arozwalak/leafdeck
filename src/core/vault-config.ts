import { isAbsolute, join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** What the reader needs from the machine. Injected, so tests touch no disk. */
export interface VaultProbe {
  isDirectory(path: string): boolean;
  /** The home folder, for a path that starts with "~". */
  home: string;
}

/** A setting that is missing or wrong: what is wrong, why it matters, and what to do. */
export class ConfigError extends Error {
  readonly fact: string;
  readonly reason: string;
  readonly fix: string;

  constructor(fact: string, reason: string, fix: string) {
    super(`${fact} ${reason} ${fix}`);
    this.fact = fact;
    this.reason = reason;
    this.fix = fix;
  }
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
    const value = env[name]?.trim();
    if (value === undefined || value === "") return undefined;
    // A leading "~" is the home folder; a launchd plist does not expand it.
    return value === "~" || value.startsWith("~/") ? join(probe.home, value.slice(1)) : value;
  };
  const trees = setting("LEAFDECK_TREES");
  if (trees !== undefined) return checked(trees, "LEAFDECK_TREES", probe);
  const vault = setting("LEAFDECK_VAULT");
  if (vault === undefined) {
    throw new ConfigError("No vault folder is set.", "Leafdeck needs to know where your Obsidian trees are.", "Set LEAFDECK_VAULT to the full path of your Obsidian vault (see the README, section Setup).");
  }
  const folder = env["LEAFDECK_TREES_FOLDER"]?.trim() || "Leafdeck";
  checked(vault, "LEAFDECK_VAULT", probe);
  const path = join(vault, folder);
  if (!probe.isDirectory(path)) {
    throw new ConfigError(`The trees folder "${path}" does not exist.`, WHY, `Create the folder "${folder}" in your vault, or set LEAFDECK_TREES_FOLDER to the name of an existing one.`);
  }
  return path;
}

/** The text a composition root prints when a setting stops the start. */
export function formatConfigError(error: ConfigError): string {
  return `leafdeck cannot start.\n  What: ${error.fact}\n  Why:  ${error.reason}\n  Fix:  ${error.fix}`;
}
