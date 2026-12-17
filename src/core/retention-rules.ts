import { ConfigError, readSetting } from "./config-error.ts";

/** The yield of a leaf, after inheritance. */
export type YieldName = "low" | "medium" | "high";

/** The difficulty of a leaf, after inheritance: 1 (not difficult) to 5 (very difficult). */
export type Difficulty = 1 | 2 | 3 | 4 | 5;

/** What the retention rule reads. Retentions are fractions: 0.9 means 90 percent. */
export interface RetentionSettings {
  /** The retention of a medium-difficulty leaf, by yield. */
  low: number;
  medium: number;
  high: number;
  /** No interval is longer than this many days. */
  maxIntervalDays: number;
}

/** The leaf data that sets its retention. */
export interface RetentionInput {
  yield: YieldName;
  difficulty: Difficulty;
}

const MIDDLE_DIFFICULTY = 3;
/** Each difficulty step from 3 adds or removes one point of retention. */
const STEP = 0.01;
/** The result never leaves this range. */
const FLOOR = 0.83;
const CEILING = 0.95;

const DEFAULT_PERCENT: Readonly<Record<YieldName, number>> = { low: 85, medium: 90, high: 93 };
const DEFAULT_MAX_INTERVAL_DAYS = 365;

/** The settings when nothing is set: 85, 90 and 93 percent, and a 365-day maximum interval. */
export const DEFAULT_RETENTION_SETTINGS: RetentionSettings = {
  low: DEFAULT_PERCENT.low / 100,
  medium: DEFAULT_PERCENT.medium / 100,
  high: DEFAULT_PERCENT.high / 100,
  maxIntervalDays: DEFAULT_MAX_INTERVAL_DAYS,
};
/** A base retention is a percent in this range. */
export const MIN_PERCENT = 70;
export const MAX_PERCENT = 99;
/** The maximum interval is a whole number of days in this range. */
export const MIN_DAYS = 30;
export const MAX_DAYS = 36_500;

/** The target retention of a leaf: the base for its yield, one point per difficulty step from 3, clamped to 83 to 95 percent. */
export function retentionFor(input: RetentionInput, settings: RetentionSettings): number {
  const raw = settings[input.yield] + (input.difficulty - MIDDLE_DIFFICULTY) * STEP;
  // Rounding keeps equal inputs equal: 0.93 - 0.02 is 0.9100000000000001 in floating point.
  return Math.round(Math.min(CEILING, Math.max(FLOOR, raw)) * 10_000) / 10_000;
}

/** Reads the four settings from the environment. A bad value stops the start with a ConfigError. */
export function readRetentionConfig(env: Readonly<Record<string, string | undefined>>): RetentionSettings {
  const percent = (name: string, fallback: number): number => {
    const text = readSetting(env, name);
    if (text === undefined) return fallback;
    const value = Number(text);
    if (!Number.isFinite(value) || value < MIN_PERCENT || value > MAX_PERCENT) {
      throw new ConfigError(
        `${name} is ${JSON.stringify(text)}.`,
        `It is a percent from ${MIN_PERCENT} to ${MAX_PERCENT}, such as ${fallback}. A fraction like 0.93 does not work.`,
        `Set ${name} to a number from ${MIN_PERCENT} to ${MAX_PERCENT}, or remove it to use ${fallback}.`,
      );
    }
    return value;
  };
  const days = (name: string, fallback: number): number => {
    const text = readSetting(env, name);
    if (text === undefined) return fallback;
    const value = Number(text);
    if (!Number.isInteger(value) || value < MIN_DAYS || value > MAX_DAYS) {
      throw new ConfigError(
        `${name} is ${JSON.stringify(text)}.`,
        `It is a whole number of days from ${MIN_DAYS} to ${MAX_DAYS}.`,
        `Set ${name} to a whole number from ${MIN_DAYS} to ${MAX_DAYS}, or remove it to use ${fallback}.`,
      );
    }
    return value;
  };
  return {
    low: percent("LEAFDECK_RETENTION_LOW", DEFAULT_PERCENT.low) / 100,
    medium: percent("LEAFDECK_RETENTION_MEDIUM", DEFAULT_PERCENT.medium) / 100,
    high: percent("LEAFDECK_RETENTION_HIGH", DEFAULT_PERCENT.high) / 100,
    maxIntervalDays: days("LEAFDECK_MAX_INTERVAL_DAYS", DEFAULT_MAX_INTERVAL_DAYS),
  };
}
