import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { PAPERLESS_SOURCE_TYPE } from "../packages/Marginalia.Research.Load.Paperless/dist/index.js";
import {
  SqliteResearchRepository,
  openResearchDatabase,
} from "../packages/Marginalia.Research.Transform/dist/index.js";
import { PaperlessTransformOrchestrator } from "../packages/Marginalia.Research.Transform.Paperless/dist/index.js";

test("PaperlessTransformOrchestrator transforms only Paperless pages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-transform-paperless-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    const paperlessPageId = repository.upsertPage(
      { documentId: "p-1", pageNumber: 1, text: "Romans 10:9" },
      { id: "p-1", sourceType: PAPERLESS_SOURCE_TYPE, title: "Paperless Doc" },
    );

    repository.upsertPage(
      { documentId: "x-1", pageNumber: 1, text: "Romans 10:8" },
      { id: "x-1", sourceType: "Other", title: "Other Doc" },
    );

    repository.replaceVerseHitsForPage(paperlessPageId, [
      {
        book: "GEN",
        chapter: 1,
        verse: 1,
        rawRef: "Genesis 1:1",
        documentId: "p-1",
        pageNumber: 1,
      },
    ]);

    const orchestrator = new PaperlessTransformOrchestrator();
    const result = await orchestrator.run(repository);

    assert.equal(result.transformedPages, 1);

    const paperlessHits = repository.listVerseHits(PAPERLESS_SOURCE_TYPE);
    assert.equal(paperlessHits.length, 1);
    assert.equal(paperlessHits[0]?.book, "ROM");
    assert.equal(paperlessHits[0]?.chapter, 10);
    assert.equal(paperlessHits[0]?.verse, 9);

    const otherHits = repository.listVerseHits("Other");
    assert.equal(otherHits.length, 0);

    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PaperlessTransformOrchestrator carries Verse heading context across pages of one document and resets for the next", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-transform-verse-headings-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    repository.upsertPage(
      { documentId: "gal-notes", pageNumber: 121, text: "Galatians 6:3\nVerse 3" },
      { id: "gal-notes", sourceType: PAPERLESS_SOURCE_TYPE, title: "Galatians" },
    );
    repository.upsertPage(
      { documentId: "gal-notes", pageNumber: 122, text: "Verse 3 refers to those.\nVerse 4" },
      { id: "gal-notes", sourceType: PAPERLESS_SOURCE_TYPE, title: "Galatians" },
    );
    repository.upsertPage(
      { documentId: "eph-notes", pageNumber: 1, text: "Verse 1" },
      { id: "eph-notes", sourceType: PAPERLESS_SOURCE_TYPE, title: "Ephesians" },
    );

    const orchestrator = new PaperlessTransformOrchestrator();
    const result = await orchestrator.run(repository, { includeChapters: false });

    assert.equal(result.transformedPages, 3);

    const hits = repository.listVerseHits(PAPERLESS_SOURCE_TYPE);
    const headingHits = hits.filter((hit) => /^verse\s+\d+$/i.test(hit.rawRef));

    assert.deepEqual(
      headingHits.map((hit) => [hit.documentId, hit.pageNumber, `${hit.book}.${hit.chapter}.${hit.verse}`, hit.rawRef]),
      [
        ["gal-notes", 121, "GAL.6.3", "Verse 3"],
        ["gal-notes", 122, "GAL.6.4", "Verse 4"],
      ],
    );

    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
