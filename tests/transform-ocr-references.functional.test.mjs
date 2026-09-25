import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { extractPageReferences, parseScriptureHits } from "../packages/Marginalia.Research.Transform/dist/index.js";

const fixtureUrl = (name) => new URL(`./fixtures/ocr/${name}`, import.meta.url);

function parse(text) {
  return parseScriptureHits({ text, documentId: "doc-ocr", pageNumber: 1 });
}

function refsOf(result) {
  return result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`).sort();
}

function hitFor(result, ref) {
  return result.hits.find((hit) => `${hit.book}.${hit.chapter}.${hit.verse}` === ref);
}

test("Sarah notes (Azure DI handwriting) yield all eight references", async () => {
  const text = await readFile(fixtureUrl("sarah-azure-page1.txt"), "utf8");
  const result = parse(text);

  assert.deepEqual(refsOf(result), [
    "1CO.1.29",
    "1CO.1.3",
    "1CO.1.30",
    "EPH.2.15",
    "GAL.5.22",
    "GAL.5.23",
    "ROM.4.25",
    "ROM.5.1",
  ].sort());

  assert.equal(hitFor(result, "ROM.4.25")?.rawRef, "Ron 4:25");
  assert.equal(hitFor(result, "ROM.4.25")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "1CO.1.30")?.rawRef, "ICar 1:30,29");
  assert.equal(hitFor(result, "1CO.1.30")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "ROM.5.1")?.rawRef, "Rom Sil");
  assert.equal(hitFor(result, "ROM.5.1")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "EPH.2.15")?.matchKind, "exact");
});

test("April notes (Azure DI handwriting) yield all six references", async () => {
  const text = await readFile(fixtureUrl("april-azure-page1.txt"), "utf8");
  const result = parse(text);

  assert.deepEqual(refsOf(result), [
    "1JN.1.5",
    "1JN.1.6",
    "1JN.1.7",
    "2CO.4.6",
    "2CO.4.7",
    "MAT.5.14",
    "MAT.5.15",
    "MAT.5.16",
    "PHP.2.13",
    "PHP.2.14",
    "PHP.2.15",
    "PHP.2.16",
  ].sort());

  assert.equal(hitFor(result, "MAT.5.14")?.rawRef, "Matts: 14-16");
  assert.equal(hitFor(result, "MAT.5.14")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "PHP.2.16")?.rawRef, "Phil: 2:16");
  assert.equal(hitFor(result, "2CO.4.6")?.rawRef, "TI Cor. 4:6,7");
  assert.equal(hitFor(result, "2CO.4.6")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "1JN.1.5")?.matchKind, "exact");
});

test("OCR-tolerant hits keep the original OCR text as the shard raw value", () => {
  const result = extractPageReferences({ text: "Ron 4:25", documentId: "doc-ocr", pageNumber: 1 });

  assert.deepEqual(result.entries, [
    { ref: "ROM.4.25", raw: "Ron 4:25", occurrences: [{ documentId: "doc-ocr", page: 1 }] },
  ]);
});

test("OCR-tolerant pass rejects look-alikes that are not scripture references", () => {
  assert.deepEqual(refsOf(parse("Ron said 4 things")), []);
  assert.deepEqual(refsOf(parse("Ron 45:3")), []);
  assert.deepEqual(refsOf(parse("Car 1:3")), []);
  assert.deepEqual(refsOf(parse("he has righteousness")), []);
  assert.deepEqual(refsOf(parse("2/11/26")), []);
  assert.deepEqual(refsOf(parse("the ground is soil")), []);
});

test("a lone T is not a numeral prefix", () => {
  assert.deepEqual(refsOf(parse("T John 1:5")), ["JHN.1.5"]);
});

test("letter-for-digit corrections only produce references that exist", () => {
  assert.deepEqual(refsOf(parse("Rom Sil")), ["ROM.5.1"]);
  assert.deepEqual(refsOf(parse("Jude Sil")), []);
});

test("full alias set covers books missing from the original table", () => {
  const result = parse("1 Kings 8:27; 2 Chr 7:14; Neh 8:10; Job 19:25; Eccl 3:1; Song 2:4; Lam 3:22; Hos 6:6; Mic 6:8; Hab 2:4; Zech 4:6; Mal 3:10; 1st Samuel 3:10");

  assert.deepEqual(refsOf(result), [
    "1KI.8.27",
    "1SA.3.10",
    "2CH.7.14",
    "ECC.3.1",
    "HAB.2.4",
    "HOS.6.6",
    "JOB.19.25",
    "LAM.3.22",
    "MAL.3.10",
    "MIC.6.8",
    "NEH.8.10",
    "SNG.2.4",
    "ZEC.4.6",
  ].sort());
});
