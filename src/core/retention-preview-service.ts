import type { SettingsStore } from "../ports/settings-store.ts";
import { compareDueDates, type DatedLeaf, type DueComparison } from "./retention-preview.ts";
import type { RetentionSettings } from "./retention-rules.ts";
import { checkChange } from "./settings-service.ts";
import { liveSettingsOf, type StoredSettingsSource } from "./settings-source.ts";

/** The preview of a change, or a message for each bad field. */
export type PreviewOutcome = { ok: true; preview: DueComparison } | { ok: false; errors: Record<string, string> };

export interface RetentionPreviewOptions {
  store: Pick<SettingsStore, "readAll">;
  source: Pick<StoredSettingsSource, "resolved" | "resolvedWith">;
  queue: { allDueDates(retention: RetentionSettings): Promise<DatedLeaf[]> };
  /** The instant that "due now" is judged against. */
  now: () => string;
}

/** Shows how a change of the study settings would move the due dates, before it is saved. Writes nothing. */
export class RetentionPreviewService {
  private readonly options: RetentionPreviewOptions;

  constructor(options: RetentionPreviewOptions) {
    this.options = options;
  }

  async preview(change: Readonly<Record<string, unknown>>): Promise<PreviewOutcome> {
    const { store, source, queue, now } = this.options;
    const checked = await checkChange(store, source, change);
    if (!checked.ok) return checked;
    const current = liveSettingsOf((await source.resolved()).values).retention;
    const proposed = liveSettingsOf(source.resolvedWith(checked.next).values).retention;
    const [before, after] = [await queue.allDueDates(current), await queue.allDueDates(proposed)];
    return { ok: true, preview: compareDueDates(before, after, now()) };
  }
}
