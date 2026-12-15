import { RESERVED_NAMES } from "./question-tags.ts";
import type { Stage } from "./review-queue.ts";
import type { CustomType, Shape } from "../ports/question-types.ts";

/** One "- key: value" line of a section. Other lines belong to the instruction. */
const KEY_LINE = /^-\s*(shape|stage|default)\s*:\s*(.*?)\s*$/i;

const SHAPES: readonly string[] = ["reveal", "choice"];
const STAGES: readonly string[] = ["new", "learning", "solid"];

/** The tag form of a heading: lowercase, runs of spaces become one dash. */
function tagName(heading: string): string {
  return heading.trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * Reads the types note. Each "## Name" section is one type; the "- key: value" lines set
 * shape, stage and default; the other lines are the instruction. A bad section is skipped
 * and reported, so one typo never hides the rest.
 */
export function parseTypesFile(text: string): { types: CustomType[]; problems: string[] } {
  const types: CustomType[] = [];
  const problems: string[] = [];
  const sections: Array<{ heading: string; lines: string[] }> = [];
  for (const line of text.split("\n")) {
    const heading = /^##\s+(.*?)\s*$/.exec(line);
    if (heading !== null) sections.push({ heading: heading[1] as string, lines: [] });
    else sections[sections.length - 1]?.lines.push(line);
  }
  for (const section of sections) {
    const label = `"${section.heading}"`;
    const keys = new Map<string, string>();
    const instruction: string[] = [];
    for (const line of section.lines) {
      const key = KEY_LINE.exec(line);
      if (key !== null) keys.set((key[1] as string).toLowerCase(), key[2] as string);
      else instruction.push(line);
    }
    const name = tagName(section.heading);
    const shape = (keys.get("shape") ?? "").toLowerCase();
    const stage = (keys.get("stage") ?? "").toLowerCase();
    const fault =
      name === "" || /[,+/\s]/.test(name) ? `${label}: the name cannot be empty or hold a comma, plus or slash`
      : RESERVED_NAMES.includes(name) ? `${label}: the name is a built-in type`
      : types.some((t) => t.name === name) ? `${label}: the name appears twice; the first one counts`
      : !SHAPES.includes(shape) ? `${label}: shape must be reveal or choice`
      : !STAGES.includes(stage) ? `${label}: stage must be new, learning or solid`
      : instruction.join("\n").trim() === "" ? `${label}: the instruction is empty`
      : "";
    if (fault !== "") {
      problems.push(fault);
      continue;
    }
    types.push({
      name,
      shape: shape as Shape,
      stage: stage as Stage,
      isDefault: ["on", "yes", "true"].includes((keys.get("default") ?? "off").toLowerCase()),
      instruction: instruction.join("\n").trim(),
    });
  }
  return { types, problems };
}
