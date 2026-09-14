import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  Patch,
  exportAdaptiveShards,
  extractPageReferences,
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
