/**
 * Port to the tree files in the Obsidian vault. Read side only for the scaffold;
 * the write side covers in-app tree editing.
 */

/** A "/q_" tag on one bullet: replaces the allowed list, or adds to the one that applies. */
export interface QuestionTag {
  mode: "replace" | "add";
  /** Type names as written, lowercase. Whether a name exists is decided where the types are known. */
  names: string[];
}

/** A picture that a leaf points to: the file name as written, and the alt text ("" when none). */
export interface PictureRef {
  name: string;
  alt: string;
}

/** One line of the outline, in file order. */
export interface LeafRow {
  /** The block id or null when the app has not added one yet. */
  id: string | null;
  /** Parent leaf id, or null at the top of the tree. */
  parentId: string | null;
  /** The bullet text of the leaf line, without tags. */
  body: string;
  /** This row's own yield tag, before inheritance. Undefined when unset. */
  yieldTag?: "low" | "medium" | "high";
  /** This row's own difficulty tag, before inheritance. Undefined when unset. */
  difficulty?: 1 | 2 | 3 | 4 | 5;
  /** This row's own question tag, before inheritance. Undefined when unset. */
  questionTag?: QuestionTag;
  /** This row's own priming tag ("/p_off" or "/p_on"), before inheritance. Undefined when unset. */
  primingTag?: "off" | "on";
  /** The indented text under the bullet, one line per file line. Undefined when the leaf has none. */
  explanation?: string;
  /** The title of the note this leaf was extracted from, from its "From [[title]]" detail line. Study cards do not show it. */
  source?: string;
  /** The pictures under the bullet, from its "![[name.png]]" detail lines, in file order. Not part of the explanation. */
  pictures?: PictureRef[];
}

/** The full content of one tree at one moment in time. */
export interface TreeSnapshot {
  treeId: string;
  name: string;
  leaves: readonly LeafRow[];
}

export interface TreeInfo {
  treeId: string;
  name: string;
}

/**
 * Port for reading trees out of the vault. Adapters read the vault folder.
 * The domain depends on this interface, not on the file system.
 */
export interface VaultStore {
  /** Lists every tree visible to the app. */
  listTrees(): Promise<readonly TreeInfo[]>;
  /** Returns the full snapshot of one tree. Rejects with an error for an unknown treeId. */
  readTree(treeId: string): Promise<TreeSnapshot>;
}
