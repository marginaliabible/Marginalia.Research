import test from "node:test";
import assert from "node:assert/strict";

import { parseScriptureHits } from "../packages/Marginalia.Research.Transform/dist/index.js";

function parse(text, pageNumber = 1, incoming) {
  return parseScriptureHits({ text, documentId: "doc-omsw", pageNumber }, incoming);
}

function refsOf(result) {
  return result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
}

function headingHits(result) {
  return result.hits.filter((hit) => /^verse\s+\d+$/i.test(hit.rawRef));
}

test("parseScriptureHits back-references a whole-line Verse N heading to the last standalone citation", () => {
  const result = parse("Galatians 6:3\nFor if a man think himself to be something.\nVerse 3.");

  assert.deepEqual(
    result.hits.map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef, hit.matchKind]),
    [
      ["GAL.6.3", "Galatians 6:3", "exact"],
      ["GAL.6.3", "Verse 3", "exact"],
    ],
  );
  assert.deepEqual(result.verseHeadingContext, {
    lastStandalone: { book: "GAL", chapter: 6 },
    activeChapter: { book: "GAL", chapter: 6 },
  });
});

test("parseScriptureHits ignores Verse N when it is not alone on the line", () => {
  const result = parse("Galatians 6:3\nVerse 3 refers to those who think themselves something.");

  assert.deepEqual(refsOf(result), ["GAL.6.3"]);
  assert.equal(headingHits(result).length, 0);
  assert.equal(result.verseHeadingContext.activeChapter, null);
});

test("parseScriptureHits ignores an inline footnote citation when choosing the Verse N back-reference", () => {
  const result = parse("Galatians 6:3\nSee also 1 John 4:21 in the note.\nVerse 3");

  assert.deepEqual(
    headingHits(result).map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]),
    [["GAL.6.3", "Verse 3"]],
  );
  assert.deepEqual(result.verseHeadingContext.activeChapter, { book: "GAL", chapter: 6 });
});

test("parseScriptureHits keeps later whole-line Verse headings on the same chapter even when they skip a verse", () => {
  const result = parse("Galatians 6:3\nVerse 3\nCommentary.\nVerse 5");

  assert.deepEqual(
    headingHits(result).map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]),
    [
      ["GAL.6.3", "Verse 3"],
      ["GAL.6.5", "Verse 5"],
    ],
  );
});

test("parseScriptureHits carries Verse heading context onto the next page", () => {
  const page121 = parse("Galatians 6:3\nVerse 3");
  const page122 = parse("Verse 3 refers to those who deceive themselves.\nVerse 4", 122, page121.verseHeadingContext);
  const page123 = parse("Verse 3\nVerse 5", 123, page122.verseHeadingContext);

  assert.equal(headingHits(page122).length, 1);
  assert.deepEqual(
    headingHits(page122).map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef, hit.pageNumber]),
    [["GAL.6.4", "Verse 4", 122]],
  );
  assert.deepEqual(
    headingHits(page123).map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef, hit.pageNumber]),
    [
      ["GAL.6.3", "Verse 3", 123],
      ["GAL.6.5", "Verse 5", 123],
    ],
  );
});

test("parseScriptureHits drops a Verse heading that does not exist in the context chapter", () => {
  const result = parse("Galatians 6:3\nVerse 3\nVerse 99");

  assert.deepEqual(
    headingHits(result).map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`),
    ["GAL.6.3"],
  );
});

test("parseScriptureHits leaves a Verse heading unmatched when no standalone citation has been seen", () => {
  const result = parse("Verse 3\nSome commentary.");

  assert.equal(result.hits.length, 0);
  assert.deepEqual(result.verseHeadingContext, {
    lastStandalone: null,
    activeChapter: null,
  });
});

test("parseScriptureHits moves the active chapter when a later standalone citation starts a new section", () => {
  const result = parse("Galatians 6:3\nVerse 3\nEphesians 1:1\nVerse 1");

  assert.deepEqual(
    headingHits(result).map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]),
    [
      ["GAL.6.3", "Verse 3"],
      ["EPH.1.1", "Verse 1"],
    ],
  );
  assert.deepEqual(result.verseHeadingContext.activeChapter, { book: "EPH", chapter: 1 });
});
