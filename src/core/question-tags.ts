import type { Stage } from "./review-queue.ts";
import type { CustomType } from "../ports/question-types.ts";
import type { LeafRow, QuestionTag } from "../ports/vault-store.ts";

/** A stored question type: a built-in id ("why") or the name of a custom type. "recall" is the plain card. */
export type QuestionKind = string;

/** Tag names of the built-in types, and the type each one stands for. */
const BUILT_IN_OF_NAME: Readonly<Record<string, QuestionKind>> = {
  recall: "recall",
  "true-or-false": "true-false",
  "multiple-choice": "multiple-choice",
  why: "why",
  case: "case",
};

/** The tag names of the built-in types, as the user types them after /q_. The stored id "true-false" is not one of them. */
export const BUILT_IN_TAG_NAMES: readonly string[] = Object.keys(BUILT_IN_OF_NAME);

/** Every built-in type, the list that applies when no tag says otherwise. */
const BUILT_IN_KINDS: readonly QuestionKind[] = ["recall", "true-false", "multiple-choice", "why", "case"];

/** Names a custom type may not take: the built-in tag names and the stored type ids. */
export const RESERVED_NAMES: readonly string[] = ["recall", "true-or-false", "true-false", "multiple-choice", "why", "case"];

/** One question tag: "/q_" then comma-separated names, with a "+" before the names to add. */
export const QUESTION_TAG = /\/q_(\+?)(\S*)\s*/;

/** Reads the matched parts of a question tag. Names are lowercase; whether they exist is decided later. */
export function parseQuestionTag(plus: string, names: string): QuestionTag {
  const list: string[] = [];
  for (const name of names.toLowerCase().split(",")) if (name !== "" && !list.includes(name)) list.push(name);
  return { mode: plus === "+" ? "add" : "replace", names: list };
}

/** The type a tag name stands for, or null when no built-in or custom type has that name. */
function kindOfName(name: string, customs: readonly CustomType[]): QuestionKind | null {
  return BUILT_IN_OF_NAME[name] ?? customs.find((custom) => custom.name === name)?.name ?? null;
}

/** The leaf and its ancestors, nearest first. */
export function walkUp(leaf: LeafRow, rows: readonly LeafRow[]): LeafRow[] {
  const byId = new Map(rows.filter((row) => row.id !== null).map((row) => [row.id as string, row]));
  const path: LeafRow[] = [];
  for (let cursor: LeafRow | undefined = leaf; cursor !== undefined; cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)) path.push(cursor);
  return path;
}

/** The types a leaf may use: its own tag, else the nearest ancestor's, built up from the top. */
export function allowedKinds(leaf: LeafRow, rows: readonly LeafRow[], customs: readonly CustomType[]): QuestionKind[] {
  let kinds: QuestionKind[] = [...BUILT_IN_KINDS, ...customs.filter((custom) => custom.isDefault).map((custom) => custom.name)];
  for (const row of walkUp(leaf, rows).reverse()) {
    const tag = row.questionTag;
    if (tag === undefined) continue;
    const named = tag.names.map((name) => kindOfName(name, customs)).filter((kind): kind is QuestionKind => kind !== null);
    // A tag with no valid name does nothing.
    if (named.length === 0) continue;
    kinds = tag.mode === "replace" ? [...new Set(named)] : [...kinds, ...named.filter((kind) => !kinds.includes(kind))];
  }
  return kinds;
}

/** Names in the tags of the leaf or its ancestors that no built-in or custom type has. Nearest bullet first. */
export function unknownNames(leaf: LeafRow, rows: readonly LeafRow[], customs: readonly CustomType[]): Array<{ rowId: string | null; name: string }> {
  return walkUp(leaf, rows).flatMap((row) =>
    (row.questionTag?.names ?? []).filter((name) => kindOfName(name, customs) === null).map((name) => ({ rowId: row.id, name })),
  );
}

/** How a type shows: "reveal" (model answer), "choice" (options), or "plain" (the recall card). */
export function shapeOf(kind: QuestionKind, customs: readonly CustomType[]): "reveal" | "choice" | "plain" {
  if (kind === "recall") return "plain";
  if (kind === "why" || kind === "case") return "reveal";
  return customs.find((custom) => custom.name === kind)?.shape ?? "choice";
}

/** Which built-in types belong to which stage. The order is the order of a random pick. */
const STAGE_KINDS: Readonly<Record<Stage, readonly QuestionKind[]>> = {
  new: ["recall", "true-false"],
  learning: ["why", "multiple-choice"],
  solid: ["case"],
};

const STAGE_ORDER: readonly Stage[] = ["new", "learning", "solid"];

/**
 * Takes the allowed types of the stage (built-ins first, then custom types in note order) and
 * picks one at random. When the stage has none, the nearest stage that has one decides; two
 * stages equally near: the earlier one. Returns null when no stage has an allowed type.
 */
export function pickKind(stage: Stage, allowed: readonly QuestionKind[], random: () => number, customs: readonly CustomType[]): QuestionKind | null {
  const at = STAGE_ORDER.indexOf(stage);
  for (let distance = 0; distance < STAGE_ORDER.length; distance++) {
    for (const index of distance === 0 ? [at] : [at - distance, at + distance]) {
      const there = STAGE_ORDER[index];
      if (there === undefined) continue;
      const pool = [...STAGE_KINDS[there], ...customs.filter((custom) => custom.stage === there).map((custom) => custom.name)].filter((kind) => allowed.includes(kind));
      if (pool.length === 0) continue;
      return pool.length === 1 ? (pool[0] as QuestionKind) : (pool[Math.floor(random() * pool.length)] as QuestionKind);
    }
  }
  return null;
}
