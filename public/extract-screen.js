/**
 * The note extraction screens: pick a note, wait for the proposals, approve them in an outline, see the result.
 * The server does the work; the state and the outline come from extract-model.js.
 */
import { el } from "./dom.js";
import { applyItems, branchesText, buildOutline, leftBehindIds, parseBranches, startChoices } from "./extract-model.js";

/** Indent step per level, in pixels. */
const STEP = 18;

/**
 * Sends a JSON request. Returns { ok, data } where data is the reply body or { error }.
 * @param {string} path
 * @param {unknown} [body]
 */
async function call(path, body) {
  const init = body === undefined ? {} : { method: "POST", body: JSON.stringify(body) };
  const res = await fetch(path, init).catch(() => null);
  if (res === null) return { ok: false, data: { error: "No connection." } };
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
  return { ok: res.ok, data };
}

/** Whether the server offers notes at all: it answers 501 when no vault folder is set. */
export async function notesAvailable() {
  const res = await fetch("/api/notes?q=").catch(() => null);
  return res !== null && res.ok;
}

/** Draws the extraction flow into `host`. `onBack` returns to the tree list. */
export function showExtract(host, onBack) {
  const page = el("div", "page extract");
  host.replaceChildren(page);

  /** The top row: back, a title and a small note on the right. */
  const head = (title, right) => {
    const row = el("div", "head");
    const back = el("button", "back", "‹");
    back.type = "button";
    back.setAttribute("aria-label", "Back");
    back.onclick = onBack;
    row.append(back, el("span", "tree", title), el("span", "count", right));
    return row;
  };

  const fail = (title, message) => page.replaceChildren(head(title, ""), el("p", "warn", message));

  // --- 1. pick a note ---
  const pickNote = () => {
    const input = el("input");
    input.type = "search";
    input.placeholder = "Search your notes";
    input.setAttribute("aria-label", "Search your notes");
    const list = el("div", "notes");
    let timer = 0;
    const load = async () => {
      const { ok, data } = await call(`/api/notes?q=${encodeURIComponent(input.value)}`);
      if (!ok) return void list.replaceChildren(el("p", "warn", data.error ?? "Could not list notes."));
      if (data.notes.length === 0) return void list.replaceChildren(el("p", "empty", "No note matches."));
      list.replaceChildren(
        ...data.notes.map((note) => {
          const button = el("button", "note");
          button.type = "button";
          button.append(el("span", "title", note.title), el("span", "path", note.noteId));
          button.onclick = () => void extract(note);
          return button;
        }),
      );
    };
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    };
    page.replaceChildren(head("Add from a note", ""), input, list);
    void load();
  };

  // --- 2. wait for the proposals ---
  const extract = async (note) => {
    page.replaceChildren(head(note.title, ""), el("p", "empty", "Reading the note. The model takes a few seconds."));
    const { ok, data } = await call("/api/extract", { noteId: note.noteId });
    if (!ok) return fail(note.title, `Could not extract: ${data.error ?? "unknown error"}`);
    if (data.proposals.length === 0) {
      const why = data.hidden > 0 ? `${data.hidden} proposals from an earlier run are hidden.` : "The model found nothing to add.";
      return page.replaceChildren(head(data.title, "0 proposals"), el("p", "empty", why));
    }
    const trees = (await call("/api/trees")).data;
    const rowsByTree = new Map();
    const ids = new Set([...data.proposals.map((proposal) => proposal.treeId), ...(Array.isArray(trees) ? trees.map((tree) => tree.treeId) : [])]);
    await Promise.all([...ids].map(async (id) => rowsByTree.set(id, (await call(`/api/trees/${encodeURIComponent(id)}`)).data.leaves ?? [])));
    approve(data, Array.isArray(trees) ? trees : [], rowsByTree);
  };

  // --- 3. approve ---
  const approve = (result, trees, rowsByTree) => {
    const choices = startChoices(result.proposals);
    const nameOf = (treeId) => trees.find((tree) => tree.treeId === treeId)?.name ?? treeId;
    /** The choice whose move form is open, or null. */
    let moving = null;

    /** Rows of a tree with their depth, for the parent list. */
    const depthRows = (treeId) => {
      const depth = new Map();
      const out = [];
      for (const row of rowsByTree.get(treeId) ?? []) {
        if (row.id === null) continue;
        const level = row.parentId === null ? 0 : (depth.get(row.parentId) ?? 0) + 1;
        depth.set(row.id, level);
        out.push({ id: row.id, body: row.body, depth: level });
      }
      return out;
    };

    const moveForm = (choice) => {
      const form = el("div", "move");
      const tree = el("select");
      tree.setAttribute("aria-label", "Tree");
      for (const info of trees) tree.append(new Option(info.name, info.treeId, false, info.treeId === choice.treeId));
      const parent = el("select");
      parent.setAttribute("aria-label", "Put it under");
      const fill = () => {
        parent.replaceChildren(new Option("(top of the tree)", "", false, choice.parentId === null));
        for (const row of depthRows(choice.treeId)) parent.append(new Option(`${"· ".repeat(row.depth)}${row.body}`, row.id, false, row.id === choice.parentId));
      };
      fill();
      const names = el("input");
      names.type = "text";
      names.placeholder = "New branches, like: Syntax > At sign";
      names.setAttribute("aria-label", "New branches");
      names.value = branchesText(choice.branches);
      tree.onchange = () => {
        choice.treeId = tree.value;
        choice.parentId = null;
        fill();
      };
      parent.onchange = () => {
        choice.parentId = parent.value === "" ? null : parent.value;
      };
      names.oninput = () => {
        choice.branches = parseBranches(names.value);
      };
      const done = el("button", "", "Done");
      done.type = "button";
      done.onclick = () => {
        moving = null;
        draw();
      };
      form.append(tree, parent, names, done);
      return form;
    };

    const card = (choice, depth, footer) => {
      const box = el("div", "proposal");
      box.style.marginLeft = `${depth * STEP}px`;
      const tick = el("input");
      tick.type = "checkbox";
      tick.checked = choice.ticked;
      tick.setAttribute("aria-label", "Add this leaf");
      tick.onchange = () => {
        choice.ticked = tick.checked;
        footer();
      };
      // A leaf is one line in the file: a line break in the box becomes a space.
      const body = el("textarea");
      body.rows = 2;
      body.value = choice.body;
      body.setAttribute("aria-label", "Leaf text");
      body.oninput = () => {
        choice.body = body.value.replace(/\s*\n\s*/g, " ");
      };
      const top = el("div", "top");
      top.append(tick, body);
      const why = el("textarea");
      why.rows = 3;
      why.value = choice.explanation;
      why.placeholder = "Explanation (optional)";
      why.setAttribute("aria-label", "Explanation");
      why.oninput = () => {
        choice.explanation = why.value;
      };
      box.append(top, why);

      const notes = el("div", "notes-line");
      if (choice.duplicateOf !== null) {
        const mode = el("select");
        mode.setAttribute("aria-label", "What to do with the duplicate");
        mode.append(new Option("Replace the leaf I have", "replace", false, choice.mode === "replace"), new Option("Add anyway", "add", false, choice.mode === "add"));
        mode.onchange = () => {
          choice.mode = mode.value === "replace" ? "replace" : "add";
        };
        notes.append(el("span", "flag", "Already have this."), mode);
      }
      if (choice.contradicts !== null) notes.append(el("span", "flag", "May contradict a leaf I have."));
      if (choice.parentIsLeaf) notes.append(el("span", "flag", "It sits under a leaf: that leaf becomes a branch and its history parks."));
      const move = el("button", "link", "Move");
      move.type = "button";
      move.onclick = () => {
        moving = moving === choice ? null : choice;
        draw();
      };
      notes.append(move);
      box.append(notes);
      if (moving === choice) box.append(moveForm(choice));
      return box;
    };

    const draw = () => {
      const bar = el("div", "bar");
      const add = el("button", "primary");
      add.type = "button";
      const reject = el("button", "", "Reject all");
      reject.type = "button";
      const footer = () => {
        const count = choices.filter((choice) => choice.ticked).length;
        add.textContent = `Add ${count} chosen`;
        add.disabled = count === 0;
      };
      footer();
      add.onclick = () => void apply();
      reject.onclick = () => void rejectAll();
      bar.append(add, reject);

      const notices = [];
      if (result.hidden > 0) notices.push(`${result.hidden} proposals from an earlier run are hidden.`);
      if (result.dropped > 0) notices.push(`${result.dropped} items of the reply were unusable and left out.`);
      if (result.truncated) notices.push("The note is long: the model read only the start.");

      page.replaceChildren(head(result.title, `${choices.length} proposals`), ...notices.map((text) => el("p", "notice", text)));

      const byTree = new Map();
      for (const choice of choices) byTree.set(choice.treeId, [...(byTree.get(choice.treeId) ?? []), choice]);
      for (const [treeId, list] of byTree) {
        const section = el("section", "tree-section");
        section.append(el("h3", "", nameOf(treeId)));
        const walk = (nodes, depth) => {
          for (const node of nodes) {
            if (node.kind === "proposal") section.append(card(node.choice, depth, footer));
            else if (node.kind === "branch") section.append(rowLine(`+ ${node.name}`, depth, "row newbranch"));
            else section.append(rowLine(node.body, depth, "row existing", node.flag, node.more));
            if (node.kind !== "proposal") walk(node.children, depth + 1);
          }
        };
        walk(buildOutline(rowsByTree.get(treeId) ?? [], list), 0);
        page.append(section);
      }
      page.append(bar);
    };

    const rowLine = (text, depth, className, flag = null, more = 0) => {
      const line = el("div", className);
      line.style.marginLeft = `${depth * STEP}px`;
      line.append(el("span", "text", text));
      if (flag !== null) line.append(el("span", "flag", flag === "duplicate" ? "already have" : "contradicts"));
      if (more > 0) line.append(el("span", "more", `…${more} more`));
      return line;
    };

    const apply = async () => {
      const items = applyItems(choices);
      page.replaceChildren(head(result.title, ""), el("p", "empty", "Writing to your trees…"));
      const written = await call("/api/extract/apply", { noteId: result.noteId, items });
      if (!written.ok) return fail(result.title, `Could not write: ${written.data.error ?? "unknown error"}`);
      // The unticked ones are refused: they stay hidden next time. A lost record only shows them again.
      const left = leftBehindIds(choices);
      if (left.length > 0) await call("/api/extract/reject", { noteId: result.noteId, proposalIds: left });
      done(items, written.data.results, left.length);
    };

    const rejectAll = async () => {
      await call("/api/extract/reject", { noteId: result.noteId, proposalIds: choices.map((choice) => choice.proposalId) });
      page.replaceChildren(head(result.title, ""), el("p", "empty", `Rejected ${choices.length} proposals. They stay hidden.`), doneButton());
    };

    draw();
  };

  const doneButton = () => {
    const button = el("button", "primary", "Done");
    button.type = "button";
    button.onclick = onBack;
    return button;
  };

  // --- 4. the result ---
  const done = (items, results, leftBehind) => {
    const added = results.filter((result) => result.ok && !result.replaced).length;
    const replaced = results.filter((result) => result.ok && result.replaced).length;
    const failed = results.map((result, at) => ({ result, item: items[at] })).filter(({ result }) => !result.ok);
    page.replaceChildren(
      head("Done", ""),
      el("p", "", `Added ${added}, replaced ${replaced}, failed ${failed.length}. ${leftBehind} left out.`),
      ...failed.map(({ result, item }) => el("p", "warn", `${item?.body ?? "A leaf"}: ${result.error}`)),
      doneButton(),
    );
  };

  pickNote();
}
