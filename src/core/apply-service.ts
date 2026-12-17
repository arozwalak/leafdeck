import type { ExplanationEditor } from "../ports/explanation-editor.ts";
import type { NoteSource } from "../ports/note-source.ts";
import type { SettledStore } from "../ports/settled-store.ts";
import type { TreeEditor } from "../ports/tree-editor.ts";

/** One proposal that the user approved, after any edits the user made on the screen. */
export interface ApplyItem {
  treeId: string;
  /** The bullet to put the leaf under, or null for the top of the tree. */
  parentId: string | null;
  /** New branch names under the parent, outermost first. May be empty. */
  branches: string[];
  body: string;
  /** Detail text under the leaf. Empty means none. */
  explanation: string;
  /** The existing leaf that this one replaces: it keeps its id and its history. Null adds a new leaf. */
  replaceLeafId: string | null;
  /** The id of the proposal this item came from, so a later extraction does not show it again. Null for a hand-made item. */
  proposalId: string | null;
}

/** What happened to one item. A failure names the reason; the other items are not affected. */
export type ApplyResult = { ok: true; leafId: string; replaced: boolean } | { ok: false; error: string };

export interface ApplyServiceOptions {
  notes: NoteSource;
  editor: TreeEditor;
  explanations: ExplanationEditor;
  /** Remembers the proposals that were written. Without it nothing is remembered. */
  settled?: SettledStore;
}

/** Writes approved proposals into the trees. */
export class ApplyService {
  private readonly notes: NoteSource;
  private readonly editor: TreeEditor;
  private readonly explanations: ExplanationEditor;
  private readonly settled: SettledStore | undefined;

  constructor(options: ApplyServiceOptions) {
    this.notes = options.notes;
    this.editor = options.editor;
    this.explanations = options.explanations;
    this.settled = options.settled;
  }

  /**
   * Applies the items one after another. Rejects with a NoteError, before any write, for a bad note.
   * A failed item is reported in its result and does not stop the next one.
   */
  async apply(noteId: string, items: readonly ApplyItem[]): Promise<ApplyResult[]> {
    const { title } = await this.notes.readNote(noteId);
    const results: ApplyResult[] = [];
    const written: string[] = [];
    for (const item of items) {
      try {
        results.push(await this.applyOne(item, title));
        if (item.proposalId !== null) written.push(item.proposalId);
      } catch (error) {
        results.push({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    // The leaves are written already; a lost record only shows a proposal once more.
    await this.settled?.settle(noteId, written, "applied").catch((error: unknown) => console.error(`settle failed: ${String(error)}`));
    return results;
  }

  private async applyOne(item: ApplyItem, sourceTitle: string): Promise<ApplyResult> {
    if (item.replaceLeafId !== null) {
      await this.editor.rewordLeaf({ treeId: item.treeId, leafId: item.replaceLeafId, body: item.body });
      if (item.explanation !== "") await this.explanations.setExplanation({ treeId: item.treeId, leafId: item.replaceLeafId, text: item.explanation });
      return { ok: true, leafId: item.replaceLeafId, replaced: true };
    }
    const { leafId } = await this.editor.addLeaf({
      treeId: item.treeId,
      parentId: item.parentId,
      branches: item.branches,
      body: item.body,
      ...(item.explanation === "" ? {} : { explanation: item.explanation }),
      source: sourceTitle,
    });
    return { ok: true, leafId, replaced: false };
  }
}
