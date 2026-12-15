import { readFile, stat } from "node:fs/promises";

import { parseTypesFile } from "../../core/question-types-file.ts";
import type { CustomType, QuestionTypeSource } from "../../ports/question-types.ts";

/** The two disk calls the source needs. Injected so tests can fake a slow or broken disk. */
export interface TypesFs {
  stat(path: string): Promise<{ mtimeMs: number }>;
  readFile(path: string): Promise<string>;
}

const nodeFs: TypesFs = { stat: (path) => stat(path), readFile: (path) => readFile(path, "utf8") };

export interface FileQuestionTypeSourceOptions {
  path: string;
  /** A disk call slower than this counts as failed (the vault may sit on a cloud-synced folder). Default 3000 ms. */
  timeoutMs?: number;
  fs?: TypesFs;
  warn?: (message: string) => void;
}

/** Reads the types note. Parses again only when its modified time changes. */
export class FileQuestionTypeSource implements QuestionTypeSource {
  private readonly path: string;
  private readonly timeoutMs: number;
  private readonly fs: TypesFs;
  private readonly warn: (message: string) => void;
  private good: { mtimeMs: number; types: CustomType[] } | null = null;
  private lastFailure = "";

  constructor(options: FileQuestionTypeSourceOptions) {
    this.path = options.path;
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.fs = options.fs ?? nodeFs;
    this.warn = options.warn ?? ((message) => console.warn(message));
  }

  /** Never rejects. A missing note is normal; a failed read gives the last good copy. */
  async load(): Promise<readonly CustomType[]> {
    try {
      const { mtimeMs } = await this.within(this.fs.stat(this.path));
      if (this.good?.mtimeMs === mtimeMs) return this.good.types;
      const { types, problems } = parseTypesFile(await this.within(this.fs.readFile(this.path)));
      for (const problem of problems) this.warn(`question types note: ${problem}`);
      this.good = { mtimeMs, types };
      this.lastFailure = "";
      return types;
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") {
        this.good = null;
        return [];
      }
      const message = `question types note unreadable (${error instanceof Error ? error.message : String(error)}); using the last good copy`;
      if (message !== this.lastFailure) this.warn(message);
      this.lastFailure = message;
      return this.good?.types ?? [];
    }
  }

  /** Rejects when the call takes longer than the timeout. The call itself cannot be cancelled. */
  private within<T>(call: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${this.timeoutMs} ms`)), this.timeoutMs);
    });
    return Promise.race([call, late]).finally(() => clearTimeout(timer));
  }
}
