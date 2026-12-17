import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

import { addLeafPath, clearExplanation, rewordLeaf, setExplanation, stampIds } from "../../core/outline-edit.ts";
import { classifyLines, readPictureLine, readSourceLine, widthOf } from "../../core/outline-lines.ts";
import { parsePrimingTag, PRIMING_TAG } from "../../core/priming-tags.ts";
import { parseQuestionTag, QUESTION_TAG } from "../../core/question-tags.ts";
import type { ExplanationEditor } from "../../ports/explanation-editor.ts";
import { VaultEditError, type TreeEditor } from "../../ports/tree-editor.ts";
import type { LeafRow, PictureRef, QuestionTag, TreeInfo, TreeSnapshot, VaultStore } from "../../ports/vault-store.ts";
export interface FileVaultStoreOptions {
  /** Directory that holds one markdown file per tree. */
  root: string;
  /** Makes a fresh block id. Defaults to `ld-` plus six random hex digits. */
  newId?: () => string;
  /** Stamping waits until a file is this old, so it does not race a person who types. */
  quietMs?: number;
  /** Runs between the edit and the write. Tests use it to play a second writer. */
  beforeCommit?: () => Promise<void>;
}

/** One bullet line of an outline, with its indent level. */
interface BulletLine {
  indent: number;
  id: string | null;
  body: string;
}

/** Matches one Obsidian block id at the end of a line. */
const BLOCK_ID = /\s\^([a-z0-9-])+\s*$/;

/** Matches the yield and difficulty tags at the end of a bullet. */
const YIELD_TAG = /\/(y_(?:low|medium|high))\s*/;
const DIFFICULTY_TAG = /\/(d_[1-5])\s*/;

const YIELD_VALUE: Readonly<Record<string, "low" | "medium" | "high">> = {
  y_low: "low",
  y_medium: "medium",
  y_high: "high",
};

/** Removes the tags from a bullet text and reads them out. */
function readTags(raw: string): { body: string; yieldTag?: "low" | "medium" | "high"; difficulty?: 1 | 2 | 3 | 4 | 5; questionTag?: QuestionTag; primingTag?: "off" | "on" } {
  const primingMatch = PRIMING_TAG.exec(raw);
  const questionMatch = QUESTION_TAG.exec(raw);
  const difficultyMatch = DIFFICULTY_TAG.exec(raw);
  const difficulty = difficultyMatch === null ? undefined : (Number(difficultyMatch[1]?.slice(2)) as 1 | 2 | 3 | 4 | 5);
  const yieldMatch = YIELD_TAG.exec(raw);
  const cleaned = raw.replace(YIELD_TAG, "").replace(DIFFICULTY_TAG, "").replace(QUESTION_TAG, "").replace(PRIMING_TAG, "").replace(BLOCK_ID, "").trim();
  const out: { body: string; yieldTag?: "low" | "medium" | "high"; difficulty?: 1 | 2 | 3 | 4 | 5; questionTag?: QuestionTag; primingTag?: "off" | "on" } = { body: cleaned };
  if (primingMatch !== null) out.primingTag = parsePrimingTag(primingMatch[1] ?? "");
  if (questionMatch !== null) out.questionTag = parseQuestionTag(questionMatch[1] ?? "", questionMatch[2] ?? "");
  if (yieldMatch !== null && yieldMatch[1] !== undefined) {
    const value = YIELD_VALUE[yieldMatch[1]];
    if (value !== undefined) out.yieldTag = value;
  }
  if (difficulty !== undefined) out.difficulty = difficulty;
  return out;
}

const H1 = /^#\s+(.+?)\s*$/;

/** Reads the block id from the end of a line, or null. */
function readBlockId(raw: string): string | null {
  const match = raw.match(BLOCK_ID);
  return match === null ? null : match[0].trim().replace(/^\^/, "");
}

/**
 * Turns markdown lines into ordered bullet rows with parent links.
 * Rows nest only through identified ancestors: the reader cannot invent ids,
 * so bullets without a block id hang at the identified level above them.
 */
function parseOutline(markdown: string): LeafRow[] {
  const lines = markdown.split("\n");
  const rows: LeafRow[] = [];
  // Ancestor bullets, innermost last; a deeper bullet nests under the last one.
  const ancestors: Array<{ indent: number; id: string }> = [];
  // Detail text per row, and the indent of the bullet that owns the lines read next.
  const details = new Map<LeafRow, string[]>();
  const sources = new Map<LeafRow, string>();
  const pictures = new Map<LeafRow, PictureRef[]>();
  let ownerIndent = 0;

  const kinds = classifyLines(lines);
  for (const [index, line] of lines.entries()) {
    if (kinds[index]?.kind !== "content") continue;
    const bullet = /^(\s*)-\s+(.*\S)\s*$/.exec(line);
    if (bullet === null) {
      // A block id on a detail line, with or without text, belongs to the bullet above it.
      if (/^\s+\S/.test(line) && rows.length > 0) {
        const detailId = readBlockId(line);
        const last = rows[rows.length - 1];
        if (detailId !== null && last !== undefined && last.id === null) last.id = detailId;
        const text = line.replace(BLOCK_ID, "").trim();
        const source = readSourceLine(text);
        const picture = readPictureLine(text);
        if (last !== undefined && source !== null && widthOf(line) > ownerIndent) sources.set(last, source);
        else if (last !== undefined && picture !== null && widthOf(line) > ownerIndent) pictures.set(last, [...(pictures.get(last) ?? []), picture]);
        else if (last !== undefined && text !== "" && widthOf(line) > ownerIndent) details.set(last, [...(details.get(last) ?? []), text]);
      }
      continue;
    }
    const indent = widthOf(line);
    ownerIndent = indent;
    while (ancestors.length > 0) {
      const top = ancestors[ancestors.length - 1];
      if (top !== undefined && top.indent >= indent) ancestors.pop();
      else break;
    }
    const text = bullet[2] ?? "";
    const tags = readTags(text);
    const parent = ancestors[ancestors.length - 1]?.id ?? null;
    const id = readBlockId(text);
    if (id !== null) ancestors.push({ indent, id });
    const row: LeafRow = { id, parentId: parent, body: tags.body };
    if (tags.yieldTag !== undefined) row.yieldTag = tags.yieldTag;
    if (tags.difficulty !== undefined) row.difficulty = tags.difficulty;
    if (tags.questionTag !== undefined) row.questionTag = tags.questionTag;
    if (tags.primingTag !== undefined) row.primingTag = tags.primingTag;
    rows.push(row);
  }
  for (const [row, lines] of details) row.explanation = lines.join("\n");
  for (const [row, title] of sources) row.source = title;
  for (const [row, list] of pictures) row.pictures = list;
  return rows;
}

/** Reads and edits trees in markdown files, one file per tree. */
export class FileVaultStore implements VaultStore, TreeEditor, ExplanationEditor {
  private readonly root: string;
  private readonly newId: () => string;
  private readonly beforeCommit: (() => Promise<void>) | undefined;
  private readonly quietMs: number;
  /** The file time that each tree had right after the app's own last write. A person did not change a file with that time. */
  private readonly ownWrites = new Map<string, number>();
  /** Tail of the edit queue: edits run one at a time. */
  private pending: Promise<void> = Promise.resolve();

  constructor(options: FileVaultStoreOptions) {
    this.root = options.root;
    this.newId = options.newId ?? (() => `ld-${randomBytes(3).toString("hex")}`);
    this.beforeCommit = options.beforeCommit;
    this.quietMs = options.quietMs ?? 30_000;
  }

  /** Path of a tree file, or null when the id could leave the root folder. */
  private pathOf(treeId: string): string | null {
    return /^[^/\\.][^/\\]*$/.test(treeId) ? join(this.root, `${treeId}.md`) : null;
  }

  async addLeaf(input: Parameters<TreeEditor["addLeaf"]>[0]): Promise<{ leafId: string }> {
    return this.edit(input.treeId, (markdown) => {
      // Every new bullet gets an id that no line of the file and no earlier new bullet has.
      const issued = new Set<string>();
      const nextId = (): string => {
        for (let tries = 0; tries < 20; tries++) {
          const id = this.newId();
          if (!markdown.includes(`^${id}`) && !issued.has(id)) return issued.add(id), id;
        }
        throw new VaultEditError("conflict", "could not make a unique id");
      };
      const { markdown: next, leafId } = addLeafPath(
        markdown,
        {
          parentId: input.parentId,
          branches: input.branches ?? [],
          body: input.body,
          ...(input.explanation === undefined ? {} : { explanation: input.explanation }),
          ...(input.source === undefined ? {} : { source: input.source }),
        },
        nextId,
      );
      return { markdown: next, result: { leafId } };
    });
  }

  async rewordLeaf(input: { treeId: string; leafId: string; body: string }): Promise<void> {
    await this.edit(input.treeId, (markdown) => ({ markdown: rewordLeaf(markdown, input.leafId, input.body), result: undefined }));
  }

  async setExplanation(input: { treeId: string; leafId: string; text: string }): Promise<void> {
    if (await this.changedRecently(input.treeId)) throw new VaultEditError("conflict", "the file changed moments ago; try again later");
    await this.edit(input.treeId, (markdown) => ({ markdown: setExplanation(markdown, input.leafId, input.text), result: undefined }));
  }

  async clearExplanation(input: { treeId: string; leafId: string }): Promise<void> {
    await this.edit(input.treeId, (markdown) => ({ markdown: clearExplanation(markdown, input.leafId), result: undefined }));
  }

  async stampIds(treeId: string): Promise<number> {
    if (await this.changedRecently(treeId)) return 0;
    return this.edit(treeId, (before) => {
      let added = 0;
      const markdown = stampIds(before, () => {
        added += 1;
        return this.newId();
      });
      return { markdown, result: added };
    });
  }

  /** True when the file changed within the quiet time: a person may still be typing in it. */
  private async changedRecently(treeId: string): Promise<boolean> {
    const path = this.pathOf(treeId);
    const info = path === null ? null : await stat(path).catch(() => null);
    if (info === null || info.mtimeMs === this.ownWrites.get(treeId)) return false;
    return this.quietMs > 0 && Date.now() - info.mtimeMs < this.quietMs;
  }

  /** Queues one edit behind the earlier ones. A failed edit does not block the next. */
  private edit<T>(treeId: string, change: (markdown: string) => { markdown: string; result: T }): Promise<T> {
    const run = this.pending.then(() => this.commit(treeId, change));
    this.pending = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Write rules: read, edit in memory, read again and abort when
   * the text differs, write a temp file outside the vault, rename it over the tree.
   */
  private async commit<T>(treeId: string, change: (markdown: string) => { markdown: string; result: T }): Promise<T> {
    const path = this.pathOf(treeId);
    const before = path === null ? null : await readFile(path, "utf8").catch(() => null);
    if (path === null || before === null) throw new VaultEditError("unknown", `unknown tree: ${treeId}`);
    const { markdown, result } = change(before);
    if (markdown === before) return result;
    await this.beforeCommit?.();
    const again = await readFile(path, "utf8").catch(() => null);
    if (again !== before) throw new VaultEditError("conflict", "the file changed while editing; reload and try again");
    const temp = join(tmpdir(), `leafdeck-${randomUUID()}.md`);
    try {
      await writeFile(temp, markdown, "utf8");
      await rename(temp, path);
      const written = await stat(path).catch(() => null);
      if (written !== null) this.ownWrites.set(treeId, written.mtimeMs);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    return result;
  }

  async listTrees(): Promise<readonly TreeInfo[]> {
    const names = await readdir(this.root).catch((error: NodeJS.ErrnoException) =>
      error.code === "ENOENT" ? [] : Promise.reject(error),
    );
    const markdownNames = names.filter((n) => extname(n) === ".md").sort();
    const trees: TreeInfo[] = [];
    for (const name of markdownNames) {
      const treeId = name.replace(/\.md$/, "");
      const markdown = await readFile(join(this.root, name), "utf8");
      const title = markdown.split("\n").map((l) => H1.exec(l)).find(Boolean)?.[1];
      trees.push({ treeId, name: title ?? treeId });
    }
    return trees;
  }

  async readTree(treeId: string): Promise<TreeSnapshot> {
    const path = this.pathOf(treeId);
    const markdown = path === null ? null : await readFile(path, "utf8").catch(() => null);
    if (markdown === null) throw new Error(`unknown tree: ${treeId}`);
    const title = markdown.split("\n").map((l) => H1.exec(l)).find(Boolean)?.[1] ?? treeId;
    return { treeId, name: title, leaves: parseOutline(markdown) };
  }
}
