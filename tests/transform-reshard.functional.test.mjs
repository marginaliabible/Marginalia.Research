import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  exportAdaptiveShards,
  resolvePatchShardFiles,
} from "../packages/Marginalia.Research.Transform/dist/index.js";
import {
  buildNewShardsFromTemplate,
  PatchFromTemplate,
  PatchFromTemplateWithResult,
  Reshard,
  ReshardFromTemplate,
} from "../packages/Marginalia.Research.Transform.Reshard/dist/index.js";

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

test("Reshard reconstructs mixed shard data and replaces the configured shard set", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-1", pageNumber: 1 },
        { book: "ROM", chapter: 10, verse: 9, rawRef: "Romans 10:9", documentId: "doc-1", pageNumber: 2 },
      ],
      [{ documentId: "doc-1", title: "Doc 1", tags: ["Series"], hash: "hash-1" }],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    const resourcesPath = join(outputDir, "resources.json");
    const originalLibrary = await readFile(join(outputDir, "library.json"), "utf8");
    const originalDocuments = await readFile(join(outputDir, "documents.json"), "utf8");
    const resources = JSON.parse(await readFile(resourcesPath, "utf8"));

    await rename(join(outputDir, "documents.json"), join(outputDir, "manifest.json"));
    await rename(join(outputDir, "references"), join(outputDir, "refs"));
    resources.documentManifestAddress = "manifest.json";
    resources.referencesAddress = "refs/";
    await writeFile(resourcesPath, JSON.stringify(resources), "utf8");

    const result = await Reshard(resourcesPath, {
      bookThresholdBytes: 1,
      chapterThresholdBytes: 1,
    });

    assert.deepEqual(result.shards.map((shard) => shard.file).sort(), ["ROM.10.8.json", "ROM.10.9.json"]);
    assert.equal(await exists(join(outputDir, "refs", "ROM.json")), false);
    assert.equal(await exists(join(outputDir, "refs", "ROM.10.8.json")), true);
    assert.equal(await exists(join(outputDir, "refs", "ROM.10.9.json")), true);
    // Re-tagged with the document's content hash, which is what shards identify documents by.
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "refs", "ROM.10.8.json"), "utf8")), [
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "hash-1", page: 1 }] },
    ]);
    assert.equal(await readFile(join(outputDir, "library.json"), "utf8"), originalLibrary);
    assert.equal(await readFile(join(outputDir, "manifest.json"), "utf8"), originalDocuments);
    assert.equal(result.documentManifestAddress, "manifest.json");
    assert.equal(result.referencesAddress, "refs/");
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("Reshard leaves live output unchanged when a shard is malformed", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-failure-"));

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
    const shardPath = join(outputDir, "references", "ROM.json");
    const beforeShard = await readFile(shardPath, "utf8");
    await writeFile(shardPath, "not-json", "utf8");

    await assert.rejects(Reshard(resourcesPath, { bookThresholdBytes: 1, chapterThresholdBytes: 1 }));

    assert.equal(await readFile(resourcesPath, "utf8"), beforeResources);
    assert.equal(await readFile(shardPath, "utf8"), "not-json");
    assert.notEqual(await readFile(shardPath, "utf8"), beforeShard);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("ReshardFromTemplate discovers paged files for manifest documents and supports ranges", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-template-"));

  try {
    const documents = {
      documents: [
        { documentId: "doc-one", title: "Doc One", tags: ["A"], hash: "abcdef" },
        { documentId: "doc-two", title: "Doc Two", tags: ["B"], hash: "123456" },
      ],
    };
    await writeFile(join(outputDir, "documents.json"), JSON.stringify(documents), "utf8");
    await mkdir(join(outputDir, "pages", "doc", "abc"), { recursive: true });
    await mkdir(join(outputDir, "pages", "doc", "123"), { recursive: true });
    await writeFile(join(outputDir, "pages", "doc", "abc", "page1.verses.json"), JSON.stringify([
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-one", page: 1 }] },
    ]), "utf8");
    await writeFile(join(outputDir, "pages", "doc", "abc", "page2.verses.json"), JSON.stringify([
      { ref: "ROM.10.9", raw: "Romans 10:9", occurrences: [{ documentId: "doc-one", page: 2 }] },
    ]), "utf8");
    await writeFile(join(outputDir, "pages", "doc", "123", "page1.verses.json"), JSON.stringify([
      { ref: "GEN.1.1", raw: "Genesis 1:1", occurrences: [{ documentId: "doc-two", page: 1 }] },
    ]), "utf8");
    await mkdir(join(outputDir, "references"), { recursive: true });
    await writeFile(join(outputDir, "references", "OLD.json"), "[]", "utf8");
    const resourcesPath = join(outputDir, "resources.json");
    await writeFile(resourcesPath, JSON.stringify({
      modifiedOn: "old",
      name: "Caller-owned",
      custom: { keep: true },
      shards: [{ file: "OLD.json", scope: "book", refPrefix: "OLD" }],
    }), "utf8");

    const result = await ReshardFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "pages/{documentId[0..3]}/{hash[0..3]}/page{page}.verses.json",
      bookThresholdBytes: 1,
      chapterThresholdBytes: 1,
    });

    assert.deepEqual(result.shards.map((shard) => shard.file).sort(), [
      "GEN.1.1.json",
      "ROM.10.8.json",
      "ROM.10.9.json",
    ]);
    assert.equal(await exists(join(outputDir, "references", "OLD.json")), false);
    assert.deepEqual(JSON.parse(await readFile(resourcesPath, "utf8")).custom, { keep: true });
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("ReshardFromTemplate reads one file per document when page is absent", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-template-single-"));

  try {
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({
      documents: [{ documentId: "doc-one", title: "Doc One", tags: [], hash: "abcdef" }],
    }), "utf8");
    await mkdir(join(outputDir, "single", "do", "cd"), { recursive: true });
    await writeFile(join(outputDir, "single", "do", "cd", "entries.json"), JSON.stringify([
      { ref: "EPH.5.3", raw: "Ephesians 5:3", occurrences: [{ documentId: "doc-one", page: 7 }] },
    ]), "utf8");
    const resourcesPath = join(outputDir, "resources.json");
    await writeFile(resourcesPath, JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");

    const result = await ReshardFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "single/{documentId[0..2]}/{hash[2..4]}/entries.json",
      bookThresholdBytes: 10000,
      chapterThresholdBytes: 10000,
    });

    assert.deepEqual(result.shards.map((shard) => shard.file), ["EPH.json"]);
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "references", "EPH.json"), "utf8")), [
      { ref: "EPH.5.3", raw: "Ephesians 5:3", occurrences: [{ documentId: "abcdef", page: 7 }] },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("ReshardFromTemplate tags occurrences by content hash and stages documents sharing one hash once", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-hash-"));
  const hash = "f".repeat(64);

  try {
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({
      documents: [
        { documentId: "cloud-item-1", title: "Copy 1", tags: [], hash },
        { documentId: "cloud-item-2", title: "Copy 2", tags: [], hash },
      ],
    }), "utf8");
    await mkdir(join(outputDir, "docs", hash), { recursive: true });
    await writeFile(join(outputDir, "docs", hash, "page1.verses.json"), JSON.stringify([
      { ref: "ROM.1.1", raw: "Rom 1:1", occurrences: [{ documentId: hash, page: 1 }] },
      // An occurrence tagged with a provider id still lands under the hash.
      { ref: "ROM.1.2", raw: "Rom 1:2", occurrences: [{ documentId: "cloud-item-2", page: 1 }] },
    ]), "utf8");
    const resourcesPath = join(outputDir, "resources.json");
    await writeFile(resourcesPath, JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");

    const result = await ReshardFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "docs/{hash}/page{page}.verses.json",
      bookThresholdBytes: 10000,
      chapterThresholdBytes: 10000,
    });

    assert.deepEqual(result.shards.map((shard) => shard.file), ["ROM.json"]);
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8")), [
      { ref: "ROM.1.1", raw: "Rom 1:1", occurrences: [{ documentId: hash, page: 1 }] },
      { ref: "ROM.1.2", raw: "Rom 1:2", occurrences: [{ documentId: hash, page: 1 }] },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("ReshardFromTemplate reads every page after a missing one", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-gap-"));

  try {
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({
      documents: [{ documentId: "doc", title: "Doc", tags: [], hash: "abc" }],
    }), "utf8");
    await mkdir(join(outputDir, "docs", "abc"), { recursive: true });
    // Pages 2 and 3 have no text, so no verse file; pages 1, 4 and 10 do.
    for (const page of [1, 4, 10]) {
      await writeFile(join(outputDir, "docs", "abc", `page${page}.verses.json`), JSON.stringify([
        { ref: `ROM.${page}.1`, raw: `Rom ${page}:1`, occurrences: [{ documentId: "abc", page }] },
      ]), "utf8");
    }
    await writeFile(join(outputDir, "docs", "abc", "page4.txt"), "not a verse file", "utf8");
    const resourcesPath = join(outputDir, "resources.json");
    await writeFile(resourcesPath, JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");

    await ReshardFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "docs/{hash}/page{page}.verses.json",
      bookThresholdBytes: 10000,
      chapterThresholdBytes: 10000,
    });

    const entries = JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8"));
    assert.deepEqual(entries.map((entry) => entry.ref).sort(), ["ROM.1.1", "ROM.10.1", "ROM.4.1"]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("ReshardFromTemplate stages a large library in one transaction", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-reshard-bulk-"));

  try {
    const documents = Array.from({ length: 20 }, (_, index) => ({ documentId: `doc-${index}`, title: `Doc ${index}`, tags: [], hash: `h${index}` }));
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({ documents }), "utf8");
    for (const document of documents) {
      await mkdir(join(outputDir, "docs", document.hash), { recursive: true });
      for (let page = 1; page <= 10; page += 1) {
        const entries = Array.from({ length: 100 }, (_, verse) => ({
          ref: `PSA.${page}.${verse + 1}`,
          raw: `Ps ${page}:${verse + 1}`,
          occurrences: [{ documentId: document.hash, page }],
        }));
        await writeFile(join(outputDir, "docs", document.hash, `page${page}.verses.json`), JSON.stringify(entries), "utf8");
      }
    }
    const resourcesPath = join(outputDir, "resources.json");
    await writeFile(resourcesPath, JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");

    const startedAt = Date.now();
    await ReshardFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "docs/{hash}/page{page}.verses.json",
      bookThresholdBytes: 10_000_000,
      chapterThresholdBytes: 10_000_000,
    });
    const elapsedMs = Date.now() - startedAt;

    const entries = JSON.parse(await readFile(join(outputDir, "references", "PSA.json"), "utf8"));
    assert.equal(entries.reduce((total, entry) => total + entry.occurrences.length, 0), 20_000);
    // Autocommitting 20k rows takes tens of seconds; one transaction takes well under one.
    assert.ok(elapsedMs < 15_000, `reshard took ${elapsedMs}ms`);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchFromTemplate patches only selected documents", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-template-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-one", pageNumber: 1 },
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-two", pageNumber: 1 },
      ],
      [
        { documentId: "doc-one", title: "Doc One", tags: [], hash: "abc" },
        { documentId: "doc-two", title: "Doc Two", tags: [], hash: "def" },
      ],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    await mkdir(join(outputDir, "updates"), { recursive: true });
    await writeFile(join(outputDir, "updates", "doc-one.json"), JSON.stringify([
      { ref: "ROM.10.9", raw: "Romans 10:9", occurrences: [{ documentId: "doc-one", page: 4 }] },
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-two", page: 99 }] },
    ]), "utf8");

    await PatchFromTemplate({
      resourcesPath: join(outputDir, "resources.json"),
      verseEntryPathTemplate: "updates/{documentId}.json",
      documentIds: ["doc-one"],
    });

    const romShard = JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8"));
    assert.deepEqual(romShard.find((entry) => entry.ref === "ROM.10.8").occurrences, [
      { documentId: "doc-two", page: 1 },
    ]);
    assert.deepEqual(romShard.find((entry) => entry.ref === "ROM.10.9").occurrences, [
      { documentId: "doc-one", page: 4 },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchFromTemplateWithResult passes thresholds through so an oversized patched shard is split", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-template-split-"));

  try {
    await exportAdaptiveShards(
      [{ book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-two", pageNumber: 1 }],
      [
        { documentId: "doc-one", title: "Doc One", tags: [], hash: "abc" },
        { documentId: "doc-two", title: "Doc Two", tags: [], hash: "def" },
      ],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    await mkdir(join(outputDir, "updates"), { recursive: true });
    await writeFile(join(outputDir, "updates", "doc-one.json"), JSON.stringify([
      { ref: "ROM.1.1", raw: "Romans 1:1", occurrences: [{ documentId: "doc-one", page: 4 }] },
    ]), "utf8");

    const result = await PatchFromTemplateWithResult({
      resourcesPath: join(outputDir, "resources.json"),
      verseEntryPathTemplate: "updates/{documentId}.json",
      documentIds: ["doc-one"],
      bookThresholdBytes: 100,
      chapterThresholdBytes: 10000,
    });

    assert.deepEqual(result.resources.shards.map((shard) => shard.file).sort(), ["ROM.1.json", "ROM.10.json"]);
    assert.deepEqual(result.writtenFiles.sort(), ["ROM.1.json", "ROM.10.json"]);
    assert.deepEqual(result.removedFiles, ["ROM.json"]);
    assert.equal(await exists(join(outputDir, "references", "ROM.json")), false);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("buildNewShardsFromTemplate + resolvePatchShardFiles identify the exact touched shard(s) before Patch runs", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-resolve-template-"));

  try {
    await exportAdaptiveShards(
      [
        { book: "ROM", chapter: 10, verse: 8, rawRef: "Romans 10:8", documentId: "doc-one", pageNumber: 1 },
        { book: "EPH", chapter: 5, verse: 3, rawRef: "Ephesians 5:3", documentId: "doc-two", pageNumber: 1 },
      ],
      [
        { documentId: "doc-one", title: "Doc One", tags: [], hash: "abc" },
        { documentId: "doc-two", title: "Doc Two", tags: [], hash: "def" },
      ],
      {
        outputDir,
        sourceMetadata: { name: "Test" },
        bookThresholdBytes: 10000,
        chapterThresholdBytes: 10000,
      },
    );

    await mkdir(join(outputDir, "updates"), { recursive: true });
    await writeFile(join(outputDir, "updates", "doc-one.json"), JSON.stringify([
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-one", page: 4 }] },
    ]), "utf8");

    const resourcesPath = join(outputDir, "resources.json");
    const newShards = await buildNewShardsFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: "updates/{documentId}.json",
      documentIds: ["doc-one"],
    });
    const touchedFiles = await resolvePatchShardFiles(resourcesPath, newShards);

    // Only ROM is implicated -- EPH (a different document's shard) is never named or read.
    assert.deepEqual(touchedFiles, ["ROM.json"]);
    assert.equal(await exists(join(outputDir, "references", "EPH.json")), true);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchFromTemplate reads verse files shared by identical-content documents once", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-template-shared-hash-"));

  try {
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({
      documents: [
        { documentId: "cloud-original", title: "Original", tags: [], hash: "abc" },
        { documentId: "cloud-copy", title: "Copy", tags: [], hash: "abc" },
      ],
    }), "utf8");
    await writeFile(join(outputDir, "resources.json"), JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");
    await mkdir(join(outputDir, "references"), { recursive: true });
    await mkdir(join(outputDir, "pages", "abc"), { recursive: true });
    await writeFile(join(outputDir, "pages", "abc", "page1.verses.json"), JSON.stringify([
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "abc", page: 1 }] },
    ]), "utf8");

    const result = await PatchFromTemplate({
      resourcesPath: join(outputDir, "resources.json"),
      verseEntryPathTemplate: "pages/{hash}/page{page}.verses.json",
      documentIds: ["abc", "cloud-copy"],
    });

    assert.deepEqual(result.shards.map((shard) => shard.file), ["ROM.json"]);
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "references", "ROM.json"), "utf8")), [
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "abc", page: 1 }] },
    ]);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("PatchFromTemplate rejects requested document IDs absent from the manifest", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "marginalia-patch-template-validation-"));

  try {
    await writeFile(join(outputDir, "documents.json"), JSON.stringify({
      documents: [{ documentId: "doc-one", title: "Doc One", tags: [] }],
    }), "utf8");
    await writeFile(join(outputDir, "resources.json"), JSON.stringify({ modifiedOn: "old", shards: [] }), "utf8");

    await assert.rejects(
      PatchFromTemplate({
        resourcesPath: join(outputDir, "resources.json"),
        verseEntryPathTemplate: "updates/{documentId}.json",
        documentIds: ["missing"],
      }),
      /PatchFromTemplate contains document IDs not contained in the affiliated documents\.json: missing/,
    );
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});
