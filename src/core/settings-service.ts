import type { SettingsStore } from "../ports/settings-store.ts";
import type { StoredSettingsSource } from "./settings-source.ts";
import { describeField, orderErrors, STUDY_DEFAULTS, STUDY_KEYS, validateChange, type FieldInfo, type Source, type StudyKey } from "./study-settings.ts";

/** One setting as the screen shows it: the value now, the built-in default, where the value comes from, and the limits. */
export interface SettingField extends FieldInfo {
  value: number | boolean;
  default: number | boolean;
  /** What a reset would give: the value from the environment if it sets one, else the default. */
  fallback: number | boolean;
  source: Source;
}

export interface SettingsReport {
  settings: Record<StudyKey, SettingField>;
}

/** The result of a save: the new report, or a message for each bad field (nothing was saved). */
export type SaveOutcome = { ok: true; report: SettingsReport } | { ok: false; errors: Record<string, string> };

export interface SettingsServiceOptions {
  store: SettingsStore;
  source: Pick<StoredSettingsSource, "resolved" | "resolvedWith">;
}

/** Shows the study settings to the screen and saves the user's changes. */
export class SettingsService {
  private readonly store: SettingsStore;
  private readonly source: Pick<StoredSettingsSource, "resolved" | "resolvedWith">;

  constructor(options: SettingsServiceOptions) {
    this.store = options.store;
    this.source = options.source;
  }

  async read(): Promise<SettingsReport> {
    const { values, sources } = await this.source.resolved();
    const fallbacks = this.source.resolvedWith({}).values;
    const settings: Record<string, SettingField> = {};
    for (const key of STUDY_KEYS) {
      settings[key] = { value: values[key], default: STUDY_DEFAULTS[key], fallback: fallbacks[key], source: sources[key], ...describeField(key) };
    }
    return { settings: settings as Record<StudyKey, SettingField> };
  }

  /** Saves the keys of the change and resets the keys that are null. One bad field rejects all of it. */
  async save(change: Readonly<Record<string, unknown>>): Promise<SaveOutcome> {
    const checked = await checkChange(this.store, this.source, change);
    if (!checked.ok) return checked;
    await this.store.apply({ set: checked.set, remove: checked.reset });
    return { ok: true, report: await this.read() };
  }
}

/** A change that passed every check, with the saved settings as they would be after it. */
export type CheckedChange = { ok: true; set: Record<string, number | boolean>; reset: string[]; next: Record<string, unknown> } | { ok: false; errors: Record<string, string> };

/** Checks a change as a save would: the limits of each field, and the order of the retention numbers. Writes nothing. */
export async function checkChange(store: Pick<SettingsStore, "readAll">, source: Pick<StoredSettingsSource, "resolvedWith">, change: Readonly<Record<string, unknown>>): Promise<CheckedChange> {
  const checked = validateChange(change);
  if (!checked.ok) return { ok: false, errors: checked.errors };
  // Judge the numbers as they would be after the save, not the change alone.
  const next: Record<string, unknown> = { ...(await store.readAll()), ...checked.set };
  for (const key of checked.reset) delete next[key];
  const touchesRetention = [...Object.keys(checked.set), ...checked.reset].some((key) => key.startsWith("retention"));
  if (touchesRetention) {
    const errors = orderErrors(source.resolvedWith(next).values);
    if (Object.keys(errors).length > 0) return { ok: false, errors };
  }
  return { ok: true, set: checked.set as Record<string, number | boolean>, reset: checked.reset, next };
}
