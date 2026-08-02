import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  SqliteCheckpointStore,
  SqliteResearchRepository,
  openResearchDatabase,
} from "../packages/Marginalia.Research.Transform/dist/index.js";

test("SqliteCheckpointStore marks and reads completion state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-checkpoints-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const checkpoints = new SqliteCheckpointStore(db);

    assert.equal(await checkpoints.hasCompleted("Paperless", "doc-1", "extract"), false);
    await checkpoints.markCompleted("Paperless", "doc-1", "extract");
    assert.equal(await checkpoints.hasCompleted("Paperless", "doc-1", "extract"), true);
    assert.equal(await checkpoints.hasCompleted("Paperless", "doc-1", "transform"), false);

    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SqliteResearchRepository upserts pages and replaces verse hits per page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-repository-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    const pageId = repository.upsertPage(
      { documentId: "doc-1", pageNumber: 3, text: "Initial text" },
      { id: "doc-1", sourceType: "Paperless", title: "Doc One" },
    );

    repository.upsertPage(
      { documentId: "doc-1", pageNumber: 3, text: "Updated text" },
      { id: "doc-1", sourceType: "Paperless", title: "Doc One" },
    );

    const pages = repository.listPages("Paperless");
    assert.equal(pages.length, 1);
    assert.equal(pages[0]?.text, "Updated text");

    repository.replaceVerseHitsForPage(pageId, [
      {
        book: "ROM",
        chapter: 10,
        verse: 9,
        rawRef: "Romans 10:9",
        documentId: "doc-1",
        pageNumber: 3,
      },
    ]);

    repository.replaceVerseHitsForPage(pageId, [
      {
        book: "ROM",
        chapter: 10,
        verse: 10,
        rawRef: "Romans 10:10",
        documentId: "doc-1",
        pageNumber: 3,
      },
    ]);

    const hits = repository.listVerseHits("Paperless");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.book, "ROM");
    assert.equal(hits[0]?.chapter, 10);
    assert.equal(hits[0]?.verse, 10);

    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SqliteResearchRepository persists document tags and returns deterministic arrays", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-repository-tags-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    repository.upsertPage(
      { documentId: "doc-tags", pageNumber: 1, text: "Romans 8:1" },
      {
        id: "doc-tags",
        sourceType: "Paperless",
        title: "Tagged Doc",
        tags: [" topic ", "Series", "series"],
      },
    );

    const documents = repository.listDocuments("Paperless");
    assert.equal(documents.length, 1);
    assert.equal(documents[0]?.documentId, "doc-tags");
    assert.deepEqual(documents[0]?.tags, ["Series", "topic"]);

    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
