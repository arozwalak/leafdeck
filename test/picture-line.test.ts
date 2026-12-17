import assert from "node:assert/strict";
import { test } from "node:test";

import { readPictureLine } from "../src/core/outline-lines.ts";

test("a line that holds one image embed is a picture with its file name", () => {
  assert.deepEqual(readPictureLine("  ![[closure-scope.png]]"), { name: "closure-scope.png", alt: "" });
});

test("the name keeps its folder when the embed names a path", () => {
  assert.deepEqual(readPictureLine("![[98 Attachments/scope map.jpeg]]"), { name: "98 Attachments/scope map.jpeg", alt: "" });
});

test("text after a bar is the alt text", () => {
  assert.deepEqual(readPictureLine("![[scope.png|Scope chain of a closure]]"), { name: "scope.png", alt: "Scope chain of a closure" });
});

test("a width after a bar is ignored, with or without a height", () => {
  assert.deepEqual(readPictureLine("![[scope.png|300]]"), { name: "scope.png", alt: "" });
  assert.deepEqual(readPictureLine("![[scope.png|300x200]]"), { name: "scope.png", alt: "" });
});

test("alt text and a width together give the alt text", () => {
  assert.deepEqual(readPictureLine("![[scope.png|Scope chain|300]]"), { name: "scope.png", alt: "Scope chain" });
});

test("every image type counts, in any letter case", () => {
  for (const name of ["a.png", "a.jpg", "a.jpeg", "a.gif", "a.webp", "a.svg", "A.PNG"]) {
    assert.deepEqual(readPictureLine(`![[${name}]]`), { name, alt: "" });
  }
});

test("an embed of a note or a pdf is not a picture", () => {
  assert.equal(readPictureLine("![[Python notes]]"), null);
  assert.equal(readPictureLine("![[book.pdf]]"), null);
  assert.equal(readPictureLine("![[Python notes#Closures]]"), null);
});

test("a link without the bang, text around the embed, or two embeds on one line are not pictures", () => {
  assert.equal(readPictureLine("[[scope.png]]"), null);
  assert.equal(readPictureLine("See ![[scope.png]]"), null);
  assert.equal(readPictureLine("![[a.png]] ![[b.png]]"), null);
  assert.equal(readPictureLine("![[]]"), null);
});
