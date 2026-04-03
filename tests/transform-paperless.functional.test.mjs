import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { PAPERLESS_SOURCE_TYPE } from "../packages/GitBible.Research.Load.Paperless/dist/index.js";
import {
  SqliteResearchRepository,
  openResearchDatabase,
} from "../packages/GitBible.Research.Transform/dist/index.js";
import { PaperlessTransformOrchestrator } from "../packages/GitBible.Research.Transform.Paperless/dist/index.js";

test("PaperlessTransformOrchestrator transforms only Paperless pages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitbible-transform-paperless-"));
  const dbPath = join(dir, "research.db");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    const paperlessPageId = repository.upsertPage(
      { sourceDocumentId: "p-1", pageNumber: 1, text: "Romans 10:9" },
      { id: "p-1", sourceType: PAPERLESS_SOURCE_TYPE, title: "Paperless Doc" },
    );

    repository.upsertPage(
      { sourceDocumentId: "x-1", pageNumber: 1, text: "Romans 10:8" },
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
