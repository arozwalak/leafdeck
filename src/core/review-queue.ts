import type { ReviewLog } from "../ports/review-log.ts";
import { effectiveHistory } from "./leaf-history.ts";
import type { DatedLeaf } from "./retention-preview.ts";
import { retentionFor, type Difficulty, type RetentionSettings, type YieldName } from "./retention-rules.ts";
import { fixedSettings, type SettingsView } from "./settings-source.ts";
import type { Scheduler } from "../ports/scheduler.ts";
import type { LeafRow, VaultStore } from "../ports/vault-store.ts";

export interface ReviewQueueInput {
  treeId: string;
  /** ISO 8601 instant to evaluate the queue against. */
  now: string;
  /**
   * ISO 8601 instant to look ahead to. A leaf is due when its next due time is on or before it.
   * Defaults to now. The daily limit of fresh leaves still counts the day of now.
   */
  dueBy?: string;
  /** Fresh leaves already planned for today in other trees. They use up the daily limit. Defaults to 0. */
  plannedNew?: number;
  /** Extra fresh leaves allowed today, on top of the daily limit. Defaults to 0. */
  extraNew?: number;
}

/** The queue plus how many fresh leaves wait behind the daily limit. */
export interface QueuePlan {
  leaves: readonly DueLeaf[];
  waitingNew: number;
}

/** How well a leaf is known, by FSRS stability in days. */
export type Stage = "new" | "learning" | "solid";

export interface DueLeaf {
  leafId: string;
  body: string;
  /** Ancestor bodies, root first. Empty for a top-level leaf. */
  breadcrumb: readonly string[];
  stage: Stage;
  /** Why the leaf is here: brand new or due again. */
  reason: "new" | "due";
}

const YIELD_RANK: Readonly<Record<string, number>> = { high: 0, medium: 1, low: 2 };
/** Ten fresh leaves a day, unless the composition root sets another number. */

/** One queue candidate with everything the rules need. */
interface Candidate {
  leafId: string;
  leaf: LeafRow;
  fileIndex: number;
  reason: "new" | "due";
  stability: number;
  yieldRank: number;
  branch: string;
}

/**
 * The review queue service. Joins three ports: the tree
 * content, the grade history, and the scheduler verdict. Owns no IO itself.
 */
export class ReviewQueue {
  private readonly store: VaultStore;
  private readonly log: ReviewLog;
  private readonly scheduler: Scheduler;
  private readonly settings: SettingsView<"newPerDay" | "retention">;

  /** The settings are read on every call, so a change in the app applies at once. */
  constructor(store: VaultStore, log: ReviewLog, scheduler: Scheduler, settings: SettingsView<"newPerDay" | "retention"> = fixedSettings()) {
    this.store = store;
    this.log = log;
    this.scheduler = scheduler;
    this.settings = settings;
  }

  /**
   * Returns the leaves to review now: yield first, weakest memory next, no two
   * leaves of one branch back to back, ten fresh leaves a day.
   * Branch rows are not reviewable; leaves without a block id still wait.
   */
  async due(input: ReviewQueueInput): Promise<readonly DueLeaf[]> {
    return (await this.plan(input)).leaves;
  }

  /** Like due, and also counts the fresh leaves that the daily limit holds back. */
  async plan(input: ReviewQueueInput): Promise<QueuePlan> {
    const [tree, events, { newPerDay, retention: settings }] = await Promise.all([this.store.readTree(input.treeId), this.log.readAll(), this.settings.current()]);
    const byId = new Map<string, LeafRow>();
    for (const row of tree.leaves) {
      if (row.id !== null) byId.set(row.id, row);
    }
    const parentIds = new Set(tree.leaves.map((row) => row.parentId).filter((id) => id !== null));

    // Resets hide old grades: a reset leaf counts as new again.
    const historyByLeaf = effectiveHistory(events);
    const today = input.now.slice(0, 10);
    const dueBy = input.dueBy ?? input.now;
    const introducedToday = new Set<string>();
    for (const [leafId, list] of historyByLeaf) {
      if (list[0] !== undefined && list[0].reviewedAt.slice(0, 10) === today) introducedToday.add(leafId);
    }

    const candidates: Candidate[] = [];
    const fresh: Array<{ leaf: LeafRow; fileIndex: number; leafId: string }> = [];
    for (let index = 0; index < tree.leaves.length; index++) {
      const leaf = tree.leaves[index];
      if (leaf === undefined || leaf.id === null || parentIds.has(leaf.id)) continue;
      const leafId: string = leaf.id;
      const history = historyByLeaf.get(leafId) ?? [];
      if (history.length === 0) {
        fresh.push({ leaf, fileIndex: index, leafId });
        continue;
      }
      const retention = retentionFor({ yield: this.yieldNameOf(leaf, byId), difficulty: this.effectiveDifficulty(leaf, byId) }, settings);
      const verdict = await this.scheduler.nextDue({ leafId, history, retention, maxIntervalDays: settings.maxIntervalDays });
      if (verdict.dueAt > dueBy) continue;
      candidates.push(this.candidate(leafId, leaf, index, byId, "due", verdict.stability));
    }
    // A fixed number of fresh leaves a day, high yield first.
    const freshLeft = Math.max(0, newPerDay + (input.extraNew ?? 0) - introducedToday.size - (input.plannedNew ?? 0));
    const ranked = fresh.sort(
      (a, b) => this.rank(this.effectiveYield(a.leaf, byId)) - this.rank(this.effectiveYield(b.leaf, byId)) || a.fileIndex - b.fileIndex,
    );
    ranked
      .slice(0, freshLeft)
      .forEach(({ leaf, fileIndex, leafId }) => {
        candidates.push(this.candidate(leafId, leaf, fileIndex, byId, "new", 0));
      });

    candidates.sort(
      (a, b) =>
        a.yieldRank - b.yieldRank || a.stability - b.stability || a.fileIndex - b.fileIndex,
    );
    const spread = spreadBranches(candidates);
    const leaves = spread.map(({ leafId, leaf, reason, stability }) => ({
      leafId,
      body: leaf.body,
      stage: stageOf(stability),
      breadcrumb: this.breadcrumbOf(leaf, byId),
      reason,
    }));
    return { leaves, waitingNew: Math.max(0, ranked.length - freshLeft) };
  }

  /**
   * The due date of every reviewed leaf in every tree, worked out with the given retention settings.
   * Read-only. New leaves and branches have no date. It does not use the saved settings.
   */
  async allDueDates(retention: RetentionSettings): Promise<DatedLeaf[]> {
    const [trees, events] = await Promise.all([this.store.listTrees(), this.log.readAll()]);
    const historyByLeaf = effectiveHistory(events);
    const dates: DatedLeaf[] = [];
    for (const info of trees) {
      const tree = await this.store.readTree(info.treeId);
      const byId = new Map<string, LeafRow>();
      for (const row of tree.leaves) {
        if (row.id !== null) byId.set(row.id, row);
      }
      const parentIds = new Set(tree.leaves.map((row) => row.parentId).filter((id) => id !== null));
      for (const leaf of tree.leaves) {
        if (leaf.id === null || parentIds.has(leaf.id)) continue;
        const history = historyByLeaf.get(leaf.id) ?? [];
        if (history.length === 0) continue;
        const target = retentionFor({ yield: this.yieldNameOf(leaf, byId), difficulty: this.effectiveDifficulty(leaf, byId) }, retention);
        const verdict = await this.scheduler.nextDue({ leafId: leaf.id, history, retention: target, maxIntervalDays: retention.maxIntervalDays });
        dates.push({ treeId: info.treeId, leafId: leaf.id, dueAt: verdict.dueAt });
      }
    }
    return dates;
  }

  private candidate(leafId: string, leaf: LeafRow, fileIndex: number, byId: Map<string, LeafRow>, reason: "new" | "due", stability: number): Candidate {
    return {
      leafId,
      leaf,
      fileIndex,
      reason,
      stability,
      yieldRank: this.rank(this.effectiveYield(leaf, byId)),
      branch: this.branchOf(leaf, byId),
    };
  }

  /** The closest yield wins: own tag, then the nearest tagged ancestor, then medium. */
  private effectiveYield(leaf: LeafRow, byId: Map<string, LeafRow>): string {
    let cursor: LeafRow | null = leaf;
    while (cursor !== null) {
      if (cursor.yieldTag !== undefined) return cursor.yieldTag;
      cursor = cursor.parentId === null ? null : (byId.get(cursor.parentId) ?? null);
    }
    return "medium";
  }

  /** The yield as a name that the retention rule knows. */
  private yieldNameOf(leaf: LeafRow, byId: Map<string, LeafRow>): YieldName {
    const name = this.effectiveYield(leaf, byId);
    return name === "low" || name === "high" ? name : "medium";
  }

  /** The closest difficulty wins: own tag, then the nearest tagged ancestor, then 3. */
  private effectiveDifficulty(leaf: LeafRow, byId: Map<string, LeafRow>): Difficulty {
    let cursor: LeafRow | null = leaf;
    while (cursor !== null) {
      if (cursor.difficulty !== undefined) return cursor.difficulty;
      cursor = cursor.parentId === null ? null : (byId.get(cursor.parentId) ?? null);
    }
    return 3;
  }

  /** The topmost identified ancestor; a top leaf belongs to its own branch. */
  private branchOf(leaf: LeafRow, byId: Map<string, LeafRow>): string {
    // Callers pass identified leaves only, so the seed stays a string.
    let branch: string = leaf.id as string;
    let cursor = leaf.parentId === null ? null : (byId.get(leaf.parentId) ?? null);
    while (cursor !== null) {
      const id = cursor.id;
      if (id !== null) branch = id;
      cursor = cursor.parentId === null ? null : (byId.get(cursor.parentId) ?? null);
    }
    return branch;
  }

  /** Ancestor bodies from the root down to the leaf's parent. */
  private breadcrumbOf(leaf: LeafRow, byId: Map<string, LeafRow>): string[] {
    const trail: string[] = [];
    let cursor = leaf.parentId === null ? null : (byId.get(leaf.parentId) ?? null);
    while (cursor !== null) {
      trail.unshift(cursor.body);
      cursor = cursor.parentId === null ? null : (byId.get(cursor.parentId) ?? null);
    }
    return trail;
  }

  private rank(yieldName: string): number {
    return YIELD_RANK[yieldName] ?? 1;
  }
}

/** New under 3 days of stability, Learning from 3 to 14, Solid above 14. */
function stageOf(stability: number): Stage {
  if (stability < 3) return "new";
  return stability <= 14 ? "learning" : "solid";
}

/** Reorders candidates so that no two leaves of one branch sit back to back. */
function spreadBranches(candidates: readonly Candidate[]): Candidate[] {
  const remaining = [...candidates];
  const result: Candidate[] = [];
  let lastBranch: string | null = null;
  while (remaining.length > 0) {
    let pick = remaining.findIndex((c) => c.branch !== lastBranch);
    if (pick === -1) pick = 0;
    const entry = remaining.splice(pick, 1)[0];
    if (entry === undefined) break;
    result.push(entry);
    lastBranch = entry.branch;
  }
  return result;
}
