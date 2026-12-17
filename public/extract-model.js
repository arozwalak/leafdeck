/**
 * The state of the approval screen for note extraction. Pure: no DOM, no fetch.
 * The server proposes; the user ticks, edits and moves; these functions turn that
 * into the request to apply and the outline to draw.
 */

/**
 * One proposal from the server.
 * @typedef {{ proposalId: string, treeId: string, parentId: string | null, parentIsLeaf: boolean, newBranches: string[], body: string, explanation: string, duplicateOf: string | null, contradicts: string | null }} Proposal
 */

/**
 * A proposal on the screen: the user's edits and the tick.
 * @typedef {{ proposalId: string, treeId: string, parentId: string | null, parentIsLeaf: boolean, branches: string[], body: string, explanation: string, duplicateOf: string | null, contradicts: string | null, ticked: boolean, mode: "add" | "replace" }} Choice
 */

/**
 * One item of the apply request.
 * @typedef {{ treeId: string, parentId: string | null, branches: string[], body: string, explanation: string, replaceLeafId: string | null, proposalId: string }} ApplyItem
 */

/**
 * The first state of the screen. A new proposal is ticked. A duplicate or a contradiction is not:
 * the model's flags are advice, and the user decides. A duplicate starts in replace mode.
 * @param {readonly Proposal[]} proposals
 * @returns {Choice[]}
 */
export function startChoices(proposals) {
  return proposals.map((proposal) => ({
    proposalId: proposal.proposalId,
    treeId: proposal.treeId,
    parentId: proposal.parentId,
    parentIsLeaf: proposal.parentIsLeaf,
    branches: [...proposal.newBranches],
    body: proposal.body,
    explanation: proposal.explanation,
    duplicateOf: proposal.duplicateOf,
    contradicts: proposal.contradicts,
    ticked: proposal.duplicateOf === null && proposal.contradicts === null,
    mode: proposal.duplicateOf === null ? "add" : "replace",
  }));
}

/**
 * The items to write: the ticked choices only. Replace mode names the leaf that the leaf replaces.
 * @param {readonly Choice[]} choices
 * @returns {ApplyItem[]}
 */
export function applyItems(choices) {
  return choices
    .filter((choice) => choice.ticked)
    .map((choice) => ({
      treeId: choice.treeId,
      parentId: choice.parentId,
      branches: [...choice.branches],
      body: choice.body,
      explanation: choice.explanation,
      replaceLeafId: choice.mode === "replace" ? choice.duplicateOf : null,
      proposalId: choice.proposalId,
    }));
}

/**
 * The ids of the choices that the user did not tick. After "Add chosen" they are rejected: they stay hidden.
 * @param {readonly Choice[]} choices
 * @returns {string[]}
 */
export function leftBehindIds(choices) {
  return choices.filter((choice) => !choice.ticked).map((choice) => choice.proposalId);
}

/**
 * New branch names as one line of text: "Syntax > At sign".
 * @param {readonly string[]} names
 */
export function branchesText(names) {
  return names.join(" > ");
}

/**
 * New branch names from a line of text. Blank names are dropped.
 * @param {string} text
 * @returns {string[]}
 */
export function parseBranches(text) {
  return text
    .split(">")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

/**
 * A row of an existing tree, as the tree route serves it.
 * @typedef {{ id: string | null, parentId: string | null, body: string }} Row
 */

/**
 * A node of the outline. A "row" is an existing bullet, a "branch" is a branch that the apply step will make,
 * a "proposal" is a leaf that the apply step will add.
 * @typedef {{ kind: "row", id: string, body: string, flag: "duplicate" | "contradiction" | null, more: number, children: OutlineNode[] }
 *   | { kind: "branch", name: string, children: OutlineNode[] }
 *   | { kind: "proposal", choice: Choice }} OutlineNode
 */

const norm = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The outline of one tree with its proposals in place: the ancestors of each place, the existing leaves
 * beside the proposals (the first `maxSiblings`, then a count), and the leaves that a proposal duplicates or contradicts.
 * Everything else stays out. A branch name that exists under the parent is that branch; the apply step reuses it.
 *
 * @param {readonly Row[]} rows All rows of the tree, in file order.
 * @param {readonly Choice[]} choices The choices that belong to this tree.
 * @param {{ maxSiblings?: number }} [options]
 * @returns {OutlineNode[]}
 */
export function buildOutline(rows, choices, options = {}) {
  const limit = options.maxSiblings ?? 4;
  const byId = new Map();
  /** @type {Map<string | null, Row[]>} */
  const kids = new Map();
  for (const row of rows) {
    if (row.id !== null) byId.set(row.id, row);
    kids.set(row.parentId, [...(kids.get(row.parentId) ?? []), row]);
  }

  /** @type {Map<string, "duplicate" | "contradiction">} */
  const flags = new Map();
  for (const choice of choices) {
    if (choice.duplicateOf !== null && byId.has(choice.duplicateOf) && !flags.has(choice.duplicateOf)) flags.set(choice.duplicateOf, "duplicate");
    if (choice.contradicts !== null && byId.has(choice.contradicts) && !flags.has(choice.contradicts)) flags.set(choice.contradicts, "contradiction");
  }

  // Walk each choice's branch names down the existing rows. What is left over is new.
  const places = choices.map((choice) => {
    let anchor = choice.parentId !== null && byId.has(choice.parentId) ? choice.parentId : null;
    let used = 0;
    for (const name of choice.branches) {
      const found = (kids.get(anchor) ?? []).find((row) => row.id !== null && norm(row.body) === norm(name));
      if (found === undefined || found.id === null) break;
      anchor = found.id;
      used += 1;
    }
    return { choice, anchor, rest: choice.branches.slice(used) };
  });

  const shown = new Set();
  const withAncestors = (id) => {
    for (let at = id; at !== null && at !== undefined && !shown.has(at); at = byId.get(at)?.parentId ?? null) shown.add(at);
  };
  for (const { anchor } of places) if (anchor !== null) withAncestors(anchor);
  for (const id of flags.keys()) withAncestors(id);
  const anchors = new Set(places.map((place) => place.anchor));

  /** The new branches and proposals under one anchor, in the order they first appear. */
  const additions = (anchor) => {
    /** @type {OutlineNode[]} */
    const top = [];
    for (const place of places.filter((candidate) => candidate.anchor === anchor)) {
      let list = top;
      for (const name of place.rest) {
        let branch = list.find((node) => node.kind === "branch" && norm(node.name) === norm(name));
        if (branch === undefined) {
          branch = { kind: "branch", name, children: [] };
          list.push(branch);
        }
        list = branch.children;
      }
      list.push({ kind: "proposal", choice: place.choice });
    }
    return top;
  };

  /** The children of an anchor: rows on a path, then a few other existing rows when the anchor is a place, then the additions. */
  const childrenOf = (anchor) => {
    const own = kids.get(anchor) ?? [];
    /** @type {OutlineNode[]} */
    const out = own.filter((row) => row.id !== null && shown.has(row.id)).map((row) => rowNode(row.id));
    let more = 0;
    if (anchors.has(anchor)) {
      const others = own.filter((row) => row.id === null || !shown.has(row.id));
      const first = others.slice(0, limit);
      more = others.length - first.length;
      out.push(...first.map((row) => ({ kind: "row", id: row.id ?? "", body: row.body, flag: null, more: 0, children: [] })));
    }
    out.push(...additions(anchor));
    return { out, more };
  };

  const rowNode = (id) => {
    const row = byId.get(id);
    const { out, more } = childrenOf(id);
    return { kind: "row", id, body: row?.body ?? "", flag: flags.get(id) ?? null, more, children: out };
  };

  return childrenOf(null).out;
}
