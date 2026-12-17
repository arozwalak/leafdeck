import { VaultEditError } from "../ports/tree-editor.ts";
import { classifyLines, readPictureLine, readSourceLine, sourceLineOf, widthOf } from "./outline-lines.ts";

/** One block id at the end of a line, the same shape the reader accepts. */
const BLOCK_ID = /\s\^([a-z0-9-]+)\s*$/;
const BULLET = /^(\s*)-\s+\S/;
const DETAIL = /^\s+\S/;
const TAG = /\/(?:y_(?:low|medium|high)|d_[1-5]|q_\S*|p_(?:off|on)(?=\s|$))/g;
const MAX_BODY = 500;

function leadingOf(line: string): string {
  return /^\s*/.exec(line)?.[0] ?? "";
}

/** Checks a body and returns it trimmed. */
function cleanBody(body: string): string {
  const text = body.trim();
  if (text === "") throw new VaultEditError("invalid", "text is empty");
  if (/[\r\n]/.test(text)) throw new VaultEditError("invalid", "text must be one line");
  if (text.length > MAX_BODY) throw new VaultEditError("invalid", "text is too long");
  if (BLOCK_ID.test(` ${text}`)) throw new VaultEditError("invalid", "text must not end in a block id");
  return text;
}

/** Index of the bullet that owns a block id, or -1. A detail-line id belongs to the bullet above. */
function findBullet(lines: readonly string[], id: string): number {
  const kinds = classifyLines(lines);
  let lastBullet = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (kinds[i]?.kind !== "content") continue;
    const isBullet = BULLET.test(line);
    if (isBullet) lastBullet = i;
    if (!isBullet && !DETAIL.test(line)) continue;
    if (BLOCK_ID.exec(line)?.[1] === id && lastBullet >= 0) return lastBullet;
  }
  return -1;
}

/** Index of the last line that belongs to the bullet at `index`: children and detail lines. */
function subtreeEnd(lines: readonly string[], index: number): number {
  const kinds = classifyLines(lines);
  const width = widthOf(lines[index] ?? "");
  let last = index;
  for (let i = index + 1; i < lines.length; i++) {
    if ((lines[i] ?? "").trim() === "") continue;
    if ((kinds[i]?.width ?? 0) <= width) break;
    last = i;
  }
  return last;
}

/**
 * Gives a block id to every bullet that has none, and a new one to every copy.
 * The first bullet with an id keeps it and its history. A new id goes at the end
 * of the bullet line, or on its own line after the detail lines.
 */
export function stampIds(markdown: string, newId: () => string): string {
  const lines = markdown.split("\n");
  const kinds = classifyLines(lines);
  const isBullet = (i: number) => kinds[i]?.kind === "content" && BULLET.test(lines[i] ?? "");
  const used = new Set<string>();
  const fresh = (): string => {
    for (let tries = 0; tries < 20; tries++) {
      const id = newId();
      if (!used.has(id) && !markdown.includes(`^${id}`)) {
        used.add(id);
        return id;
      }
    }
    throw new VaultEditError("conflict", "could not make a unique id");
  };

  const seen = new Set<string>();
  // Each insert is collected first and applied from the end, so indexes stay true.
  const changes: Array<{ at: number; remove: number; line: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isBullet(i)) continue;
    const width = widthOf(lines[i] ?? "");
    let last = i;
    for (let j = i + 1; j < lines.length && !isBullet(j); j++) {
      if ((lines[j] ?? "").trim() === "") continue;
      if ((kinds[j]?.width ?? 0) <= width) break;
      last = j;
    }
    let at = i;
    while (at <= last && !(kinds[at]?.kind === "content" && BLOCK_ID.test(lines[at] ?? ""))) at++;
    if (at <= last) {
      const marked = lines[at] ?? "";
      const id = BLOCK_ID.exec(marked)?.[1] ?? "";
      if (!seen.has(id)) seen.add(id);
      else changes.push({ at, remove: 1, line: marked.replace(/\^[a-z0-9-]+(\s*)$/, `^${fresh()}$1`) });
      continue;
    }
    const line = lines[i] ?? "";
    const end = line.endsWith("\r") ? "\r" : "";
    if (last === i) {
      changes.push({ at: i, remove: 1, line: `${line.trimEnd()} ^${fresh()}${end}` });
    } else {
      changes.push({ at: last + 1, remove: 0, line: `${leadingOf(line)}  ^${fresh()}${end}` });
    }
  }
  for (const change of changes.reverse()) lines.splice(change.at, change.remove, change.line);
  return lines.join("\n");
}

/** Inserts a new last child under `parentId`, or a top-level bullet when null. Returns the new text. */
export function addChild(markdown: string, parentId: string | null, body: string, newId: string): string {
  return addLeafPath(markdown, { parentId, branches: [], body }, () => newId).markdown;
}

/** Where a new bullet goes: the line to insert at, and the indent it takes. */
function slotUnder(lines: readonly string[], parent: number | null): { at: number; prefix: string } {
  if (parent === null) {
    let last = lines.length - 1;
    while (last >= 0 && (lines[last] ?? "").trim() === "") last--;
    return { at: last + 1, prefix: "" };
  }
  const end = subtreeEnd(lines, parent);
  const firstChild = lines.slice(parent + 1, end + 1).find((line) => BULLET.test(line));
  return { at: end + 1, prefix: firstChild !== undefined ? leadingOf(firstChild) : `${leadingOf(lines[parent] ?? "")}  ` };
}

/** The bullet text without its block id and tags, for comparing branch names. */
function plainBody(line: string): string {
  return (/^\s*-\s+(.*)$/.exec(line)?.[1] ?? "").replace(BLOCK_ID, "").replace(TAG, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** The line of the direct child bullet of `parent` (null = top level) that has this name, or -1. */
function findChild(lines: readonly string[], parent: number | null, name: string): number {
  const kinds = classifyLines(lines);
  const from = parent === null ? 0 : parent + 1;
  const to = parent === null ? lines.length - 1 : subtreeEnd(lines, parent);
  const bullets: number[] = [];
  for (let i = from; i <= to; i++) if (kinds[i]?.kind === "content" && BULLET.test(lines[i] ?? "")) bullets.push(i);
  // The direct children sit at the shallowest indent among the bullets in range.
  const shallowest = Math.min(...bullets.map((i) => widthOf(lines[i] ?? "")));
  return bullets.find((i) => widthOf(lines[i] ?? "") === shallowest && plainBody(lines[i] ?? "") === name.toLowerCase()) ?? -1;
}

/** One title for a source line: one line, no brackets. */
function cleanSource(title: string): string {
  const text = title.trim();
  if (text === "" || /[\r\n[\]]/.test(text)) throw new VaultEditError("invalid", "source note title is empty or has brackets or line breaks");
  return text;
}

export interface LeafPathInput {
  /** The bullet to start under, or null for the top of the tree. */
  parentId: string | null;
  /** Branch names under the parent, outermost first. An existing branch of that name is reused. */
  branches: readonly string[];
  /** The leaf sentence. */
  body: string;
  /** Detail lines under the leaf. Plain text. */
  explanation?: string;
  /** The title of the note the leaf came from. Becomes a "From [[title]]" detail line. */
  source?: string;
}

/**
 * Adds a leaf at the end of a branch path in one edit. Missing branches are made, each with an id.
 * `nextId` is called once per new bullet: branches first, then the leaf. Returns the new text and the leaf id.
 */
export function addLeafPath(markdown: string, input: LeafPathInput, nextId: () => string): { markdown: string; leafId: string } {
  const body = cleanBody(input.body);
  const branches = input.branches.map((name) => cleanBody(name));
  const explanation = input.explanation === undefined ? [] : cleanExplanation(input.explanation);
  const source = input.source === undefined ? null : cleanSource(input.source);
  const lines = markdown.split("\n");

  let parent: number | null = null;
  if (input.parentId !== null) {
    parent = findBullet(lines, input.parentId);
    if (parent < 0) throw new VaultEditError("unknown", `unknown leaf: ${input.parentId}`);
  }
  for (const name of branches) {
    const found = findChild(lines, parent, name);
    if (found >= 0) {
      parent = found;
      continue;
    }
    const { at, prefix } = slotUnder(lines, parent);
    lines.splice(at, 0, `${prefix}- ${name} ^${nextId()}`);
    parent = at;
  }
  const leafId = nextId();
  const { at, prefix } = slotUnder(lines, parent);
  const detail = [...explanation, ...(source === null ? [] : [sourceLineOf(source)])].map((line) => `${prefix}  ${line}`);
  lines.splice(at, 0, `${prefix}- ${body} ^${leafId}`, ...detail);
  return { markdown: lines.join("\n"), leafId };
}

/** Replaces the text of the bullet that owns `leafId`. Tags and block id stay. */
export function rewordLeaf(markdown: string, leafId: string, body: string): string {
  const text = cleanBody(body);
  const lines = markdown.split("\n");
  const index = findBullet(lines, leafId);
  if (index < 0) throw new VaultEditError("unknown", `unknown leaf: ${leafId}`);
  const line = lines[index] ?? "";
  const match = /^(\s*-\s+)(.*)$/.exec(line);
  const rest = match?.[2] ?? "";
  const idSuffix = BLOCK_ID.exec(` ${rest}`)?.[0].trimEnd() ?? "";
  const tags = [...rest.replace(BLOCK_ID, "").matchAll(TAG)].map((tag) => ` ${tag[0]}`).join("");
  lines[index] = `${match?.[1] ?? ""}${text}${tags}${idSuffix === "" ? "" : ` ${idSuffix.trim()}`}`;
  return lines.join("\n");
}

/**
 * The lines under a bullet that hold its explanation: indented content lines before the
 * first child bullet or the first code or skip line. Returns the first index and the count.
 */
function explanationRange(lines: readonly string[], index: number): { first: number; count: number } {
  const kinds = classifyLines(lines);
  const width = widthOf(lines[index] ?? "");
  let last = index;
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() === "") continue;
    if (kinds[i]?.kind !== "content" || BULLET.test(line) || widthOf(line) <= width) break;
    last = i;
  }
  return { first: index + 1, count: last - index };
}

const MAX_EXPLANATION = 1200;
/** A line that a reader would take for a bullet, a list item, a fence or a rule. */
const NOT_PLAIN = /^([-*+]\s|\d+[.)]\s|`{3,}|~{3,}|([-*_])(\s*\2){2,}\s*$)/;

/** Checks the explanation and returns its lines: trimmed, blanks dropped, always plain text. */
function cleanExplanation(text: string): string[] {
  const out = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (out.length === 0) throw new VaultEditError("invalid", "explanation is empty");
  if (out.join("\n").length > MAX_EXPLANATION) throw new VaultEditError("invalid", "explanation is too long");
  for (const line of out) {
    if (NOT_PLAIN.test(line)) throw new VaultEditError("invalid", "explanation lines must be plain text, not bullets or fences");
    if (BLOCK_ID.test(` ${line}`)) throw new VaultEditError("invalid", "explanation must not end in a block id");
  }
  return out;
}

/** Writes the explanation lines of a leaf: indented plain text under the bullet. */
export function setExplanation(markdown: string, leafId: string, text: string): string {
  const clean = cleanExplanation(text);
  const lines = markdown.split("\n");
  const index = findBullet(lines, leafId);
  if (index < 0) throw new VaultEditError("unknown", `unknown leaf: ${leafId}`);
  const range = explanationRange(lines, index);
  const indent = range.count > 0 ? leadingOf(lines[range.first] ?? "") : `${leadingOf(lines[index] ?? "")}  `;
  const written = clean.map((line) => `${indent}${line}`);
  const old = lines.slice(range.first, range.count + range.first);
  const marked = old.find((line) => BLOCK_ID.test(line));
  // Picture lines and the source line are not part of the explanation: they stay after the new text.
  const sources = old.filter((line) => readSourceLine(line) !== null);
  const pictures = old.filter((line) => readPictureLine(line.replace(BLOCK_ID, "")) !== null);
  const idOnly = marked !== undefined && marked.replace(BLOCK_ID, "").trim() === "";
  if (marked !== undefined && !idOnly) written[written.length - 1] += ` ${BLOCK_ID.exec(marked)?.[0].trim() ?? ""}`;
  written.push(...pictures.map((line) => `${indent}${line.replace(BLOCK_ID, "").trim()}`));
  if (marked !== undefined && idOnly) written.push(`${indent}${BLOCK_ID.exec(marked)?.[0].trim() ?? ""}`);
  written.push(...sources.map((line) => `${indent}${line.trim()}`));
  lines.splice(range.first, range.count, ...written);
  return lines.join("\n");
}

/** Removes the explanation lines of a leaf. A block id on one of them moves up to the bullet line. */
export function clearExplanation(markdown: string, leafId: string): string {
  const lines = markdown.split("\n");
  const index = findBullet(lines, leafId);
  if (index < 0) throw new VaultEditError("unknown", `unknown leaf: ${leafId}`);
  const range = explanationRange(lines, index);
  if (range.count === 0) return markdown;
  const old = lines.slice(range.first, range.first + range.count);
  const marked = old.find((line) => BLOCK_ID.test(line));
  const bullet = lines[index] ?? "";
  if (marked !== undefined && !BLOCK_ID.test(bullet)) lines[index] = `${bullet.trimEnd()} ${BLOCK_ID.exec(marked)?.[0].trim() ?? ""}`;
  // Picture lines and the source line are not part of the explanation: they stay.
  const kept = old.filter((line) => readPictureLine(line.replace(BLOCK_ID, "")) !== null || readSourceLine(line) !== null);
  lines.splice(range.first, range.count, ...kept.map((line) => (readSourceLine(line) === null ? line.replace(BLOCK_ID, "").trimEnd() : line)));
  return lines.join("\n");
}
