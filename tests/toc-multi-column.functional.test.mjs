import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

import {
  isMultiColumnTocLine,
  isMultiColumnTocPage,
  runTocFromPageTexts,
  titleLooksLikeMergedColumns,
} from "../packages/Marginalia.Research.Transform/dist/index.js";

const fixtureUrl = (name) => new URL(`./fixtures/toc/${name}`, import.meta.url);

test("detects Orientalisms-style two-column TOC lines and pages", async () => {
  const text = await readFile(fixtureUrl("orientalisms-two-column-page5.txt"), "utf8");

  assert.equal(isMultiColumnTocPage(text), true);
  assert.equal(isMultiColumnTocLine("II Chronicles 91 Nahum 274"), true);
  assert.equal(isMultiColumnTocLine("Genesis 1 170"), true);
  assert.equal(isMultiColumnTocLine("Matthew 1 I Timothy 177"), true);
  assert.equal(isMultiColumnTocLine("1. The Fountain of Living Waters 5"), false);
  assert.equal(titleLooksLikeMergedColumns("Chronicles 91 Nahum"), true);
  assert.equal(titleLooksLikeMergedColumns("Psalm 23"), false);
});

test("does not treat single-column numbered contents as multi-column", async () => {
  const passover = await readFile(fixtureUrl("single-column-numbered-contents.txt"), "utf8");
  const pfal = await readFile(fixtureUrl("single-column-pfal-contents.txt"), "utf8");

  assert.equal(isMultiColumnTocPage(passover), false);
  assert.equal(isMultiColumnTocPage(pfal), false);
});

test("does not treat B.C. figure captions as multi-column TOC lines", () => {
  assert.equal(isMultiColumnTocLine("Fig. 1 Jupiter and Venus: August 12, 3 B.C. 43"), false);
  assert.equal(isMultiColumnTocLine("of 7 B.C. 271"), false);
  assert.equal(isMultiColumnTocLine("September 14, 3 B.C. 45"), false);
  assert.equal(isMultiColumnTocLine("11. Zacharias and the Angel 133"), false);
});

test("Orientalisms two-column TOC yields no chapters", async () => {
  const text = await readFile(fixtureUrl("orientalisms-two-column-page5.txt"), "utf8");
  const pages = new Map([
    [1, "Old and New Testament Orientalisms of the Bible"],
    [5, text],
    [91, "II Chronicles\nSome orientalism teaching body text about customs."],
    [274, "Nahum\nMore teaching body text about the prophet Nahum."],
  ]);

  const chapters = await runTocFromPageTexts(pages, { documentId: "orientalisms" });
  assert.deepEqual(chapters, []);
});

test("single-column numbered TOC still extracts chapters", async () => {
  const toc = await readFile(fixtureUrl("single-column-pfal-contents.txt"), "utf8");
  const pages = new Map([
    [1, "Power For Abundant Living"],
    [6, toc],
    [11, "The Fountain of Living Waters\nBody text for chapter one."],
    [13, "Availability, Receivability, Usability\nBody text for chapter two."],
    [20, "Believing Equals Receiving\nBody text for chapter three."],
    [26, "Believing: Faith and Fear\nBody text for chapter four."],
    [41, "The God-breathed Word\nBody text for chapter five."],
  ]);

  const chapters = await runTocFromPageTexts(pages, { documentId: "pfal" });
  assert.ok(chapters.length >= 4, `expected several chapters, got ${chapters.length}`);
  assert.ok(
    chapters.some((chapter) => /fountain of living waters/i.test(chapter.title)),
    `missing Fountain chapter: ${JSON.stringify(chapters)}`,
  );
});

test("full Orientalisms OCR package no longer emits merged column chapters", async (t) => {
  const ocrDir = new URL("../tmp-fixtures/orientalisms-ocr/", import.meta.url);
  let names;
  try {
    names = await readdir(ocrDir);
  } catch {
    t.skip("tmp-fixtures/orientalisms-ocr not present");
    return;
  }

  const pages = new Map();
  for (const name of names) {
    const match = /^page(\d+)\.txt$/i.exec(name);
    if (!match) continue;
    pages.set(Number(match[1]), await readFile(new URL(name, ocrDir), "utf8"));
  }
  if (pages.size < 100) {
    t.skip("orientalisms OCR fixture incomplete");
    return;
  }

  const chapters = await runTocFromPageTexts(pages, { documentId: "orientalisms-full" });
  assert.deepEqual(chapters, []);
  assert.equal(
    chapters.some((chapter) => /nahum|micah|jonah/i.test(chapter.title)),
    false,
  );
});
