import type { LeafRow, TreeInfo, TreeSnapshot, VaultStore } from "../../ports/vault-store.ts";

/** Fake over canned rows: the leaves all belong to one tree called t1. */
export class MemoryVaultStore implements VaultStore {
  private readonly rows: readonly LeafRow[];

  constructor(rows: readonly LeafRow[]) {
    this.rows = rows;
  }

  async listTrees(): Promise<readonly TreeInfo[]> {
    return [{ treeId: "t1", name: "t1" }];
  }

  async readTree(treeId: string): Promise<TreeSnapshot> {
    if (treeId !== "t1") throw new Error(`unknown tree: ${treeId}`);
    return { treeId, name: "t1", leaves: this.rows };
  }
}
