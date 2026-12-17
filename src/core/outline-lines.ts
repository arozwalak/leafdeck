/**
 * Sorts the lines of a tree file. The reader and the editor use the same rule,
 * so a line that one skips is a line that the other never changes.
 */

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
