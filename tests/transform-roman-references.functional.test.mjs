import test from "node:test";
import assert from "node:assert/strict";

import { extractPageReferences, parseScriptureHits } from "../packages/Marginalia.Research.Transform/dist/index.js";

function parse(text) {
  return parseScriptureHits({ text, documentId: "doc-roman", pageNumber: 1 });
}

function refsOf(result) {
  return result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`).sort();
}

function hitFor(result, ref) {
  return result.hits.find((hit) => `${hit.book}.${hit.chapter}.${hit.verse}` === ref);
}

test("roman-numeral chapters in older citation styles are parsed", () => {
  assert.deepEqual(refsOf(parse("Rev. xviii. 21, 22, 23.")), ["REV.18.21", "REV.18.22", "REV.18.23"]);
  assert.deepEqual(refsOf(parse("Gen. i. 3")), ["GEN.1.3"]);
  assert.deepEqual(refsOf(parse("Ps. cxix. 105")), ["PSA.119.105"]);
  assert.deepEqual(refsOf(parse("Matt. v. 3-12")), Array.from({ length: 10 }, (_, i) => `MAT.5.${i + 3}`).sort());
  assert.deepEqual(refsOf(parse("1 Cor. xiii. 4")), ["1CO.13.4"]);
  assert.deepEqual(refsOf(parse("Isa. liii. 5, 6")), ["ISA.53.5", "ISA.53.6"]);
  assert.deepEqual(refsOf(parse("Prov. XX. 14.—\" It is naught\"")), ["PRO.20.14"]);
  assert.deepEqual(refsOf(parse("II Cor. iv. 6")), ["2CO.4.6"]);
  assert.deepEqual(refsOf(parse("Ps. cl. 6")), ["PSA.150.6"]);
  assert.deepEqual(refsOf(parse("Rev xviii 21")), ["REV.18.21"]);
  assert.deepEqual(refsOf(parse("Gen. I. 3")), ["GEN.1.3"]);
  assert.deepEqual(refsOf(parse("Jude i. 3")), ["JUD.1.3"]);
});

test("roman-numeral references produce the same hits, raw text and entries as arabic ones", () => {
  const roman = parse("Rev. xviii. 21, 22, 23.");
  assert.equal(roman.hits.length, 3);
  for (const hit of roman.hits) {
    assert.equal(hit.rawRef, "Rev. xviii. 21, 22, 23");
    assert.equal(hit.matchKind, "exact");
  }

  const result = extractPageReferences({ text: "Rev. xviii. 21, 22, 23.\nIsa. vi. 3.", documentId: "doc-roman", pageNumber: 400 });
  assert.equal(result.referenceCount, 2);
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  assert.deepEqual([...result.entries].sort(byRef), [
    { ref: "ISA.6.3", raw: "Isa. vi. 3", occurrences: [{ documentId: "doc-roman", page: 400 }] },
    { ref: "REV.18.21", raw: "Rev. xviii. 21, 22, 23", occurrences: [{ documentId: "doc-roman", page: 400 }] },
    { ref: "REV.18.22", raw: "Rev. xviii. 21, 22, 23", occurrences: [{ documentId: "doc-roman", page: 400 }] },
    { ref: "REV.18.23", raw: "Rev. xviii. 21, 22, 23", occurrences: [{ documentId: "doc-roman", page: 400 }] },
  ]);

  const arabic = extractPageReferences({ text: "Rev. 18:21, 22, 23.", documentId: "doc-roman", pageNumber: 400 });
  assert.deepEqual(arabic.entries.map((entry) => entry.ref), ["REV.18.21", "REV.18.22", "REV.18.23"]);
  assert.equal(arabic.referenceCount, 1);
});

test("an OCR capital I inside a lowercase numeral reads as l", () => {
  const result = parse("in Isa. Ivii. 19, he does not");
  assert.deepEqual(refsOf(result), ["ISA.57.19"]);
  assert.equal(hitFor(result, "ISA.57.19")?.rawRef, "Isa. Ivii. 19");
  assert.equal(hitFor(result, "ISA.57.19")?.matchKind, "ocr-tolerant");
  // Psalm 13 has 6 verses, so xlii (42) is the only reading of `xIii` that holds verse 11.
  assert.deepEqual(refsOf(parse("Ps. xIii. 11")), ["PSA.42.11"]);
  assert.deepEqual(refsOf(parse("Ps. Xii. 1")), []);
});

test("an OCR capital I that reads as both l and i is kept only when one reading exists", () => {
  // Isaiah 9:7 and 60:7 both exist.
  assert.deepEqual(refsOf(parse("Isa. Ix. 7")), []);
  // Isaiah 9 has 21 verses, so only lx (60) holds verse 22.
  assert.deepEqual(refsOf(parse("Isa. Ix. 22")), ["ISA.60.22"]);
  // Genesis has 50 chapters, so `Iv` can only be iv.
  assert.deepEqual(refsOf(parse("Gen. Iv. 7")), ["GEN.4.7"]);
});

test("roman-numeral look-alikes that are not references are rejected", () => {
  for (const text of [
    "Ivii. 19 and xxvi. 3",
    "see i.e. 3 things",
    "Smith v. 3 Jones",
    "Gen. i.e. 3",
    "Rev. Bill v. 3",
    "Mark I 5 times",
    "Am I 3",
    "Is v 3",
    "is v. 3",
    "Gen. iiii. 3",
    "Gen. vx. 3",
    "Rev. xxiii. 1",
    "Jude ii. 3",
    "Ps. ii. 13",
    "Gen. i. 3000",
  ]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }
});

test("a lowercase book or a colon separator is left to the OCR look-alike reading", () => {
  // `ii:16` is far more often OCR of `11:16` than a roman chapter.
  assert.equal(hitFor(parse("Gen. ii:16"), "GEN.11.16")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(parse("gen. i. 3"), "GEN.1.3")?.matchKind, "ocr-tolerant");
});

test("an OCR look-alike first verse after a roman chapter reads as digits", () => {
  const result = parse("John i. II. In the beginning");
  assert.deepEqual(refsOf(result), ["JHN.1.11"]);
  assert.equal(hitFor(result, "JHN.1.11")?.rawRef, "John i. II");
  assert.equal(hitFor(result, "JHN.1.11")?.matchKind, "ocr-tolerant");
  assert.deepEqual(refsOf(parse("Matt. ii. II")), ["MAT.2.11"]);
  assert.deepEqual(refsOf(parse("Rom. ii. i8")), ["ROM.2.18"]);
  assert.deepEqual(refsOf(parse("Phil. i. I")), ["PHP.1.1"]);
  assert.deepEqual(refsOf(parse("Gen. ii. 4; Ex. iii. 5")), ["EXO.3.5", "GEN.2.4"]);
});

test("a look-alike verse that reads as a word is not a verse", () => {
  for (const text of ["Rom. iii. I think", "Rom. iii. I'll", "Gen. ii. i.e. the", "Matt. ii. II And when"]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }
});

test("a chapter-only roman citation is never read by the OCR pass as 1:1", () => {
  for (const text of ["Rom. iii", "see Eph. iii and", "1 Pet. iii", "Rom. iii, 27"]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }
});

test("a roman chapter whose verse does not exist is not re-read as look-alike digits", () => {
  // `iii` must not become chapter 111 (Psalm 111 has 10 verses) after the roman reading fails.
  assert.deepEqual(refsOf(parse("Ps. iii. 9")), []);
});

test("roman-numeral support leaves arabic and OCR readings alone", () => {
  assert.deepEqual(refsOf(parse("Rev. 18:21")), ["REV.18.21"]);
  assert.deepEqual(refsOf(parse("I Thess. 5:13 says to")), ["1TH.5.13"]);
  assert.deepEqual(refsOf(parse("Isaiah 55. I remember")), []);
  assert.deepEqual(refsOf(parse("Rom Sil")), ["ROM.5.1"]);
  assert.deepEqual(refsOf(parse("Rev. xviii. 21; Rom 3:23, 1 John 1:9")), ["1JN.1.9", "REV.18.21", "ROM.3.23"]);
});
