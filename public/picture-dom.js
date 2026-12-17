/**
 * Draws pictures on a card and the setting for the offline pictures. The rules are in picture-view.js
 * and picture-store.js; this file only builds the elements.
 */
import { el } from "./dom.js";
import { CAP_CHOICES_MB, megabytesText, problemText, readCapMb, saveCapMb } from "./picture-view.js";

/**
 * Why a picture failed to load: asks the server again, so the grey line can say the real reason.
 * No connection gives "offline".
 * @param {string} url
 * @param {typeof fetch} fetchFn
 */
async function problemKind(url, fetchFn) {
  const res = await fetchFn(url).catch(() => null);
  if (res === null) return "offline";
  if (res.ok) return "bad-file";
  const body = await res.json().catch(() => null);
  return typeof body?.kind === "string" ? body.kind : "failed";
}

/** Shows one picture full screen. A tap, the close button or Escape closes it. @param {import("./picture-view.js").Picture} picture */
function openLightbox(picture) {
  const box = el("div", "lightbox");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", picture.alt || picture.name);
  const image = /** @type {HTMLImageElement} */ (el("img"));
  image.src = picture.url;
  image.alt = picture.alt || picture.name;
  const close = el("button", "close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close picture");
  const shut = () => {
    document.removeEventListener("keydown", onKey);
    box.remove();
  };
  /** @param {KeyboardEvent} event */
  const onKey = (event) => {
    if (event.key === "Escape") shut();
  };
  box.onclick = shut;
  document.addEventListener("keydown", onKey);
  box.append(image, close);
  document.body.append(box);
}

/**
 * The pictures of a leaf, full width, in order. A picture that fails to load is replaced by a grey line.
 * Returns null when there are none.
 * @param {readonly import("./picture-view.js").Picture[]} pictures
 * @param {typeof fetch} fetchFn
 */
export function pictureList(pictures, fetchFn) {
  if (pictures.length === 0) return null;
  const list = el("div", "pictures");
  for (const picture of pictures) {
    const figure = el("figure", "picture");
    const image = /** @type {HTMLImageElement} */ (el("img"));
    image.src = picture.url;
    image.alt = picture.alt || picture.name;
    image.loading = "lazy";
    image.onclick = () => openLightbox(picture);
    image.onerror = () => {
      figure.replaceChildren(el("p", "picture-problem", problemText(picture.name, "failed")));
      void problemKind(picture.url, fetchFn).then((kind) => figure.replaceChildren(el("p", "picture-problem", problemText(picture.name, kind))));
    };
    figure.append(image);
    list.append(figure);
  }
  return list;
}

/**
 * The row on the tree list that shows how much space the offline pictures take, and lets the user pick the cap.
 * @param {{ storage: Storage, usedBytes: number, skipped: number, onChange: () => void }} input
 */
export function capRow({ storage, usedBytes, skipped, onChange }) {
  const row = el("div", "picturecap");
  const cap = readCapMb(storage);
  const label = el("label", "", `Offline pictures: ${megabytesText(usedBytes)} of `);
  const select = /** @type {HTMLSelectElement} */ (el("select"));
  select.setAttribute("aria-label", "Offline pictures limit");
  for (const mb of CAP_CHOICES_MB) select.append(new Option(`${mb} MB`, String(mb), false, mb === cap));
  select.onchange = () => {
    saveCapMb(storage, Number(select.value));
    onChange();
  };
  label.append(select);
  row.append(label);
  if (skipped > 0) row.append(el("span", "skipped", ` ${skipped} not saved: over the limit`));
  return row;
}
