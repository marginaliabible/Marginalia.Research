import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  RemoveDocumentsFromShards,
  resolvePatchShardFiles,
} from "../packages/Marginalia.Research.Transform/dist/index.js";
import {
  buildRemovalShardsFromTemplate,
  PatchFromTemplateWithResult,
  RemoveDocumentsFromTemplate,
} from "../packages/Marginalia.Research.Transform.Reshard/dist/index.js";

const TEMPLATE = "documents/{hash}/pages/page{page}.verses.json";

function occurrence(documentId, page = 1) {
  return { documentId, page };
}

function entry(ref, raw, ...occurrences) {
  return { ref, raw, occurrences };
}

/**
 * Lays out a library: resources.json listing `shards` ({ file, scope, refPrefix, entries }),
 * documents.json, and each package's verse files ({ [hash]: [[...page1 entries], [...page2]] }).
 */
async function createLibrary({ shards, documents, verseFiles = {} }) {
  const root = await mkdtemp(join(tmpdir(), "marginalia-remove-"));
  await mkdir(join(root, "references"), { recursive: true });
  for (const shard of shards) {
    await writeFile(join(root, "references", shard.file), JSON.stringify(shard.entries), "utf8");
  }
  await writeFile(join(root, "resources.json"), JSON.stringify({
    name: "OneDrive",
    modifiedOn: "2026-01-01T00:00:00.000Z",
    documentManifestAddress: "documents.json",
    referencesAddress: "references/",
    shards: shards.map(({ file, scope, refPrefix }) => ({ file, scope, refPrefix })),
  }), "utf8");
  await writeFile(join(root, "documents.json"), JSON.stringify({ documents }), "utf8");
  for (const [hash, pages] of Object.entries(verseFiles)) {
    await mkdir(join(root, "documents", hash, "pages"), { recursive: true });
    for (const [index, entries] of pages.entries()) {
      await writeFile(join(root, "documents", hash, "pages", `page${index + 1}.verses.json`), JSON.stringify(entries), "utf8");
    }
  }
  return root;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

test("RemoveDocumentsFromTemplate strips a removed hash only from the shards its verse files route to", async () => {
  const root = await createLibrary({
    shards: [
      { file: "ROM.json", scope: "book", refPrefix: "ROM", entries: [
        entry("ROM.1.1", "Rom 1:1", occurrence("hash-keep"), occurrence("hash-old", 4)),
        entry("ROM.1.2", "Romans 1:2", occurrence("hash-old", 5)),
      ] },
      // Not routed: the old document's verse files don't cite Genesis, so this shard is never read.
      { file: "GEN.json", scope: "book", refPrefix: "GEN", entries: [entry("GEN.1.1", "Gen 1:1", occurrence("hash-keep"))] },
    ],
    documents: [{ documentId: "doc-keep", title: "Keep", tags: [], hash: "hash-keep" }],
    // A different raw spelling than the shard holds: the whole-shard filter removes it regardless.
    verseFiles: { "hash-old": [[entry("ROM.1.1", "Romans 1:1", occurrence("hash-old", 4))], [entry("ROM.1.2", "Romans 1:2", occurrence("hash-old", 5))]] },
  });
  try {
    const staged = [];
    const result = await RemoveDocumentsFromTemplate({
      resourcesPath: join(root, "resources.json"),
      verseEntryPathTemplate: TEMPLATE,
      documentIds: ["hash-old"],
      ensureShardLocal: async (file) => { staged.push(file); },
    });

    assert.deepEqual(staged, ["ROM.json"]);
    assert.deepEqual(result.writtenFiles, ["ROM.json"]);
    assert.deepEqual(result.removedFiles, []);
    assert.deepEqual(result.removedOccurrences, { "hash-old": { occurrences: 2, shards: 1 } });
    assert.deepEqual(result.keptDocumentIds, []);
    assert.equal(result.scannedShards, 0);
    assert.deepEqual(await readJson(join(root, "references", "ROM.json")), [entry("ROM.1.1", "Rom 1:1", occurrence("hash-keep"))]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("PatchFromTemplateWithResult replaces a document in one pass: new hash added, old hash removed, each shard read once", async () => {
  const root = await createLibrary({
    shards: [
      { file: "ROM.json", scope: "book", refPrefix: "ROM", entries: [entry("ROM.1.1", "Rom 1:1", occurrence("hash-old"), occurrence("hash-other"))] },
      { file: "JHN.json", scope: "book", refPrefix: "JHN", entries: [entry("JHN.3.16", "John 3:16", occurrence("hash-old", 2))] },
    ],
    documents: [
      { documentId: "cloud-1", title: "Edited", tags: [], hash: "hash-new" },
      { documentId: "cloud-2", title: "Other", tags: [], hash: "hash-other" },
    ],
    verseFiles: {
      "hash-old": [[entry("ROM.1.1", "Rom 1:1", occurrence("hash-old")), entry("JHN.3.16", "John 3:16", occurrence("hash-old", 2))]],
      "hash-new": [[entry("ROM.1.1", "Rom 1:1", occurrence("hash-new")), entry("GEN.1.1", "Gen 1:1", occurrence("hash-new"))]],
    },
  });
  try {
    const staged = [];
    const resourcesPath = join(root, "resources.json");
    const result = await PatchFromTemplateWithResult({
      resourcesPath,
      verseEntryPathTemplate: TEMPLATE,
      documentIds: ["cloud-1", "hash-new"],
      removeDocumentIds: ["hash-old"],
      ensureShardLocal: async (file) => { staged.push(file); },
    });

    assert.deepEqual(staged.sort(), ["JHN.json", "ROM.json"]);
    assert.deepEqual(result.writtenFiles.sort(), ["GEN.json", "ROM.json"]);
    // John's only occurrence was the old version's, so the shard is deleted and unlisted.
    assert.deepEqual(result.removedFiles, ["JHN.json"]);
    assert.equal(await exists(join(root, "references", "JHN.json")), false);
    assert.deepEqual(result.removedOccurrences, { "hash-old": { occurrences: 2, shards: 2 } });
    assert.deepEqual(await readJson(join(root, "references", "ROM.json")), [
      entry("ROM.1.1", "Rom 1:1", occurrence("hash-other"), occurrence("hash-new")),
    ]);
    const resources = await readJson(resourcesPath);
    assert.deepEqual(resources.shards.map((shard) => shard.file).sort(), ["GEN.json", "ROM.json"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("removal routes against the current topology after a book was split into chapter and verse shards", async () => {
  const root = await createLibrary({
    shards: [
      { file: "JHN.1.json", scope: "chapter", refPrefix: "JHN.1", entries: [entry("JHN.1.1", "John 1:1", occurrence("hash-old"), occurrence("hash-keep"))] },
      { file: "JHN.3.16.json", scope: "verse", refPrefix: "JHN.3.16", entries: [entry("JHN.3.16", "John 3:16", occurrence("hash-old", 3))] },
      { file: "JHN.3.17.json", scope: "verse", refPrefix: "JHN.3.17", entries: [entry("JHN.3.17", "John 3:17", occurrence("hash-keep", 3))] },
    ],
    documents: [{ documentId: "doc-keep", title: "Keep", tags: [], hash: "hash-keep" }],
    // Indexed back when John was one JHN.json shard.
    verseFiles: { "hash-old": [[entry("JHN.1.1", "John 1:1", occurrence("hash-old"))], [], [entry("JHN.3.16", "John 3:16", occurrence("hash-old", 3))]] },
  });
  try {
    const resourcesPath = join(root, "resources.json");
    const removal = await buildRemovalShardsFromTemplate({ resourcesPath, verseEntryPathTemplate: TEMPLATE, documentIds: ["hash-old"] });
    assert.deepEqual((await resolvePatchShardFiles(resourcesPath, [], { removalShards: removal.shards })).sort(), ["JHN.1.json", "JHN.3.16.json"]);

    const result = await RemoveDocumentsFromTemplate({ resourcesPath, verseEntryPathTemplate: TEMPLATE, documentIds: ["hash-old"] });
    assert.deepEqual(result.removedOccurrences, { "hash-old": { occurrences: 2, shards: 2 } });
    assert.deepEqual(result.writtenFiles, ["JHN.1.json"]);
    assert.deepEqual(result.removedFiles, ["JHN.3.16.json"]);
    assert.deepEqual(await readJson(join(root, "references", "JHN.1.json")), [entry("JHN.1.1", "John 1:1", occurrence("hash-keep"))]);
    assert.deepEqual((await readJson(resourcesPath)).shards.map((shard) => shard.file), ["JHN.1.json", "JHN.3.17.json"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a hash a remaining document still uses is kept", async () => {
  const shardEntries = [entry("ROM.1.1", "Rom 1:1", occurrence("hash-shared"))];
  const root = await createLibrary({
    shards: [{ file: "ROM.json", scope: "book", refPrefix: "ROM", entries: shardEntries }],
    // An identical copy under another cloud id still publishes the hash.
    documents: [{ documentId: "copy", title: "Copy", tags: [], hash: "hash-shared" }],
    verseFiles: { "hash-shared": [[entry("ROM.1.1", "Rom 1:1", occurrence("hash-shared"))]] },
  });
  try {
    const result = await RemoveDocumentsFromTemplate({
      resourcesPath: join(root, "resources.json"),
      verseEntryPathTemplate: TEMPLATE,
      documentIds: ["hash-shared"],
    });
    assert.deepEqual(result.keptDocumentIds, ["hash-shared"]);
    assert.deepEqual(result.removedOccurrences, {});
    assert.deepEqual(result.writtenFiles, []);
    assert.deepEqual(await readJson(join(root, "references", "ROM.json")), shardEntries);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a hash without verse files (purged package) is found by scanning every listed shard", async () => {
  const root = await createLibrary({
    shards: [
      { file: "ROM.json", scope: "book", refPrefix: "ROM", entries: [entry("ROM.1.1", "Rom 1:1", occurrence("hash-gone"), occurrence("hash-keep"))] },
      { file: "GEN.json", scope: "book", refPrefix: "GEN", entries: [entry("GEN.1.1", "Gen 1:1", occurrence("hash-keep"))] },
      { file: "JUD.json", scope: "book", refPrefix: "JUD", entries: [entry("JUD.1.3", "Jude 3", occurrence("hash-gone", 9))] },
    ],
    documents: [{ documentId: "doc-keep", title: "Keep", tags: [], hash: "hash-keep" }],
  });
  try {
    const resourcesPath = join(root, "resources.json");
    const staged = [];
    const result = await RemoveDocumentsFromTemplate({
      resourcesPath,
      verseEntryPathTemplate: TEMPLATE,
      documentIds: ["hash-gone"],
      ensureShardLocal: async (file) => { staged.push(file); },
    });
    assert.equal(result.scannedShards, 3);
    assert.deepEqual(staged.sort(), ["GEN.json", "JUD.json", "ROM.json"]);
    assert.deepEqual(result.removedOccurrences, { "hash-gone": { occurrences: 2, shards: 2 } });
    assert.deepEqual(result.writtenFiles, ["ROM.json"]);
    assert.deepEqual(result.removedFiles, ["JUD.json"]);
    assert.equal(await exists(join(root, "references", "JUD.json")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("dryRun reports the removal without writing or deleting anything", async () => {
  const root = await createLibrary({
    shards: [
      { file: "ROM.json", scope: "book", refPrefix: "ROM", entries: [entry("ROM.1.1", "Rom 1:1", occurrence("hash-old"), occurrence("hash-keep"))] },
      { file: "JUD.json", scope: "book", refPrefix: "JUD", entries: [entry("JUD.1.3", "Jude 3", occurrence("hash-old"))] },
    ],
    documents: [{ documentId: "doc-keep", title: "Keep", tags: [], hash: "hash-keep" }],
  });
  try {
    const resourcesPath = join(root, "resources.json");
    const before = {
      resources: await readFile(resourcesPath, "utf8"),
      rom: await readFile(join(root, "references", "ROM.json"), "utf8"),
      jud: await readFile(join(root, "references", "JUD.json"), "utf8"),
    };
    const result = await RemoveDocumentsFromShards(resourcesPath, {
      documentIds: ["hash-old"],
      removalShards: [JSON.stringify([entry("ROM.1.1", "Rom 1:1", occurrence("hash-old")), entry("JUD.1.3", "Jude 3", occurrence("hash-old"))])],
      dryRun: true,
    });
    assert.deepEqual(result.removedOccurrences, { "hash-old": { occurrences: 2, shards: 2 } });
    assert.deepEqual(result.writtenFiles, ["ROM.json"]);
    assert.deepEqual(result.removedFiles, ["JUD.json"]);
    assert.equal(await readFile(resourcesPath, "utf8"), before.resources);
    assert.equal(await readFile(join(root, "references", "ROM.json"), "utf8"), before.rom);
    assert.equal(await readFile(join(root, "references", "JUD.json"), "utf8"), before.jud);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("buildRemovalShardsFromTemplate reports IDs with no verse files", async () => {
  const root = await createLibrary({
    shards: [],
    documents: [],
    verseFiles: { "hash-a": [[entry("ROM.1.1", "Rom 1:1", occurrence("hash-a"))]] },
  });
  try {
    const removal = await buildRemovalShardsFromTemplate({
      resourcesPath: join(root, "resources.json"),
      verseEntryPathTemplate: TEMPLATE,
      documentIds: ["hash-a", "hash-b"],
    });
    assert.equal(removal.shards.length, 1);
    assert.deepEqual(removal.missingDocumentIds, ["hash-b"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
