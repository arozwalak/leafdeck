import type { TreeEditor } from "../ports/tree-editor.ts";
import type { TreeInfo, VaultStore } from "../ports/vault-store.ts";
import type { PrimingDesk, QuestionDesk } from "./app-server.ts";
import type { PictureCatalog, PictureLink } from "./picture-catalog.ts";
import type { Priming } from "./priming-service.ts";
import type { ServedQuestion } from "./question-service.ts";
import type { QueuePlan, ReviewQueueInput, Stage } from "./review-queue.ts";

/** One leaf a device can study offline. */
export interface BatchLeaf {
  treeId: string;
  leafId: string;
  body: string;
  breadcrumb: readonly string[];
  stage: Stage;
  reason: "new" | "due";
  /** Null for a plain card: the reader says the answer from memory. */
  question: ServedQuestion | null;
  priming: Priming | null;
  explanation: Priming | null;
  /** The pictures under the leaf, shown after the answer. Empty for most leaves. */
  pictures: readonly PictureLink[];
}

/** Everything a device holds to study without the server. */
export interface Batch {
  /** ISO 8601 instant the server built the batch. */
  generatedAt: string;
  /** Every tree, so a device can list them without the server. */
  trees: readonly TreeInfo[];
  leaves: readonly BatchLeaf[];
}

export interface BatchServiceOptions {
  store: Pick<VaultStore, "listTrees">;
  queue: { plan(input: ReviewQueueInput): Promise<QueuePlan> };
  editor: Pick<TreeEditor, "stampIds">;
  questions: Pick<QuestionDesk, "questionFor">;
  priming: Pick<PrimingDesk, "primingFor" | "explanationFor">;
  /** Lists the pictures of a leaf. Absent: no leaf has pictures. */
  catalog?: Pick<PictureCatalog, "picturesFor">;
  /** How many days ahead a due leaf still enters the batch. Defaults to 14. */
  horizonDays?: number;
  /** How many leaves get their question and priming at the same time. Defaults to 4. */
  concurrency?: number;
}

const DEFAULT_HORIZON_DAYS = 14;
const DEFAULT_CONCURRENCY = 4;
const DAY_MS = 86_400_000;

/** Builds the batch of leaves a device studies offline. */
export class BatchService {
  private readonly options: BatchServiceOptions;

  constructor(options: BatchServiceOptions) {
    this.options = options;
  }

  async build(): Promise<Batch> {
    const { store, queue, editor, questions, priming } = this.options;
    const clock = Date.now();
    const now = new Date(clock).toISOString();
    const dueBy = new Date(clock + (this.options.horizonDays ?? DEFAULT_HORIZON_DAYS) * DAY_MS).toISOString();
    const leaves: BatchLeaf[] = [];
    // Fresh leaves taken so far: they use up the daily limit for the trees that follow.
    let plannedNew = 0;
    const trees = await store.listTrees();
    for (const { treeId } of trees) {
      await editor.stampIds(treeId).catch((error: unknown) => {
        console.error(`stamp ${treeId} failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      const plan = await queue.plan({ treeId, now, dueBy, plannedNew });
      // The model calls run side by side, up to the limit; the results keep queue order.
      const prepared = await mapLimited(plan.leaves, this.options.concurrency ?? DEFAULT_CONCURRENCY, async (due) => {
        const question = await questions.questionFor({ treeId, leafId: due.leafId, stage: due.stage, shapes: "any" });
        // Priming first: a text that it just wrote is then also the leaf's explanation.
        const primed = await priming.primingFor({ treeId, leafId: due.leafId });
        const explanation = await priming.explanationFor({ treeId, leafId: due.leafId });
        const pictures = (await this.options.catalog?.picturesFor({ treeId, leafId: due.leafId })) ?? [];
        return { treeId, leafId: due.leafId, body: due.body, breadcrumb: due.breadcrumb, stage: due.stage, reason: due.reason, question, priming: primed, explanation, pictures } satisfies BatchLeaf;
      });
      for (const leaf of prepared) {
        if (leaf.reason === "new") plannedNew++;
        leaves.push(leaf);
      }
    }
    return { generatedAt: now, trees, leaves };
  }
}

/** Runs the work on every item with at most `limit` jobs at once. Results keep the order of the items. */
async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}
