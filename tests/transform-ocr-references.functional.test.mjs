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

test("OCR digit map treats ! as 1 in chapter:verse ranges", () => {
  const result = parse("Ephesians 6:!3—20 lists the equipment");
  assert.deepEqual(
    refsOf(result),
    ["EPH.6.13", "EPH.6.14", "EPH.6.15", "EPH.6.16", "EPH.6.17", "EPH.6.18", "EPH.6.19", "EPH.6.20"],
  );
  assert.equal(hitFor(result, "EPH.6.13")?.matchKind, "ocr-tolerant");
  assert.equal(hitFor(result, "EPH.6.13")?.rawRef, "Ephesians 6:!3—20");
});

test("Rev. Bill bylines never produce a reference", () => {
  for (const text of [
    "Rev. Bill Greene",
    "Rev, Bill Berryhill",
    "Rev Bill Greene",
    "REV. BILL GREENE",
    "Rev.  Bill Greene",
    "Rev.\nBill Greene",
    "Rev. Billy Graham",
  ]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }
});

test("the Rev. Bill blacklist leaves genuine Revelation references alone", () => {
  assert.deepEqual(refsOf(parse("Rev. 8:11")), ["REV.8.11"]);
  assert.deepEqual(refsOf(parse("Rev 8:11")), ["REV.8.11"]);
  assert.deepEqual(refsOf(parse("Rev. Bill Greene preached on Rev. 8:11 and Rom 4:25")), ["REV.8.11", "ROM.4.25"].sort());
  assert.equal(hitFor(parse("Rev, Bill Berryhill: Rev 8:11"), "REV.8.11")?.rawRef, "Rev 8:11");
});

test("a sentence-starting pronoun I after a chapter is not read as verse 1", () => {
  const text = "Please turn to Isaiah chapter 55, Isaiah 55. I remember when we had our first child";
  assert.deepEqual(parse(text).hits, []);
  assert.deepEqual(extractPageReferences({ text, documentId: "doc-ocr", pageNumber: 1 }).entries, []);
  assert.deepEqual(refsOf(parse("Isaiah 55.\nI remember")), []);
  assert.deepEqual(refsOf(parse("Romans 3. I think")), []);
});

test("the pronoun I rule leaves other look-alike verse readings alone", () => {
  for (const text of [
    "Isaiah 55:l",
    "Isaiah 55:I",
    "Isaiah 55.l",
    "Isaiah 55. 1",
    "Isaiah 55. l and",
    "Isaiah 55:I remember",
    "Isaiah 55.I remember",
    "Isaiah 55. I",
  ]) {
    assert.deepEqual(refsOf(parse(text)), ["ISA.55.1"], text);
  }
  assert.deepEqual(refsOf(parse("John 3. I6")), ["JHN.3.16"]);
  assert.equal(hitFor(parse("Isaiah 55. l and"), "ISA.55.1")?.rawRef, "Isaiah 55. l");
  assert.equal(hitFor(parse("Isaiah 55. 1 remember"), "ISA.55.1")?.rawRef, "Isaiah 55. 1");
  assert.equal(hitFor(parse("Isaiah 55:1 I remember"), "ISA.55.1")?.matchKind, "exact");
});

test("the pronoun I rule covers contractions after a sentence-ending period", () => {
  assert.deepEqual(refsOf(parse("please turn to Romans 3.\nI\u2019ll be sharing")), []);
  for (const text of ["Romans 3. I'll", "Romans 3. I'm", "Romans 3. I\u2019ve", "Romans 3. I'd"]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }
  assert.deepEqual(refsOf(parse("Romans 3:I\u2019ll")), ["ROM.3.1"]);
  assert.deepEqual(refsOf(parse("Romans 3.I'll")), ["ROM.3.1"]);
  assert.deepEqual(refsOf(parse("Romans 3. l'll")), ["ROM.3.1"]);
});

test("single-chapter books accept verse-only notation", () => {
  assert.deepEqual(refsOf(parse("3 John 2")), ["3JN.1.2"]);
  assert.deepEqual(refsOf(parse("Jude 3")), ["JUD.1.3"]);
  assert.deepEqual(refsOf(parse("Philemon 10")), ["PHM.1.10"]);
  assert.deepEqual(refsOf(parse("Obadiah 4")), ["OBA.1.4"]);
  assert.deepEqual(refsOf(parse("II Jn 5")), ["2JN.1.5"]);
  assert.deepEqual(refsOf(parse("Jude 3-4")), ["JUD.1.3", "JUD.1.4"]);
  assert.equal(hitFor(parse("Jude 3-4"), "JUD.1.3")?.rawRef, "Jude 3-4");

  const heading = parse("3 John 2:\n2 Beloved, I pray");
  assert.deepEqual(refsOf(heading), ["3JN.1.2"]);
  assert.equal(heading.hits.length, 1);
  assert.equal(hitFor(heading, "3JN.1.2")?.rawRef, "3 John 2");
  assert.deepEqual(refsOf(parse("3 John 2:\n3 John 2")), ["3JN.1.2"]);
});

test("single-chapter verse-only notation leaves chapter:verse and non-verses alone", () => {
  assert.deepEqual(refsOf(parse("Jude 1:3")), ["JUD.1.3"]);
  assert.deepEqual(refsOf(parse("3 John 1:4")), ["3JN.1.4"]);
  assert.deepEqual(refsOf(parse("Philemon 1:10")), ["PHM.1.10"]);
  assert.deepEqual(refsOf(parse("Jude 1")), []);
  assert.deepEqual(refsOf(parse("Jude 30")), []);
  assert.deepEqual(refsOf(parse("at 3 pm 4 people")), []);
  assert.deepEqual(refsOf(parse("Jude 3, 2 Peter 1:5")), ["2PE.1.5", "JUD.1.3"]);
});

test("a book number before John never falls back to the Gospel of John", () => {
  assert.deepEqual(refsOf(parse("1 John 6:\n3 text")), []);
  assert.deepEqual(refsOf(parse("3 Jhn 1:4")), []);
  assert.deepEqual(refsOf(parse("III John 2:\n2 Beloved")), ["3JN.1.2"]);

  const list = parse("Rom 3:23, 1 John 1:9");
  assert.deepEqual(refsOf(list), ["1JN.1.9", "ROM.3.23"]);
  assert.equal(hitFor(list, "ROM.3.23")?.rawRef, "Rom 3:23");
});

test("the book-number guard only applies to a number directly before the book", () => {
  assert.deepEqual(refsOf(parse("John 3:16")), ["JHN.3.16"]);
  assert.deepEqual(refsOf(parse("Matt 5:3 John 3:16")), ["JHN.3.16", "MAT.5.3"]);
  assert.deepEqual(refsOf(parse("verse 13 John 3:16")), ["JHN.3.16"]);
  assert.deepEqual(refsOf(parse("Rom 3:23,24 says")), ["ROM.3.23", "ROM.3.24"]);
  assert.deepEqual(refsOf(parse("1 Samuel 17:45")), ["1SA.17.45"]);
});

test("an abbreviated book's last letter is not split off as a chapter digit", () => {
  for (const text of [
    "Turn to Gal. 6",
    "trip to Jerusalem in Gal. 2",
    "[Turn to Gal. 2]",
    "[Open to Gal. 3]",
    "[Turn to Col. 3]",
  ]) {
    assert.deepEqual(refsOf(parse(text)), [], text);
  }

  const thess = parse("I Thess. 5:13 says to");
  assert.deepEqual(refsOf(thess), ["1TH.5.13"]);
  assert.equal(hitFor(thess, "1TH.5.13")?.rawRef, "I Thess. 5:13");
  assert.deepEqual(refsOf(parse("II Thess. 3:10")), ["2TH.3.10"]);
});

test("glued and look-alike chapter digits still match next to abbreviated books", () => {
  assert.deepEqual(refsOf(parse("Gal. 6:1")), ["GAL.6.1"]);
  assert.deepEqual(refsOf(parse("Col. 3:16")), ["COL.3.16"]);
  assert.deepEqual(refsOf(parse("Turn to Gal. 6 and Col. 3:16")), ["COL.3.16"]);

  const glued = parse("Lukel: 6,59,63");
  assert.deepEqual(refsOf(glued), ["LUK.1.59", "LUK.1.6", "LUK.1.63"]);
  assert.equal(hitFor(glued, "LUK.1.6")?.matchKind, "ocr-tolerant");
  assert.deepEqual(refsOf(parse("Eph. S:19")), ["EPH.5.19"]);
  assert.deepEqual(refsOf(parse("Matt Si14-16")), ["MAT.5.14", "MAT.5.15", "MAT.5.16"]);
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
