import type { LeafRow, PictureRef, VaultStore } from "../ports/vault-store.ts";

/** A picture of a leaf as a device sees it: where to fetch it, and its alt text. */
export interface PictureLink {
  /** The name as written in the note. */
  name: string;
  /** The path that serves the shrunk picture. */
  url: string;
  /** The alt text, or "" when the note has none. */
  alt: string;
}

/** The links for the pictures of one leaf. Nothing gives an empty list. */
export function pictureLinks(refs: readonly PictureRef[] | undefined): PictureLink[] {
  return (refs ?? []).map(({ name, alt }) => ({ name, url: `/api/picture/${encodeURIComponent(name)}`, alt }));
}

export interface PictureCatalogOptions {
  store: Pick<VaultStore, "readTree">;
}

/** Lists the pictures that a leaf points to. */
export class PictureCatalog {
  private readonly store: Pick<VaultStore, "readTree">;

  constructor(options: PictureCatalogOptions) {
    this.store = options.store;
  }

  /** The pictures of a leaf in file order. An unknown tree or leaf has none. */
  async picturesFor(input: { treeId: string; leafId: string }): Promise<PictureLink[]> {
    const tree = await this.store.readTree(input.treeId).catch(() => null);
    const leaf: LeafRow | undefined = tree?.leaves.find((row) => row.id === input.leafId);
    return pictureLinks(leaf?.pictures);
  }
}
