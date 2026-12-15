import { createHash } from "node:crypto";

import { allowedKinds, pickKind, shapeOf, unknownNames } from "./question-tags.ts";
import { writeQuestion, type Question } from "./question-writer.ts";
import type { Stage } from "./review-queue.ts";
import type { Provider } from "../ports/provider.ts";
import type { FlaggedQuestion, QuestionStore, QuestionType, StoredQuestion } from "../ports/question-store.ts";
import type { CustomType, QuestionTypeSource } from "../ports/question-types.ts";
import type { LeafRow, VaultStore } from "../ports/vault-store.ts";

/** A question serves this many graded reviews, then a fresh one replaces it. */
const MAX_USES = 5;

export interface QuestionServiceOptions {
  vault: VaultStore;
  store: QuestionStore;
  provider: Provider;
  /** The custom types from the user's note. Without it, only the built-in types exist. */
  types?: QuestionTypeSource;
  /** Returns a number from 0 up to 1. Injected for tests. */
  random?: () => number;
  /** Gets a warning about a bad tag. Defaults to the console. */
  warn?: (message: string) => void;
}

export interface ServedQuestion extends Question {
  type: QuestionType;
  /** The model answer of a reveal card ("why", "case"). Choice cards have none. */
  reveal?: string;
}

/** "choice" serves only cards with options (old clients). "any" adds the reveal cards. */
export type Shapes = "choice" | "any";

/** Picks the question for a card, writes it when needed and keeps it. */
export class QuestionService {
  private readonly vault: VaultStore;
  private readonly store: QuestionStore;
  private readonly provider: Provider;
  private readonly types: QuestionTypeSource;
  private readonly random: () => number;
  private readonly warn: (message: string) => void;
  /** Tag warnings already given, so a leaf asked again does not repeat them. */
  private readonly warned = new Set<string>();
  /** Writes in progress by leaf, so a double request makes one model call. */
  private readonly pending = new Map<string, Promise<StoredQuestion | null>>();

  constructor(options: QuestionServiceOptions) {
    this.vault = options.vault;
    this.store = options.store;
    this.provider = options.provider;
    this.types = options.types ?? { load: async () => [] };
    this.random = options.random ?? Math.random;
    this.warn = options.warn ?? ((message) => console.warn(message));
  }

  /** The question for this leaf, or null for the plain card. A model failure never rejects. */
  async questionFor(input: { treeId: string; leafId: string; stage: Stage; shapes?: Shapes }): Promise<ServedQuestion | null> {
    const tree = await this.vault.readTree(input.treeId);
    const leaf = tree.leaves.find((row) => row.id === input.leafId);
    if (leaf === undefined || tree.leaves.some((row) => row.parentId === input.leafId)) return null;
    const customs = await this.types.load();
    this.warnAboutTags(leaf, tree.leaves, customs);
    // Old clients get cards with options only: reveal types stay out of their list.
    const allowed = allowedKinds(leaf, tree.leaves, customs).filter((kind) => input.shapes === "any" || shapeOf(kind, customs) !== "reveal");
    const kind = pickKind(input.stage, allowed, this.random, customs);
    // The plain card is the "recall" type, or what is left when no type fits.
    if (kind === null || kind === "recall") return null;
    const type: QuestionType = kind;

    const trail = trailOf(leaf, tree.leaves);
    const custom = customs.find((candidate) => candidate.name === type);
    // A custom type's instruction and shape are part of the fingerprint: editing them replaces its questions.
    const parts = custom === undefined ? [trail, leaf.body] : [trail, leaf.body, custom.instruction, custom.shape];
    const bodyKey = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const kept = await this.store.get(input.leafId);
    const same = kept !== null && kept.type === type && kept.bodyKey === bodyKey ? kept : null;
    if (same !== null && same.uses < MAX_USES) return this.serve(same, customs);
    const avoid = await this.store.flagged(input.leafId);
    const fresh = await this.write(input.leafId, type, bodyKey, { trail, body: leaf.body }, avoid, custom);
    // A worn question stays usable until a new one exists.
    const chosen = fresh ?? same;
    return chosen === null ? null : this.serve(chosen, customs);
  }

  /** Tells once about names in the leaf's own tags or its ancestors' that no type has. */
  private warnAboutTags(leaf: LeafRow, rows: readonly LeafRow[], customs: readonly CustomType[]): void {
    for (const { rowId, name } of unknownNames(leaf, rows, customs)) {
      const key = `${rowId} ${name}`;
      if (this.warned.has(key)) continue;
      this.warned.add(key);
      this.warn(`unknown question type "${name}" in the /q_ tag of ${rowId ?? "a bullet"}; ignored`);
    }
  }

  /** Counts one graded review against the leaf's question. */
  async used(leafId: string): Promise<void> {
    await this.store.used(leafId);
  }

  /** Drops the leaf's question for good. The reason is kept for the replacement's prompt. Returns false when there was none. */
  async flag(leafId: string, reason: string): Promise<boolean> {
    // One short line: the reason goes into a prompt.
    return this.store.flag(leafId, reason.replace(/\s+/g, " ").trim().slice(0, 200), new Date());
  }

  private write(
    leafId: string,
    type: QuestionType,
    bodyKey: string,
    text: { trail: string[]; body: string },
    avoid: readonly FlaggedQuestion[],
    custom: CustomType | undefined,
  ): Promise<StoredQuestion | null> {
    const key = `${leafId} ${type} ${bodyKey}`;
    const running = this.pending.get(key);
    if (running !== undefined) return running;
    const job = writeQuestion(this.provider, type, text, this.random() < 0.5, avoid, custom)
      .then(async (question) => {
        const row = { leafId, type, bodyKey, ...question };
        await this.store.put(row);
        return { ...row, uses: 0 };
      })
      .catch((error: unknown) => {
        console.error(`question for ${leafId} failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }

  /** Shuffles the options on every serve: models tend to put the right one first. A reveal card has no options. */
  private serve(stored: StoredQuestion, customs: readonly CustomType[]): ServedQuestion {
    if (shapeOf(stored.type, customs) === "reveal") {
      return { type: stored.type, question: stored.question, options: [], answer: -1, reveal: stored.options[0] as string };
    }
    const order = stored.options.map((_, index) => index);
    // True or false keeps its order: True first, False second.
    if (stored.type !== "true-false") {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [order[i], order[j]] = [order[j] as number, order[i] as number];
      }
    }
    return {
      type: stored.type,
      question: stored.question,
      options: order.map((index) => stored.options[index] as string),
      answer: order.indexOf(stored.answer),
    };
  }
}

/** Ancestor bodies, root first. */
export function trailOf(leaf: LeafRow, rows: readonly LeafRow[]): string[] {
  const byId = new Map(rows.filter((row) => row.id !== null).map((row) => [row.id as string, row]));
  const trail: string[] = [];
  let cursor = leaf.parentId === null ? undefined : byId.get(leaf.parentId);
  while (cursor !== undefined) {
    trail.unshift(cursor.body);
    cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId);
  }
  return trail;
}
