import type { PrimingConfig } from "./priming-rules.ts";
import type { RetentionSettings } from "./retention-rules.ts";
import type { SettingsStore } from "../ports/settings-store.ts";
import { resolveSettings, STUDY_DEFAULTS, type ResolvedSettings, type StudySettings } from "./study-settings.ts";

/** The study settings in the shape the services use. Retentions are fractions here, percents in StudySettings. */
export interface LiveSettings {
  newPerDay: number;
  retention: RetentionSettings;
  priming: PrimingConfig;
}

/** What a service needs from the settings: only the parts it reads. It asks on every call. */
export interface SettingsView<K extends keyof LiveSettings> {
  current(): Promise<Pick<LiveSettings, K>>;
}

export type SettingsSource = SettingsView<keyof LiveSettings>;

export function liveSettingsOf(values: StudySettings): LiveSettings {
  return {
    newPerDay: values.newPerDay,
    retention: {
      low: values.retentionLow / 100,
      medium: values.retentionMedium / 100,
      high: values.retentionHigh / 100,
      maxIntervalDays: values.maxIntervalDays,
    },
    priming: { enabled: values.primingEnabled, days: values.primingDays },
  };
}

/** Settings that never change: the defaults, with the parts a caller sets. For tests and for a service that needs no screen. */
export function fixedSettings(overrides: Partial<LiveSettings> = {}): SettingsSource {
  const live: LiveSettings = { ...liveSettingsOf(STUDY_DEFAULTS), ...overrides };
  return { current: async () => live };
}

/** The settings of the running app: what the user saved, else the environment, else the default. Read on every call. */
export class StoredSettingsSource implements SettingsSource {
  private readonly store: SettingsStore;
  private readonly env: Readonly<Partial<StudySettings>>;

  constructor(store: SettingsStore, env: Readonly<Partial<StudySettings>>) {
    this.store = store;
    this.env = env;
  }

  /** Each value with the place it comes from, for the settings screen. */
  async resolved(): Promise<ResolvedSettings> {
    return resolveSettings(await this.store.readAll(), this.env);
  }

  /** The values that would apply if the saved settings were these. Used to check a change before it is saved. */
  resolvedWith(saved: Readonly<Record<string, unknown>>): ResolvedSettings {
    return resolveSettings(saved, this.env);
  }

  async current(): Promise<LiveSettings> {
    return liveSettingsOf((await this.resolved()).values);
  }
}
