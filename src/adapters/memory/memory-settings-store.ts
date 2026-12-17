import type { SettingValue, SettingsChange, SettingsStore } from "../../ports/settings-store.ts";

/** Fake that keeps the settings in memory. */
export class MemorySettingsStore implements SettingsStore {
  private values = new Map<string, SettingValue>();

  async readAll(): Promise<Readonly<Record<string, SettingValue>>> {
    return Object.fromEntries(this.values);
  }

  async apply(change: SettingsChange): Promise<void> {
    const next = new Map(this.values);
    for (const key of change.remove) next.delete(key);
    for (const [key, value] of Object.entries(change.set)) next.set(key, value);
    this.values = next;
  }
}
