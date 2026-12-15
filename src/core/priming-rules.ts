import { readSetting } from "./config-error.ts";
import type { ReviewEvent } from "../ports/review-log.ts";
import { walkUp } from "./question-tags.ts";
import type { LeafRow } from "../ports/vault-store.ts";

/** The switches of priming. */
export interface PrimingConfig {
  /** False when the kill switch is on: no leaf is primed. */
  enabled: boolean;
  /** Priming shows at most once in this many days per leaf. */
  days: number;
}

export interface PrimingQuestion {
  leaf: LeafRow;
  /** Every row of the tree, for tag inheritance and the branch check. */
  rows: readonly LeafRow[];
  /** The grades that still count for this leaf, oldest first (start over already applied). */
  grades: readonly ReviewEvent[];
  /** ISO instant when priming last showed for this leaf, or null. */
  lastPrimedAt: string | null;
  /** ISO instant of the question. */
  now: string;
  config: PrimingConfig;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the leaf needs a priming screen now. Pure: no I/O. */
export function shouldPrime(question: PrimingQuestion): boolean {
  if (!question.config.enabled) return false;
  if (question.rows.some((row) => row.parentId !== null && row.parentId === question.leaf.id)) return false;
  if (!tagAllows(question.leaf, question.rows)) return false;
  const latest = question.grades.at(-1);
  if (latest !== undefined && latest.grade !== "again") return false;
  if (question.lastPrimedAt !== null) {
    const waited = Date.parse(question.now) - Date.parse(question.lastPrimedAt);
    if (waited < question.config.days * DAY_MS) return false;
  }
  return true;
}

/** The closest priming tag, on the leaf or above it, decides. No tag means on. */
function tagAllows(leaf: LeafRow, rows: readonly LeafRow[]): boolean {
  const nearest = walkUp(leaf, rows).find((row) => row.primingTag !== undefined);
  return nearest?.primingTag !== "off";
}

const DEFAULT_DAYS = 7;

/** Reads the switches from the environment: LEAFDECK_PRIMING=off and LEAFDECK_PRIMING_DAYS (whole days, at least 1). */
export function readPrimingConfig(env: Readonly<Record<string, string | undefined>>): PrimingConfig {
  const days = Number(env["LEAFDECK_PRIMING_DAYS"]);
  return {
    enabled: readSetting(env, "LEAFDECK_PRIMING")?.toLowerCase() !== "off",
    days: Number.isInteger(days) && days >= 1 ? days : DEFAULT_DAYS,
  };
}
