/**
 * Sorts the lines of a tree file. The reader and the editor use the same rule,
 * so a line that one skips is a line that the other never changes.
 */

import type { PictureRef } from "../ports/vault-store.ts";

export interface OutlineLine {
  /** "content" can hold bullets, "code" is a fenced block, "skip" is front matter or a rule. */
  kind: "content" | "code" | "skip";
  /** Leading width. A code line takes the width of the fence that opened it. */
  width: number;
}

const FENCE = /^\s*(-\s+)?(`{3,}|~{3,})/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

/** Width of the leading whitespace; one tab counts as four spaces. */
export function widthOf(line: string): number {
  return (/^[ \t]*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;
}

export function classifyLines(lines: readonly string[]): OutlineLine[] {
  const close = lines[0]?.trim() === "---" ? lines.findIndex((line, i) => i > 0 && line.trim() === "---") : -1;
  let fence: { mark: string; width: number } | null = null;
  return lines.map((line, i): OutlineLine => {
    const width = widthOf(line);
    if (i <= close) return { kind: "skip", width };
    if (fence !== null) {
      const result: OutlineLine = { kind: "code", width: fence.width };
      const end = line.trim();
      if (end.startsWith(fence.mark) && end === (fence.mark[0] ?? "").repeat(end.length)) fence = null;
      return result;
    }
    const open = FENCE.exec(line);
    if (open !== null) {
      const onBullet = open[1] !== undefined;
      // A fence on a bullet belongs to that bullet, so its block sits one step deeper.
      fence = { mark: open[2] ?? "```", width: onBullet ? width + 1 : width };
      return { kind: onBullet ? "content" : "code", width };
    }
    return { kind: RULE.test(line) ? "skip" : "content", width };
  });
}

/** The detail line that names the note a leaf came from: "From [[Note title]]". Study cards do not show it. */
const SOURCE_LINE = /^\s*From \[\[([^[\]]+)\]\]\s*$/;

/** The note title in a source line, or null when the line is something else. */
export function readSourceLine(line: string): string | null {
  return SOURCE_LINE.exec(line)?.[1]?.trim() ?? null;
}

/** The text of a source line for a note title. */
export function sourceLineOf(title: string): string {
  return `From [[${title}]]`;
}

/** A whole line that holds one embed of an image file: "![[name.png|alt text|300]]". */
const PICTURE_LINE = /^\s*!\[\[([^[\]|#^]+\.(?:png|jpe?g|gif|webp|svg))((?:\|[^[\]|]*)*)\]\]\s*$/i;
/** A size after the bar: "300" or "300x200". The card ignores it. */
const SIZE = /^\d+(x\d+)?$/;

/** The picture in a line, or null when the line is something else. An embed of a note or a pdf is not a picture. */
export function readPictureLine(line: string): PictureRef | null {
  const match = PICTURE_LINE.exec(line);
  if (match === null) return null;
  const name = (match[1] ?? "").trim();
  const parts = (match[2] ?? "").split("|").slice(1).map((part) => part.trim());
  return { name, alt: parts.find((part) => part !== "" && !SIZE.test(part)) ?? "" };
}

