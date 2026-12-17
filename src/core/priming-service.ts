import { createHash } from "node:crypto";

import { effectiveHistory } from "./leaf-history.ts";
import { shouldPrime } from "./priming-rules.ts";
import { trailOf } from "./question-service.ts";
import type { SettingsView } from "./settings-source.ts";
import type { ExplanationEditor } from "../ports/explanation-editor.ts";
import type { PrimingStore } from "../ports/priming-store.ts";
import type { PrimingWriter } from "../ports/priming-writer.ts";
import type { ReviewLog } from "../ports/review-log.ts";
import type { VaultStore } from "../ports/vault-store.ts";

export interface PrimingServiceOptions {
  vault: VaultStore;
  editor: ExplanationEditor;
  store: PrimingStore;
  log: ReviewLog;
  writer: PrimingWriter;
  /** The priming switch and gap. Read on every call, so a change in the app applies at once. */
  settings: SettingsView<"priming">;
  /** The clock. Injected for tests. */
  now?: () => Date;
  /** Gets a line about a skipped priming. Defaults to the console. */
  onError?: (message: string) => void;
}

/** The text of a priming screen, and whose it is. Only the app's own text may be flagged. */
export interface Priming {
  text: string;
  source: "yours" | "app";
}

/** Turns model text into plain lines: no list markers, fences, rules or block ids, one line per line. */
function plainLines(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^([-*+]\s+|\d+[.)]\s+)/, "").replace(/\s\^[a-z0-9-]+$/, "").trim())
    .filter((line) => line !== "" && !/^(`{3,}|~{3,})/.test(line) && !/^([-*_])(\s*\1){2,}$/.test(line))
    .join("\n");
}

/** Fingerprint of explanation text as the reader returns it: lines trimmed, one per line. */
function fingerprintOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Fingerprint of the leaf text an explanation was written from. */
function bodyKeyOf(trail: readonly string[], body: string): string {
  return createHash("sha256").update(JSON.stringify([trail, body])).digest("hex");
}

/** Picks the priming text of a leaf: the user's own, the app's earlier text, or a new one from the model. */
export class PrimingService {
  private readonly vault: VaultStore;
  private readonly editor: ExplanationEditor;
  private readonly store: PrimingStore;
  private readonly writer: PrimingWriter;
  private readonly log: ReviewLog;
  private readonly settings: SettingsView<"priming">;
  private readonly now: () => Date;
  private readonly onError: (message: string) => void;
  /** Requests in progress by leaf, so a double request makes one model call. */
  private readonly pending = new Map<string, Promise<Priming | null>>();

  constructor(options: PrimingServiceOptions) {
    this.vault = options.vault;
    this.editor = options.editor;
    this.store = options.store;
    this.writer = options.writer;
    this.log = options.log;
    this.settings = options.settings;
    this.now = options.now ?? (() => new Date());
    this.onError = options.onError ?? ((message) => console.error(message));
  }

  /** The explanation to show on the answer side: the user's text, or the app's text while it is fresh. Never writes. */
  async explanationFor(input: { treeId: string; leafId: string }): Promise<Priming | null> {
    const tree = await this.vault.readTree(input.treeId);
    const leaf = tree.leaves.find((row) => row.id === input.leafId);
    if (leaf?.explanation === undefined) return null;
    const kind = await this.kindOf(input.leafId, leaf.explanation, bodyKeyOf(trailOf(leaf, tree.leaves), leaf.body));
    return kind === "stale" ? null : { text: leaf.explanation, source: kind };
  }

  /**
   * Deletes the app's own text under the leaf and keeps it, with the reason, for the next text.
   * Returns false, and changes nothing, when the text is the user's, was edited, or is not there.
   */
  async flag(input: { treeId: string; leafId: string; reason: string }): Promise<boolean> {
    const tree = await this.vault.readTree(input.treeId);
    const leaf = tree.leaves.find((row) => row.id === input.leafId);
    if (leaf?.explanation === undefined) return false;
    const owned = await this.store.written(input.leafId);
    if (owned === null || owned.fingerprint !== fingerprintOf(leaf.explanation)) return false;
    await this.editor.clearExplanation({ treeId: input.treeId, leafId: input.leafId });
    // One short line: the reason goes into a prompt.
    await this.store.flag(input.leafId, leaf.explanation, input.reason.replace(/\s+/g, " ").trim().slice(0, 200), this.now());
    return true;
  }

  /** Whose the explanation text is: the user's, the app's own and fresh, or the app's own but written for an older wording. */
  private async kindOf(leafId: string, explanation: string, bodyKey: string): Promise<"yours" | "app" | "stale"> {
    const owned = await this.store.written(leafId);
    // The app's text is the one that still matches the fingerprint; anything else is the user's.
    if (owned === null || owned.fingerprint !== fingerprintOf(explanation)) return "yours";
    return owned.bodyKey === bodyKey ? "app" : "stale";
  }

  /** Records that the priming screen showed for the leaf. Call it when the reader sees the screen, not before. */
  async shown(leafId: string): Promise<void> {
    await this.store.markPrimed(leafId, this.now());
  }

  /** The priming of this leaf, or null when it needs none or no text could be made. Never rejects on a model or file failure. */
  primingFor(input: { treeId: string; leafId: string }): Promise<Priming | null> {
    const key = `${input.treeId} ${input.leafId}`;
    const running = this.pending.get(key);
    if (running !== undefined) return running;
    const job = this.makePriming(input).finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }

  private async makePriming(input: { treeId: string; leafId: string }): Promise<Priming | null> {
    const tree = await this.vault.readTree(input.treeId);
    const leaf = tree.leaves.find((row) => row.id === input.leafId);
    if (leaf === undefined) return null;
    const grades = effectiveHistory(await this.log.readAll()).get(input.leafId) ?? [];
    const lastPrimedAt = await this.store.lastPrimedAt(input.leafId);
    if (!shouldPrime({ leaf, rows: tree.leaves, grades, lastPrimedAt, now: this.now().toISOString(), config: (await this.settings.current()).priming })) return null;
    const trail = trailOf(leaf, tree.leaves);
    if (leaf.explanation !== undefined) {
      const kind = await this.kindOf(input.leafId, leaf.explanation, bodyKeyOf(trail, leaf.body));
      if (kind !== "stale") return { text: leaf.explanation, source: kind };
    }
    const avoid = await this.store.flagged(input.leafId);
    try {
      const text = plainLines(await this.writer.write({ trail, body: leaf.body, avoid }));
      await this.editor.setExplanation({ treeId: input.treeId, leafId: input.leafId, text });
      await this.store.rememberWritten(input.leafId, { fingerprint: fingerprintOf(text), bodyKey: bodyKeyOf(trail, leaf.body) });
      return { text, source: "app" };
    } catch (error) {
      this.onError(`priming for ${input.leafId} skipped: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
