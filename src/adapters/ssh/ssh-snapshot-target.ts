import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import type { SnapshotTarget } from "../../ports/snapshot.ts";

/** Runs one local command and returns its stdout. Rejects on a non-zero exit. */
export type CommandRunner = (command: string, args: readonly string[]) => Promise<string>;

export interface SshSnapshotTargetOptions {
  /** SSH host name or alias, e.g. backup-box. */
  host: string;
  /** Absolute directory on the host that holds the snapshots. */
  dir: string;
}

const SAFE_HOST = /^[A-Za-z0-9._-]+$/;
const SAFE_DIR = /^\/[A-Za-z0-9._/-]+$/;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];

const execFileAsync = promisify(execFile);

/** The real runner: no shell, so arguments are never re-parsed locally. */
export const runCommand: CommandRunner = async (command, args) => {
  const { stdout } = await execFileAsync(command, [...args], { maxBuffer: 1 << 20 });
  return stdout;
};

/**
 * Keeps snapshots in one directory on a remote host. Uploads with rsync, then
 * checks a SHA-256 on the host before the file gets its final name.
 */
export class SshSnapshotTarget implements SnapshotTarget {
  private readonly host: string;
  private readonly dir: string;
  private readonly run: CommandRunner;

  constructor(options: SshSnapshotTargetOptions, run: CommandRunner = runCommand) {
    if (!SAFE_HOST.test(options.host)) throw new Error(`unsafe host: ${options.host}`);
    if (!SAFE_DIR.test(options.dir) || options.dir.includes("..")) throw new Error(`unsafe directory: ${options.dir}`);
    this.host = options.host;
    this.dir = options.dir;
    this.run = run;
  }

  async put(localPath: string, name: string): Promise<void> {
    this.checkName(name);
    const sum = createHash("sha256").update(await readFile(localPath)).digest("hex");
    const partial = `${this.dir}/.${name}.part`;
    await this.ssh(`mkdir -p ${this.dir}`);
    await this.run("rsync", ["-t", "-e", ["ssh", ...SSH_OPTIONS].join(" "), localPath, `${this.host}:${partial}`]);
    const remote = (await this.ssh(`sha256sum ${partial}`)).split(/\s+/)[0];
    if (remote !== sum) {
      await this.ssh(`rm -f ${partial}`);
      throw new Error(`checksum mismatch for ${name}: local ${sum}, remote ${remote ?? "none"}`);
    }
    await this.ssh(`mv ${partial} ${this.dir}/${name}`);
  }

  async list(): Promise<string[]> {
    const out = await this.ssh(`ls -1 ${this.dir}`);
    return out.split("\n").filter((line) => line !== "");
  }

  async remove(names: readonly string[]): Promise<void> {
    if (names.length === 0) return;
    for (const name of names) this.checkName(name);
    await this.ssh(`cd ${this.dir} && rm -f -- ${names.join(" ")}`);
  }

  private checkName(name: string): void {
    if (!SAFE_NAME.test(name) || name.startsWith(".")) throw new Error(`unsafe snapshot name: ${name}`);
  }

  private ssh(remoteCommand: string): Promise<string> {
    return this.run("ssh", [...SSH_OPTIONS, this.host, remoteCommand]);
  }
}
