/** A saved setting is a number or a true/false switch. */
export type SettingValue = number | boolean;

/** What one save does: keys to write and keys to delete. */
export interface SettingsChange {
  set: Readonly<Record<string, SettingValue>>;
  remove: readonly string[];
}

/**
 * Keeps the settings the user changed in the app. It stores keys and values and knows nothing
 * about what a key means. A key that was never saved is not in the answer.
 */
export interface SettingsStore {
  readAll(): Promise<Readonly<Record<string, SettingValue>>>;
  /** Writes and deletes in one step: all of it lands or none of it. Deleting a missing key is fine. */
  apply(change: SettingsChange): Promise<void>;
}
