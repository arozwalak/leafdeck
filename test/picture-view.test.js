import assert from "node:assert/strict";
import { test } from "node:test";

import { CAP_CHOICES_MB, DEFAULT_CAP_MB, megabytesText, problemText, readCapMb, readPictures, saveCapMb } from "../public/picture-view.js";

function fakeStorage() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value), removeItem: (key) => void items.delete(key) };
}

test("a list of pictures is read with its name, url and alt text", () => {
  assert.deepEqual(readPictures([{ name: "a.png", url: "/api/picture/a.png", alt: "Scope" }]), [{ name: "a.png", url: "/api/picture/a.png", alt: "Scope" }]);
});

test("a missing or damaged list gives no pictures; a damaged item is left out", () => {
  assert.deepEqual(readPictures(undefined), []);
  assert.deepEqual(readPictures("x"), []);
  assert.deepEqual(readPictures([null, 3, { name: "a.png" }, { name: "b.png", url: 5, alt: "" }, { name: "ok.png", url: "/api/picture/ok.png" }]), [{ name: "ok.png", url: "/api/picture/ok.png", alt: "" }]);
});

test("a picture url must be a path on the app, not another site", () => {
  assert.deepEqual(readPictures([{ name: "a.png", url: "https://evil.example/a.png", alt: "" }, { name: "b.png", url: "//evil.example/b.png", alt: "" }]), []);
});

test("each problem has its own grey line with the file name", () => {
  assert.equal(problemText("a.png", "not-found"), "picture not found: a.png");
  assert.equal(problemText("a.png", "not-ready"), "picture not ready yet: a.png (iCloud has not downloaded it)");
  assert.equal(problemText("a.png", "too-large"), "picture too large: a.png");
  assert.equal(problemText("a.png", "bad-file"), "picture cannot be read: a.png");
  assert.equal(problemText("a.png", "offline"), "picture not saved offline: a.png");
  assert.equal(problemText("a.png", "anything else"), "picture not available: a.png");
});

test("sizes read in whole megabytes, with one decimal under ten", () => {
  assert.equal(megabytesText(0), "0 MB");
  assert.equal(megabytesText(34 * 1024 * 1024), "34 MB");
  assert.equal(megabytesText(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(megabytesText(100 * 1024), "0.1 MB");
  assert.equal(megabytesText(22 * 1024), "<0.1 MB");
});

test("the cap is 100 MB until the user picks another one, and the choices are 50, 100, 250, 500", () => {
  const storage = fakeStorage();
  assert.equal(DEFAULT_CAP_MB, 100);
  assert.deepEqual(CAP_CHOICES_MB, [50, 100, 250, 500]);
  assert.equal(readCapMb(storage), 100);
  saveCapMb(storage, 250);
  assert.equal(readCapMb(storage), 250);
});

test("a stored cap that is not one of the choices is ignored", () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck.pictureCapMb", "7");
  assert.equal(readCapMb(storage), 100);
  storage.setItem("leafdeck.pictureCapMb", "nonsense");
  assert.equal(readCapMb(storage), 100);
  saveCapMb(storage, 7);
  assert.equal(readCapMb(storage), 100);
});
