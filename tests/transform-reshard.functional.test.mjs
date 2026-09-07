import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  exportAdaptiveShards,
} from "../packages/Marginalia.Research.Transform/dist/index.js";
import { Reshard } from "../packages/Marginalia.Research.Transform.Reshard/dist/index.js";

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
    assert.deepEqual(JSON.parse(await readFile(join(outputDir, "refs", "ROM.10.8.json"), "utf8")), [
      { ref: "ROM.10.8", raw: "Romans 10:8", occurrences: [{ documentId: "doc-1", page: 1 }] },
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
