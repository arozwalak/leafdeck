import { readSetting } from "./config-error.ts";
import { DEFAULT_DAYS } from "./priming-rules.ts";
import { DEFAULT_RETENTION_SETTINGS, MAX_DAYS, MAX_PERCENT, MIN_DAYS, MIN_PERCENT, readRetentionConfig } from "./retention-rules.ts";

/** The settings the user can change in the app. Retentions are percents, intervals are days. */
export interface StudySettings {
  newPerDay: number;
  retentionLow: number;
  retentionMedium: number;
  retentionHigh: number;
  maxIntervalDays: number;
  primingEnabled: boolean;
  primingDays: number;
}

export type StudyKey = keyof StudySettings;

/** Where a value comes from: saved in the app, set in the environment, or the built-in default. */
export type Source = "saved" | "env" | "default";

export interface ResolvedSettings {
  values: StudySettings;
  sources: Record<StudyKey, Source>;
}

type Field =
  | { kind: "percent" }
  | { kind: "days" }
  | { kind: "count"; min: number }
  | { kind: "switch" };

const FIELDS: Readonly<Record<StudyKey, Field>> = {
  newPerDay: { kind: "count", min: 0 },
  retentionLow: { kind: "percent" },
  retentionMedium: { kind: "percent" },
  retentionHigh: { kind: "percent" },
  maxIntervalDays: { kind: "days" },
  primingEnabled: { kind: "switch" },
  primingDays: { kind: "count", min: 1 },
};

const KEYS = Object.keys(FIELDS) as StudyKey[];

/** The setting names in the order the screen shows them. */
export const STUDY_KEYS: readonly StudyKey[] = KEYS;

/** What the screen needs to draw a setting and to explain its limits. */
export interface FieldInfo {
  kind: "count" | "percent" | "days" | "switch";
  min?: number;
  max?: number;
}

export function describeField(key: StudyKey): FieldInfo {
  const field = FIELDS[key];
  switch (field.kind) {
    case "percent":
      return { kind: "percent", min: MIN_PERCENT, max: MAX_PERCENT };
    case "days":
      return { kind: "days", min: MIN_DAYS, max: MAX_DAYS };
    case "count":
      return { kind: "count", min: field.min };
    case "switch":
      return { kind: "switch" };
  }
}

/** Fresh leaves that enter the queue each day. */
export const DEFAULT_NEW_PER_DAY = 10;

const percentOf = (fraction: number): number => Math.round(fraction * 100);

export const STUDY_DEFAULTS: Readonly<StudySettings> = {
  newPerDay: DEFAULT_NEW_PER_DAY,
  retentionLow: percentOf(DEFAULT_RETENTION_SETTINGS.low),
  retentionMedium: percentOf(DEFAULT_RETENTION_SETTINGS.medium),
  retentionHigh: percentOf(DEFAULT_RETENTION_SETTINGS.high),
  maxIntervalDays: DEFAULT_RETENTION_SETTINGS.maxIntervalDays,
  primingEnabled: true,
  primingDays: DEFAULT_DAYS,
};

/** The message for a value that does not fit the field, or null when it fits. */
function problem(key: StudyKey, value: unknown): string | null {
  const field = FIELDS[key];
  switch (field.kind) {
    case "percent":
      return typeof value === "number" && Number.isFinite(value) && value >= MIN_PERCENT && value <= MAX_PERCENT
        ? null
        : `${key} must be a number from ${MIN_PERCENT} to ${MAX_PERCENT} (a percent).`;
    case "days":
      return typeof value === "number" && Number.isInteger(value) && value >= MIN_DAYS && value <= MAX_DAYS
        ? null
        : `${key} must be a whole number of days from ${MIN_DAYS} to ${MAX_DAYS}.`;
    case "count":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= field.min
        ? null
        : `${key} must be a whole number, ${field.min} or more.`;
    case "switch":
      return typeof value === "boolean" ? null : `${key} must be true or false.`;
  }
}

/** The value for each setting: saved in the app first, then the environment, then the default. A saved value that does not fit is ignored. */
export function resolveSettings(saved: Readonly<Record<string, unknown>>, env: Readonly<Partial<StudySettings>>): ResolvedSettings {
  const values: Record<string, unknown> = {};
  const sources: Record<string, Source> = {};
  for (const key of KEYS) {
    const fromSaved = saved[key];
    const fromEnv = env[key];
    if (fromSaved !== undefined && problem(key, fromSaved) === null) {
      values[key] = fromSaved;
      sources[key] = "saved";
    } else if (fromEnv !== undefined) {
      values[key] = fromEnv;
      sources[key] = "env";
    } else {
      values[key] = STUDY_DEFAULTS[key];
      sources[key] = "default";
    }
  }
  return { values: values as unknown as StudySettings, sources: sources as Record<StudyKey, Source> };
}

/**
 * The settings that the environment sets. A bad retention or maximum interval is a ConfigError
 * (the start stops). A bad new-per-day or priming-days value is ignored, as it always was.
 */
export function envOverrides(env: Readonly<Record<string, string | undefined>>): Partial<StudySettings> {
  // The reader checks the four retention variables and throws for a bad one.
  readRetentionConfig(env);
  const out: Partial<StudySettings> = {};
  const number = (name: string): number | undefined => {
    const text = readSetting(env, name);
    return text === undefined ? undefined : Number(text);
  };
  const retentionLow = number("LEAFDECK_RETENTION_LOW");
  if (retentionLow !== undefined) out.retentionLow = retentionLow;
  const retentionMedium = number("LEAFDECK_RETENTION_MEDIUM");
  if (retentionMedium !== undefined) out.retentionMedium = retentionMedium;
  const retentionHigh = number("LEAFDECK_RETENTION_HIGH");
  if (retentionHigh !== undefined) out.retentionHigh = retentionHigh;
  const maxIntervalDays = number("LEAFDECK_MAX_INTERVAL_DAYS");
  if (maxIntervalDays !== undefined) out.maxIntervalDays = maxIntervalDays;
  const newPerDay = number("LEAFDECK_NEW_PER_DAY");
  if (newPerDay !== undefined && problem("newPerDay", newPerDay) === null) out.newPerDay = newPerDay;
  const primingDays = number("LEAFDECK_PRIMING_DAYS");
  if (primingDays !== undefined && problem("primingDays", primingDays) === null) out.primingDays = primingDays;
  const priming = readSetting(env, "LEAFDECK_PRIMING");
  if (priming !== undefined) out.primingEnabled = priming.toLowerCase() !== "off";
  return out;
}

/** Low must not be above medium, and medium must not be above high. The message is on the field that is out of order. */
export function orderErrors(values: StudySettings): Record<string, string> {
  const errors: Record<string, string> = {};
  if (values.retentionLow > values.retentionMedium) errors["retentionLow"] = "retentionLow must not be above retentionMedium.";
  if (values.retentionMedium > values.retentionHigh) errors["retentionMedium"] = "retentionMedium must not be above retentionHigh.";
  return errors;
}

/** The result of checking a change from the screen: what to save and what to reset, or a message for each bad field. */
export type ChangeCheck =
  | { ok: true; set: Partial<StudySettings>; reset: StudyKey[] }
  | { ok: false; errors: Record<string, string> };

/** Checks a change. A key with the value null is reset. One bad field rejects the whole change. */
export function validateChange(change: Readonly<Record<string, unknown>>): ChangeCheck {
  const set: Record<string, unknown> = {};
  const reset: StudyKey[] = [];
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(change)) {
    if (!(KEYS as string[]).includes(key)) {
      errors[key] = `${key} is not a setting.`;
      continue;
    }
    const studyKey = key as StudyKey;
    if (value === null) {
      reset.push(studyKey);
      continue;
    }
    const message = problem(studyKey, value);
    if (message === null) set[key] = value;
    else errors[key] = message;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, set: set as Partial<StudySettings>, reset };
}
