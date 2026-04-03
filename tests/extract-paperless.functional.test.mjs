import test from "node:test";
import assert from "node:assert/strict";

import { PaperlessExtractOrchestrator } from "../packages/GitBible.Research.Extract.Paperless/dist/index.js";
import { PAPERLESS_SOURCE_TYPE } from "../packages/GitBible.Research.Load.Paperless/dist/index.js";

test("PaperlessExtractOrchestrator processes non-completed docs and tracks counters", async () => {
  const downloads = [];
  const upserts = [];
  const completed = [];

  const fakeClient = {
    async *streamDocuments() {
      yield { id: 1, title: "Doc 1" };
      yield { id: 2, title: "Doc 2" };
    },
    async downloadDocument(docId) {
      downloads.push(docId);
      return new Uint8Array([11, 22, 33]);
    },
  };

  const extractor = {
    async *extract(input) {
      yield {
        sourceDocumentId: input.sourceDocumentId,
        pageNumber: 1,
        text: "Romans 10:9",
      };
      yield {
        sourceDocumentId: input.sourceDocumentId,
        pageNumber: 2,
        text: "Romans 10:10",
      };
    },
  };

  const checkpoints = {
    async hasCompleted(sourceType, docId, stage) {
      return sourceType === PAPERLESS_SOURCE_TYPE && docId === "2" && stage === "extract";
    },
    async markCompleted(sourceType, docId, stage) {
      completed.push({ sourceType, docId, stage });
    },
  };

  const sink = {
    async upsertPage(record, document) {
      upserts.push({ record, document });
    },
  };

  const orchestrator = new PaperlessExtractOrchestrator({ extractor });
  const result = await orchestrator.run(fakeClient, sink, checkpoints);

  assert.deepEqual(result, {
    processedDocuments: 1,
    skippedDocuments: 1,
    extractedPages: 2,
  });

  assert.deepEqual(downloads, ["1"]);
  assert.equal(upserts.length, 2);
  assert.equal(upserts[0]?.document.id, "1");
  assert.equal(upserts[1]?.record.pageNumber, 2);
  assert.deepEqual(completed, [{ sourceType: PAPERLESS_SOURCE_TYPE, docId: "1", stage: "extract" }]);
});
