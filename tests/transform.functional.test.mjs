import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  Patch,
  PatchWithResult,
  exportAdaptiveShards,
  extractPageReferences,
  getBookAliasKeys,
  normalizeBookName,
  parseScriptureHits,
  resolvePatchShardFiles,
} from "../packages/Marginalia.Research.Transform/dist/index.js";

test("parseScriptureHits expands verse ranges and preserves page attribution", () => {
  const result = parseScriptureHits({
    text: "Key passage: Romans 10:8-11.",
    documentId: "doc-1",
    pageNumber: 7,
    title: "Romans Notes",
  });

  const refs = result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
  assert.deepEqual(refs, ["ROM.10.8", "ROM.10.9", "ROM.10.10", "ROM.10.11"]);

  for (const hit of result.hits) {
    assert.equal(hit.documentId, "doc-1");
    assert.equal(hit.pageNumber, 7);
    assert.equal(hit.title, "Romans Notes");
  }
});

test("parseScriptureHits expands en-dash and em-dash ranges", () => {
  const refsOf = (text) =>
    parseScriptureHits({ text, documentId: "doc-dash", pageNumber: 1 }).hits.map(
      (hit) => `${hit.book}.${hit.chapter}.${hit.verse}`,
    );

  assert.deepEqual(refsOf("Romans 8:37–39"), ["ROM.8.37", "ROM.8.38", "ROM.8.39"]);
  assert.deepEqual(refsOf("Romans 8:37—39"), ["ROM.8.37", "ROM.8.38", "ROM.8.39"]);
});

test("parseScriptureHits expands a lost-dash space pair like extract artifacts", () => {
  const result = parseScriptureHits({
    text: "nothing can separate us from the love of God (Romans 8:37 39)! Chapters 9—11",
    documentId: "doc-lost-dash",
    pageNumber: 5,
  });

  assert.deepEqual(
    result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`),
    ["ROM.8.37", "ROM.8.38", "ROM.8.39"],
  );
  assert.equal(result.hits[0]?.rawRef, "Romans 8:37 39");
});

test("parseScriptureHits expands same-chapter and-continuations", () => {
  const refsOf = (text) =>
    parseScriptureHits({ text, documentId: "doc-and", pageNumber: 1 }).hits.map(
      (hit) => `${hit.book}.${hit.chapter}.${hit.verse}`,
    );

  assert.deepEqual(refsOf("Genesis 1:1 and 2:"), ["GEN.1.1", "GEN.1.2"]);
  assert.deepEqual(refsOf("Isaiah 5:20 and 21:"), ["ISA.5.20", "ISA.5.21"]);
  assert.deepEqual(refsOf("Genesis 17:5 and 6:"), ["GEN.17.5", "GEN.17.6"]);
  assert.deepEqual(refsOf("Deuteronomy 7:3 and 4:"), ["DEU.7.3", "DEU.7.4"]);
  assert.deepEqual(refsOf("Genesis 1:1 and 1:2"), ["GEN.1.1", "GEN.1.2"]);
  // Cross-chapter continuation is not claimed as a multi-chapter range.
  assert.deepEqual(refsOf("Genesis 1:1 and 2:3"), ["GEN.1.1"]);
});

test("parseScriptureHits treats OCR J/l John as 1 John", () => {
  const refsOf = (text) =>
    parseScriptureHits({ text, documentId: "doc-jjohn", pageNumber: 1 }).hits.map(
      (hit) => `${hit.book}.${hit.chapter}.${hit.verse}`,
    );

  assert.deepEqual(refsOf("God is light (J John 1:5)."), ["1JN.1.5"]);
  assert.deepEqual(refsOf("see l John 1:5 in the note"), ["1JN.1.5"]);
  assert.deepEqual(refsOf("John 1:5 stands alone"), ["JHN.1.5"]);
  assert.deepEqual(refsOf("I John 1:5"), ["1JN.1.5"]);
});

test("parseScriptureHits does not pull a following heading colon into the verse list", () => {
  const result = parseScriptureHits({
    text: "Romans 12:1: I beseech you therefore, brethren",
    documentId: "doc-heading",
    pageNumber: 5,
  });

  assert.deepEqual(
    result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`),
    ["ROM.12.1"],
  );
});

test("parseScriptureHits collapses duplicate references on one page", () => {
  const result = parseScriptureHits({
    text: "Romans 10:9 appears twice here: Romans 10:9.",
    documentId: "doc-2",
    pageNumber: 2,
  });

  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.book, "ROM");
  assert.equal(result.hits[0]?.chapter, 10);
  assert.equal(result.hits[0]?.verse, 9);
});

test("parseScriptureHits keeps every distinct citation of a verse on one page", () => {
  const result = extractPageReferences({ text: "1 Pet. 2:24 and later 1Pe 2:24.", documentId: "doc-raws", pageNumber: 3 });

  assert.deepEqual(result.entries, [
    { ref: "1PE.2.24", raw: "1 Pet. 2:24", occurrences: [{ documentId: "doc-raws", page: 3 }] },
    { ref: "1PE.2.24", raw: "1Pe 2:24", occurrences: [{ documentId: "doc-raws", page: 3 }] },
  ]);
  assert.equal(result.referenceCount, 2);
});

test("parseScriptureHits keeps a range's first verse when a single citation of it came first", () => {
  const result = parseScriptureHits({ text: "Rom 12:6 says it; Romans 12:6-8 expands.", documentId: "doc-range", pageNumber: 1 });

  assert.deepEqual(
    result.hits.map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]),
    [
      ["ROM.12.6", "Rom 12:6"],
      ["ROM.12.6", "Romans 12:6-8"],
      ["ROM.12.7", "Romans 12:6-8"],
      ["ROM.12.8", "Romans 12:6-8"],
    ],
  );
});

test("parseScriptureHits drops exact references that do not exist", () => {
  const refsOf = (text) =>
    parseScriptureHits({ text, documentId: "doc-valid", pageNumber: 1 }).hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);

  assert.deepEqual(refsOf("1 Samuel 40:1"), []);
  assert.deepEqual(refsOf("Rom 17:1"), []);
  assert.deepEqual(refsOf("Ps 23:5-8"), ["PSA.23.5", "PSA.23.6"]);
  assert.deepEqual(refsOf("Rom 3:23, 99"), ["ROM.3.23"]);
  assert.deepEqual(refsOf("Jude 24-26"), ["JUD.1.24", "JUD.1.25"]);
  assert.deepEqual(refsOf("Mal 4:6; 1 Samuel 17:45"), ["MAL.4.6", "1SA.17.45"]);
});

const hitsOf = (text) =>
  parseScriptureHits({ text, documentId: "doc-books", pageNumber: 1 }).hits.map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]);

test("parseScriptureHits reads Isa as Isaiah, never roman I + Sa", () => {
  assert.deepEqual(hitsOf("Isa 53:5"), [["ISA.53.5", "Isa 53:5"]]);
  assert.deepEqual(hitsOf("Isa 63:17"), [["ISA.63.17", "Isa 63:17"]]);
  assert.deepEqual(hitsOf("Isa 3:4"), [["ISA.3.4", "Isa 3:4"]]);
  assert.equal(hitsOf("ISA 24:1-23").length, 23);
  assert.deepEqual(hitsOf("Isa. 35:1-10")[0], ["ISA.35.1", "Isa. 35:1-10"]);
  assert.deepEqual(hitsOf("Isa 53:S"), [["ISA.53.5", "Isa 53:S"]]);

  assert.deepEqual(hitsOf("I Sa 3:4"), [["1SA.3.4", "I Sa 3:4"]]);
  assert.deepEqual(hitsOf("1 Sa 3:4"), [["1SA.3.4", "1 Sa 3:4"]]);
  assert.deepEqual(hitsOf("ISam 3:4"), [["1SA.3.4", "ISam 3:4"]]);
});

test("parseScriptureHits still reads compact numbered abbreviations next to Isa", () => {
  const refsOf = (text) => hitsOf(text).map(([ref]) => ref);

  assert.deepEqual(refsOf("2Ch. 17. 14"), ["2CH.17.14"]);
  assert.deepEqual(refsOf("2Sa. 6. 3"), ["2SA.6.3"]);
  assert.deepEqual(refsOf("2Ti. i. 13"), ["2TI.1.13"]);
  assert.deepEqual(refsOf("2Ki. i. 2"), ["2KI.1.2"]);
  assert.deepEqual(refsOf("2Pe. 2. 4"), ["2PE.2.4"]);
  assert.deepEqual(refsOf("2Th. 2. 15"), ["2TH.2.15"]);
  assert.deepEqual(refsOf("2Co. 5. 10"), ["2CO.5.10"]);
  assert.deepEqual(refsOf("1Samuel 14: 47-52"), ["1SA.14.47", "1SA.14.48", "1SA.14.49", "1SA.14.50", "1SA.14.51", "1SA.14.52"]);
  assert.deepEqual(refsOf("1Sam 16: 23"), ["1SA.16.23"]);
  assert.deepEqual(refsOf("2Sam. 5: 22-25"), ["2SA.5.22", "2SA.5.23", "2SA.5.24", "2SA.5.25"]);
  assert.deepEqual(refsOf("2Ki, 13:10"), ["2KI.13.10"]);
  assert.deepEqual(refsOf("2Ki, 18:13-16"), ["2KI.18.13", "2KI.18.14", "2KI.18.15", "2KI.18.16"]);
});

test("every book alias reads as its own book in exact and concordance forms", () => {
  const titleCase = (alias) =>
    alias
      .replace(/^(i{1,3})(?=\s|[a-z])/, (roman) => roman.toUpperCase())
      .replace(/(^|\s|\d|I)([a-z])/g, (_, lead, letter) => lead + letter.toUpperCase());

  for (const alias of getBookAliasKeys()) {
    const book = normalizeBookName(alias);
    if (!book) {
      continue;
    }
    const spelling = titleCase(alias);
    const forms = [`${spelling} 1:2`, `${spelling}. 1:2`];
    // Only the exact pattern reads spelled-out multi-word names (`First Samuel`, `Song of Songs`).
    if (/^(?:(?:[123]|i{1,3}) )?\S+$/.test(alias)) {
      forms.push(`${spelling}, 1:2`, `${spelling} 1: 2`);
      if (alias !== "jud") {
        forms.push(`${spelling}. 1. 2`);
      }
    }
    for (const form of forms) {
      assert.deepEqual(hitsOf(`see ${form} here`).map(([ref]) => ref), [`${book}.1.2`], form);
    }
  }
});

test("parseScriptureHits reads mixed-case iSa as 1 Samuel and every other Isa casing as Isaiah", () => {
  assert.deepEqual(hitsOf("iSa. 20. 22"), [["1SA.20.22", "iSa. 20. 22"]]);
  assert.deepEqual(hitsOf("iSa. 17. 55"), [["1SA.17.55", "iSa. 17. 55"]]);
  assert.deepEqual(hitsOf("iSa. 17. 40"), [["1SA.17.40", "iSa. 17. 40"]]);
  assert.deepEqual(hitsOf("iSa. i. 13 Now Hannah"), [["1SA.1.13", "iSa. i. 13"]]);
  assert.deepEqual(hitsOf("iSa. I . 7"), [["1SA.1.7", "iSa. I . 7"]]);

  assert.deepEqual(hitsOf("Isa. 53. 5"), [["ISA.53.5", "Isa. 53. 5"]]);
  assert.deepEqual(hitsOf("ISA. 53. 5"), [["ISA.53.5", "ISA. 53. 5"]]);
  assert.deepEqual(hitsOf("isa. 53. 5"), [["ISA.53.5", "isa. 53. 5"]]);
});

test("parseScriptureHits needs a capitalized Jud and a colon to read Judges", () => {
  for (const text of [
    "king of Jud. 14. 17",
    "governor of Jud. 2. 2",
    "children of Jud. 19. 9",
    "king of Jud. 3. 10",
    "God jud. 3. 31",
    "a jud. 5 . 9",
    "with just jud. 16. 19",
    "Jud. 6. 13 why then is all this befallen us",
    "jud 3:11",
  ]) {
    assert.deepEqual(hitsOf(text), [], text);
  }
  assert.deepEqual(hitsOf("Jud. 2:1-5").map(([ref]) => ref), ["JDG.2.1", "JDG.2.2", "JDG.2.3", "JDG.2.4", "JDG.2.5"]);
  assert.deepEqual(hitsOf("JUD 3:11"), [["JDG.3.11", "JUD 3:11"]]);
});

test("parseScriptureHits reads Jud as Judges and Jude only as Jude", () => {
  assert.deepEqual(hitsOf("Jud 3:11"), [["JDG.3.11", "Jud 3:11"]]);
  assert.deepEqual(hitsOf("Jud 20:1, 28"), [["JDG.20.1", "Jud 20:1, 28"], ["JDG.20.28", "Jud 20:1, 28"]]);
  assert.equal(hitsOf("Jud 2:1-5").length, 5);
  for (const text of ["Samson (Jud. 13-16)", "(Jud. 21)", "(Jud. 4-5)", "(Jud. 17-18, 19-21)", "Jud 3"]) {
    assert.deepEqual(hitsOf(text), [], text);
  }

  assert.deepEqual(hitsOf("Jude 3"), [["JUD.1.3", "Jude 3"]]);
  assert.deepEqual(hitsOf("Jude 1:3"), [["JUD.1.3", "Jude 1:3"]]);
  assert.deepEqual(hitsOf("Jude 24-25"), [["JUD.1.24", "Jude 24-25"], ["JUD.1.25", "Jude 24-25"]]);
});

test("parseScriptureHits falls back from a numbered book without that verse to the unnumbered book", () => {
  assert.deepEqual(hitsOf("Miss Tuezilla Schaaf 3 John 13:1 1 Now before the feast"), [["JHN.13.1", "John 13:1"]]);
  assert.deepEqual(hitsOf("2 John 3:16"), [["JHN.3.16", "John 3:16"]]);
  assert.deepEqual(hitsOf("2 John 20:1"), [["JHN.20.1", "John 20:1"]]);
  assert.deepEqual(hitsOf("III John 13:1"), [["JHN.13.1", "John 13:1"]]);
  assert.deepEqual(hitsOf("gospel of John chapter 1 John 1:17"), [["JHN.1.17", "John 1:17"]]);
  assert.deepEqual(hitsOf("chapter 3 John 3:16"), [["JHN.3.16", "John 3:16"]]);

  assert.deepEqual(hitsOf("2 Kings 25:1"), [["2KI.25.1", "2 Kings 25:1"]]);
  assert.deepEqual(hitsOf("2 John 1:12-14"), [["2JN.1.12", "2 John 1:12-14"], ["2JN.1.13", "2 John 1:12-14"]]);
  assert.deepEqual(hitsOf("1 Co 3:25"), []);
  assert.deepEqual(hitsOf("3 John 2:\n2 Beloved"), [["3JN.1.2", "3 John 2"]]);
  assert.deepEqual(hitsOf("3 John 2:\n3 John 2"), [["3JN.1.2", "3 John 2"]]);
});

test("parseScriptureHits handles Eph, 1 Cor, and II Th reference forms", () => {
  const result = parseScriptureHits({
    text: "Examples: Eph. 5:3; 1 Cor 9:11; II Th 3:6, 8, 9-13.",
    documentId: "doc-3",
    pageNumber: 4,
  });

  const refs = result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
  assert.deepEqual(refs, [
    "EPH.5.3",
    "1CO.9.11",
    "2TH.3.6",
    "2TH.3.8",
    "2TH.3.9",
    "2TH.3.10",
    "2TH.3.11",
    "2TH.3.12",
    "2TH.3.13",
  ]);
});

test("parseScriptureHits supports additional two-letter abbreviations", () => {
  const result = parseScriptureHits({
    text: "Short forms: Ge 1:1; Ex 3:14; Ju 1:24; Re 22:21.",
    documentId: "doc-4",
    pageNumber: 3,
  });

  const refs = result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
  assert.deepEqual(refs, ["GEN.1.1", "EXO.3.14", "JUD.1.24", "REV.22.21"]);
});

test("parseScriptureHits auto-supports roman numeral aliases from numeric aliases", () => {
  const result = parseScriptureHits({
    text: "Roman aliases: I Co 9:11; IIIJn 1:2; II Ti 3:16.",
    documentId: "doc-5",
    pageNumber: 8,
  });

  const refs = result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
  assert.deepEqual(refs, ["1CO.9.11", "3JN.1.2", "2TI.3.16"]);
});

test("parseScriptureHits supports compact numeric aliases for numbered books", () => {
  const result = parseScriptureHits({
    text: "Compact forms: 1co 9:11; 2th 3:6; 3jn 1:2.",
    documentId: "doc-6",
    pageNumber: 9,
  });

  const refs = result.hits.map((hit) => `${hit.book}.${hit.chapter}.${hit.verse}`);
  assert.deepEqual(refs, ["1CO.9.11", "2TH.3.6", "3JN.1.2"]);
});

test("parseScriptureHits keeps the matched page text as rawRef, collapsing whitespace", () => {
  const result = parseScriptureHits({
    text: "See Rom. 9:4 and Romans  10:8.",
    documentId: "doc-raw",
    pageNumber: 1,
  });

  assert.deepEqual(
    result.hits.map((hit) => [`${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef, hit.matchKind]),
    [
      ["ROM.9.4", "Rom. 9:4", "exact"],
      ["ROM.10.8", "Romans 10:8", "exact"],
    ],
  );
});

test("extractPageReferences returns shard JSON and raw reference count", () => {
  const result = extractPageReferences({
    text: "Romans 10:9-10 is one citation; Eph 5:3 is another.",
    documentId: "doc-7",
    pageNumber: 12,
  });

  assert.equal(result.referenceCount, 2);
  assert.deepEqual(result.entries.map((entry) => entry.ref), ["EPH.5.3", "ROM.10.10", "ROM.10.9"]);
  assert.equal(result.json.includes("\n"), false);

  const parsedJson = JSON.parse(result.json);
  assert.deepEqual(parsedJson, result.entries);
  assert.deepEqual(parsedJson[1].occurrences, [{ documentId: "doc-7", page: 12 }]);
});

test("extractPageReferences can pretty print JSON for local inspection", () => {
  const result = extractPageReferences(
    {
      text: "Ephesians 5:3 is mentioned here.",
      documentId: "doc-8",
      pageNumber: 7,
    },
    { prettyPrint: true },
  );

  assert.equal(result.json.includes("\n"), true);
  assert.deepEqual(JSON.parse(result.json), result.entries);
});

test("exportAdaptiveShards escalates to verse-level shards when thresholds are exceeded", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-shards-"));

  try {
    const hits = [
      {
        book: "ROM",
        chapter: 10,
        verse: 8,
        rawRef: "Romans 10:8",
        documentId: "doc-1",
        pageNumber: 1,
        title: "Doc 1",
      },
      {
        book: "ROM",
        chapter: 10,
        verse: 9,
        rawRef: "Romans 10:9",
        documentId: "doc-1",
        pageNumber: 1,
        title: "Doc 1",
      },
    ];

    const documents = [
      { documentId: "doc-1", title: "Doc 1", tags: ["Series"], hash: "deadbeef" },
    ];

    const resourcesExport = await exportAdaptiveShards(hits, documents, {
      outputDir,
      sourceMetadata: {
        name: "Paperless",
        documentStoreAddress: "https://paperless.example.com/api/documents/{documentId}/preview/#page={pageNumber}",
      },
      bookThresholdBytes: 1,
      chapterThresholdBytes: 1,
    });

    assert.equal(resourcesExport.shards.every((shard) => shard.scope === "verse"), true);
    assert.deepEqual(
      resourcesExport.shards.map((shard) => shard.file).sort(),
      ["ROM.10.8.json", "ROM.10.9.json"],
    );

    const libraryContent = await readFile(join(outputDir, "library.json"), "utf8");
    assert.equal(libraryContent.includes("\n"), false);
    const library = JSON.parse(libraryContent);
    assert.equal(library.name, "Paperless");
    assert.equal(library.source, "resources.json");
    assert.equal(library.documentStoreAddress, "https://paperless.example.com/api/documents/{documentId}/preview/#page={pageNumber}");

    const resourcesContent = await readFile(join(outputDir, "resources.json"), "utf8");
    const resources = JSON.parse(resourcesContent);
    assert.equal(resources.modifiedOn, library.modifiedOn);
    assert.equal(Array.isArray(resources.shards), true);

    const docsContent = await readFile(join(outputDir, "documents.json"), "utf8");
    const docs = JSON.parse(docsContent).documents;
    assert.equal(docs.length, 1);
    assert.equal(docs[0].documentId, "doc-1");
    assert.equal(docs[0].title, "Doc 1");
    assert.deepEqual(docs[0].tags, ["Series"]);
    assert.equal(docs[0].hash, "deadbeef");
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch replaces target-shard occurrences and creates missing book shards", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-1", pageNumber: 1 },
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-2", pageNumber: 2 },
        { book: "EPH", chapter: 5, verse: 3, rawRef: "Ephesians 5:3", documentId: "doc-1", pageNumber: 3 },
      ],
      [
        { documentId: "doc-1", title: "Doc 1", tags: [] },
        { documentId: "doc-2", title: "Doc 2", tags: [] },
      ],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    const replacement = extractPageReferences({
      text: "Romans 10:8 and Genesis 1:1",
      documentId: "doc-1",
      pageNumber: 9,
    });
    const firstPatch = await Patch(resourcesPath, [replacement.json]);
    const romShard = JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8"));
    const romEntry = romShard.find((entry) => entry.ref === "ROM.10.8");

    assert.deepEqual(romEntry.occurrences, [
      { documentId: "doc-2", page: 2 },
      { documentId: "doc-1", page: 9 },
    ]);
    const ephShard = JSON.parse(await readFile(join(outputDir, "references", "EPH.json"), "utf8"));
    assert.deepEqual(ephShard, [
      { ref: "EPH.5.3", raw: "Ephesians 5:3", occurrences: [{ documentId: "doc-1", page: 3 }] },
    ]);
    assert.deepEqual(firstPatch.shards.find((shard) => shard.refPrefix === "GEN"), {
      file: "GEN.json",
      scope: "book",
      refPrefix: "GEN",
    });
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "references", "GEN.json"), "utf8")), [
      { ref: "GEN.1.1", raw: "Genesis 1:1", occurrences: [{ documentId: "doc-1", page: 9 }] },
    ]);

    await Patch(resourcesPath, [replacement.json]);
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "references", "GEN.json"), "utf8")), [
      { ref: "GEN.1.1", raw: "Genesis 1:1", occurrences: [{ documentId: "doc-1", page: 9 }] },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch validates document IDs before mutating output", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-validation-"));

  try {
    await exportAdaptiveShards(
      [{ book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-1", pageNumber: 1 }],
      [{ documentId: "doc-1", title: "Doc 1", tags: [] }],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    const beforeResources = await readFile(resourcesPath, "utf8");
    const beforeShard = await readFile(join(outputDir, "references", "ROM.json"), "utf8");

    await assert.rejects(
      Patch(resourcesPath, [JSON.stringify([
        { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "missing", page: 4 }] },
      ])]),
      /document IDs not contained in the affiliated documents\.json: missing/,
    );

    assert.equal(await readFile(resourcesPath, "utf8"), beforeResources);
    assert.equal(await readFile(join(outputDir, "references", "ROM.json"), "utf8"), beforeShard);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch matches occurrences by hash when a document's documentId is a different, caller-chosen identifier", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-hash-identity-"));
  const hash = "a".repeat(64);

  try {
    // The manifest's documentId is a cloud file id, unrelated to the hash used to tag occurrences --
    // this is CloudControlService's own documents.json shape shared directly with Reshard/Patch.
    await exportAdaptiveShards(
      [{ book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: hash, pageNumber: 1 }],
      [{ documentId: "cloud-file-123", title: "Doc 1", tags: [], hash }],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    const replacement = extractPageReferences({ text: "Romans 10:8", documentId: hash, pageNumber: 4 });

    await Patch(resourcesPath, [replacement.json]);

    const romShard = JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8"));
    assert.deepEqual(romShard.find((entry) => entry.ref === "ROM.10.8").occurrences, [
      { documentId: hash, page: 4 },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch drops an entry left without occurrences when a document's raw spelling changes", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-raw-change-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 9, verse: 4, rawRef: "Rom 9:4", documentId: "doc-1", pageNumber: 1 },
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Rom 10:8", documentId: "doc-1", pageNumber: 1 },
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Rom 10:8", documentId: "doc-2", pageNumber: 2 },
      ],
      [
        { documentId: "doc-1", title: "Doc 1", tags: [] },
        { documentId: "doc-2", title: "Doc 2", tags: [] },
      ],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    await Patch(resourcesPath, [JSON.stringify([
      { ref: "ROM.9.4", raw: "Rom. 9:4", occurrences: [{ documentId: "doc-1", page: 1 }] },
      { ref: "ROM.10.8", raw: "Rom. 10:8", occurrences: [{ documentId: "doc-1", page: 1 }] },
    ])]);

    const romShard = JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8"));
    assert.deepEqual(
      romShard.sort((left, right) => `${left.ref}|${left.raw}`.localeCompare(`${right.ref}|${right.raw}`)),
      [
        { ref: "ROM.10.8", raw: "Rom 10:8", occurrences: [{ documentId: "doc-2", page: 2 }] },
        { ref: "ROM.10.8", raw: "Rom. 10:8", occurrences: [{ documentId: "doc-1", page: 1 }] },
        { ref: "ROM.9.4", raw: "Rom. 9:4", occurrences: [{ documentId: "doc-1", page: 1 }] },
      ],
    );
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("resolvePatchShardFiles identifies only the shard files a patch would touch, without reading any of them", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-resolve-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-1", pageNumber: 1 },
        { book: "EPH", chapter: 5, verse: 3, rawRef: "Ephesians 5:3", documentId: "doc-1", pageNumber: 2 },
      ],
      [{ documentId: "doc-1", title: "Doc 1", tags: [] }],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    const replacement = extractPageReferences({
      text: "Romans 10:8 and Genesis 1:1",
      documentId: "doc-1",
      pageNumber: 9,
    });

    const touchedFiles = await resolvePatchShardFiles(resourcesPath, [replacement.json]);

    // Only ROM (existing, touched) and GEN (new) are implicated -- EPH is left out entirely.
    assert.deepEqual(touchedFiles.sort(), ["GEN.json", "ROM.json"]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

async function writePatchFixture(outputDir, shards, shardContents) {
  await mkdir(join(outputDir, "references"), { recursive: true });
  await writeFile(join(outputDir, "resources.json"), JSON.stringify({ modifiedOn: "old", shards }), "utf8");
  await writeFile(join(outputDir, "documents.json"), JSON.stringify({
    documents: [
      { documentId: "doc-1", title: "Doc 1", tags: [] },
      { documentId: "doc-2", title: "Doc 2", tags: [] },
    ],
  }), "utf8");
  for (const [file, entries] of Object.entries(shardContents)) {
    await writeFile(join(outputDir, "references", file), JSON.stringify(entries), "utf8");
  }
  return join(outputDir, "resources.json");
}

async function readReferences(outputDir, file) {
  return JSON.parse(await readFile(join(outputDir, "references", file), "utf8"));
}

async function fileExists(path) {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

const romansBookFixture = {
  shards: [{ file: "ROM.json", scope: "book", refPrefix: "ROM" }],
  contents: {
    "ROM.json": [
      { ref: "ROM.1.1", raw: "Romans 1:1", occurrences: [{ documentId: "doc-1", page: 1 }] },
      { ref: "ROM.2.1", raw: "Romans 2:1", occurrences: [{ documentId: "doc-1", page: 1 }] },
    ],
  },
};

const romansGrowth = JSON.stringify([
  { ref: "ROM.1.1", raw: "Romans 1:1", occurrences: [{ documentId: "doc-2", page: 2 }] },
  ...[1, 2, 3, 4, 5].map((verse) => ({
    ref: `ROM.2.${verse}`,
    raw: `Romans 2:${verse}`,
    occurrences: [{ documentId: "doc-2", page: 2 }],
  })),
]);

test("PatchWithResult splits an oversized book shard into chapters, cascading an oversized chapter to verses", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-split-book-"));

  try {
    const resourcesPath = await writePatchFixture(outputDir, romansBookFixture.shards, romansBookFixture.contents);

    const result = await PatchWithResult(resourcesPath, [romansGrowth], {
      bookThresholdBytes: 200,
      chapterThresholdBytes: 200,
    });

    assert.deepEqual(result.resources.shards.map((shard) => [shard.file, shard.scope, shard.refPrefix]).sort(), [
      ["ROM.1.json", "chapter", "ROM.1"],
      ["ROM.2.1.json", "verse", "ROM.2.1"],
      ["ROM.2.2.json", "verse", "ROM.2.2"],
      ["ROM.2.3.json", "verse", "ROM.2.3"],
      ["ROM.2.4.json", "verse", "ROM.2.4"],
      ["ROM.2.5.json", "verse", "ROM.2.5"],
    ]);
    assert.deepEqual(result.writtenFiles.sort(), [
      "ROM.1.json", "ROM.2.1.json", "ROM.2.2.json", "ROM.2.3.json", "ROM.2.4.json", "ROM.2.5.json",
    ]);
    assert.deepEqual(result.removedFiles, ["ROM.json"]);
    assert.equal(await fileExists(join(outputDir, "references", "ROM.json")), false);
    assert.deepEqual(await readReferences(outputDir, "ROM.2.1.json"), [
      { ref: "ROM.2.1", raw: "Romans 2:1", occurrences: [{ documentId: "doc-1", page: 1 }, { documentId: "doc-2", page: 2 }] },
    ]);
    assert.deepEqual(JSON.parse(await readFile(resourcesPath, "utf8")).shards, result.resources.shards);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch preserves resources.json properties it doesn't manage, such as the display name", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-preserve-"));

  try {
    const resourcesPath = await writePatchFixture(outputDir, romansBookFixture.shards, romansBookFixture.contents);
    const original = JSON.parse(await readFile(resourcesPath, "utf8"));
    await writeFile(resourcesPath, JSON.stringify({
      ...original,
      name: "OneDrive",
      documentStoreAddress: "https://example.com/{documentId}",
      documentManifestAddress: "documents.json",
    }), "utf8");

    const result = await Patch(resourcesPath, [romansGrowth], { bookThresholdBytes: 200, chapterThresholdBytes: 200 });

    const written = JSON.parse(await readFile(resourcesPath, "utf8"));
    assert.equal(written.name, "OneDrive");
    assert.equal(written.documentStoreAddress, "https://example.com/{documentId}");
    assert.equal(written.documentManifestAddress, "documents.json");
    assert.notEqual(written.modifiedOn, "old");
    assert.equal(written.shards.some((shard) => shard.file === "ROM.json"), false);
    assert.equal(result.name, "OneDrive");
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch keeps oversized shards whole when no thresholds are supplied", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-no-split-"));

  try {
    const resourcesPath = await writePatchFixture(outputDir, romansBookFixture.shards, romansBookFixture.contents);

    const result = await PatchWithResult(resourcesPath, [romansGrowth]);

    assert.deepEqual(result.resources.shards, [{ file: "ROM.json", scope: "book", refPrefix: "ROM" }]);
    assert.deepEqual(result.writtenFiles, ["ROM.json"]);
    assert.deepEqual(result.removedFiles, []);
    assert.equal((await readReferences(outputDir, "ROM.json")).length, 6);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchWithResult splits an oversized chapter shard into verses and never splits a verse shard", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-split-chapter-"));

  try {
    const resourcesPath = await writePatchFixture(outputDir, [
      { file: "ROM.10.json", scope: "chapter", refPrefix: "ROM.10" },
      { file: "EPH.5.3.json", scope: "verse", refPrefix: "EPH.5.3" },
    ], {
      "ROM.10.json": [{ ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-1", page: 1 }] }],
      "EPH.5.3.json": [{ ref: "EPH.5.3", raw: "Ephesians 5:3", occurrences: [{ documentId: "doc-1", page: 1 }] }],
    });

    const result = await PatchWithResult(resourcesPath, [JSON.stringify([
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-2", page: 3 }] },
      { ref: "ROM.10.9", raw: "Romans 10:9", occurrences: [{ documentId: "doc-2", page: 3 }] },
      { ref: "ROM.10.10", raw: "Romans 10:10", occurrences: [{ documentId: "doc-2", page: 3 }] },
      {
        ref: "EPH.5.3",
        raw: "Ephesians 5:3",
        occurrences: [2, 3, 4, 5, 6].map((page) => ({ documentId: "doc-2", page })),
      },
    ])], { bookThresholdBytes: 50, chapterThresholdBytes: 150 });

    assert.deepEqual(result.resources.shards.map((shard) => shard.file).sort(), [
      "EPH.5.3.json", "ROM.10.10.json", "ROM.10.8.json", "ROM.10.9.json",
    ]);
    assert.deepEqual(result.removedFiles, ["ROM.10.json"]);
    assert.equal(await fileExists(join(outputDir, "references", "ROM.10.json")), false);
    assert.equal((await readReferences(outputDir, "EPH.5.3.json"))[0].occurrences.length, 6);
    assert.deepEqual((await readReferences(outputDir, "ROM.10.8.json"))[0].occurrences, [
      { documentId: "doc-1", page: 1 },
      { documentId: "doc-2", page: 3 },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Patch routes a new ref in a chapter-split book to a new chapter shard, and in a verse-split chapter to a new verse shard", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-routing-"));

  try {
    const resourcesPath = await writePatchFixture(outputDir, [
      { file: "ROM.9.json", scope: "chapter", refPrefix: "ROM.9" },
      { file: "ROM.10.8.json", scope: "verse", refPrefix: "ROM.10.8" },
    ], {
      "ROM.9.json": [{ ref: "ROM.9.1", raw: "Romans 9:1", occurrences: [{ documentId: "doc-1", page: 1 }] }],
      "ROM.10.8.json": [{ ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-1", page: 1 }] }],
    });
    const newShards = [JSON.stringify([
      { ref: "ROM.11.1", raw: "Romans 11:1", occurrences: [{ documentId: "doc-2", page: 2 }] },
      { ref: "ROM.10.9", raw: "Romans 10:9", occurrences: [{ documentId: "doc-2", page: 2 }] },
    ])];

    assert.deepEqual((await resolvePatchShardFiles(resourcesPath, newShards)).sort(), ["ROM.10.9.json", "ROM.11.json"]);

    const result = await PatchWithResult(resourcesPath, newShards);

    assert.deepEqual(result.resources.shards.map((shard) => [shard.file, shard.scope, shard.refPrefix]).sort(), [
      ["ROM.10.8.json", "verse", "ROM.10.8"],
      ["ROM.10.9.json", "verse", "ROM.10.9"],
      ["ROM.11.json", "chapter", "ROM.11"],
      ["ROM.9.json", "chapter", "ROM.9"],
    ]);
    assert.equal(await fileExists(join(outputDir, "references", "ROM.json")), false);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchWithResult merges a split piece into an already-listed shard, fetching it through ensureShardLocal", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-split-merge-"));
  const remoteDir = await mkdtemp(join(tmpdir(), "marginalia-patch-split-remote-"));

  try {
    // Legacy layout: a stray book shard alongside a chapter shard for the same book. The chapter shard
    // is listed but not staged locally, as with a remote-storage caller.
    const resourcesPath = await writePatchFixture(outputDir, [
      { file: "ROM.json", scope: "book", refPrefix: "ROM" },
      { file: "ROM.2.json", scope: "chapter", refPrefix: "ROM.2" },
    ], {
      "ROM.json": [{ ref: "ROM.2.5", raw: "Romans 2:5", occurrences: [{ documentId: "doc-1", page: 1 }] }],
    });
    await writeFile(join(remoteDir, "ROM.2.json"), JSON.stringify([
      { ref: "ROM.2.1", raw: "Romans 2:1", occurrences: [{ documentId: "doc-1", page: 7 }] },
    ]), "utf8");
    const fetched = [];

    const result = await PatchWithResult(resourcesPath, [JSON.stringify([
      { ref: "ROM.3.1", raw: "Romans 3:1", occurrences: [{ documentId: "doc-2", page: 2 }] },
    ])], {
      bookThresholdBytes: 100,
      chapterThresholdBytes: 10000,
      ensureShardLocal: async (file) => {
        if (await fileExists(join(outputDir, "references", file))) {
          return;
        }
        fetched.push(file);
        await copyFile(join(remoteDir, file), join(outputDir, "references", file));
      },
    });

    assert.deepEqual(fetched, ["ROM.2.json"]);
    assert.deepEqual(result.resources.shards.map((shard) => shard.file).sort(), ["ROM.2.json", "ROM.3.json"]);
    assert.deepEqual(result.writtenFiles.sort(), ["ROM.2.json", "ROM.3.json"]);
    assert.deepEqual(result.removedFiles, ["ROM.json"]);
    assert.deepEqual((await readReferences(outputDir, "ROM.2.json")).map((entry) => entry.ref), ["ROM.2.1", "ROM.2.5"]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
    await rm(remoteDir, { recursive: true, force: true });
  }
});
