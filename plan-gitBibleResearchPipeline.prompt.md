## Plan: Integrate Paperless Research Pipeline

Build a Node-based, reusable Load/Extract/Transform pipeline for Paperless that uses API text for coarse filtering, PDF page extraction for page-level attribution, embedded SQLite for resumable intermediate state, and adaptive JSON sharding for final output.

**Steps**
1. Define package boundaries:
2. GitBible.Research.Load for source-agnostic load contracts and checkpoint orchestration.
3. GitBible.Research.Load.Paperless for API auth, pagination, metadata retrieval, file download streams, and optional marker/tag write-back.
4. GitBible.Research.Extract for source-agnostic extraction contracts and canonical extraction records.
5. GitBible.Research.Extract.PDF for bounded-memory PDF page text extraction, intentionally designed for standalone reuse.
6. GitBible.Research.Extract.Paperless to orchestrate candidate docs from Paperless and delegate PDF extraction to GitBible.Research.Extract.PDF.
7. GitBible.Research.Transform for technology-agnostic Scripture parsing and normalization: abbreviations, reference parsing, range expansion, and per-page deduplication.
8. Keep chapter/verse parsing isolated behind stable APIs so it can later become its own npm package with minimal refactor.
9. GitBible.Research.Transform.Paperless for Paperless-specific enrichment such as reconstructable doc/page link metadata.
10. Implement embedded SQLite intermediary storage with normalized tables: documents, pages, verse_hits, checkpoints, schema_meta.
11. Normalize page storage: store page text once in pages and reference from verse_hits.
12. Commit progress in small batches and use atomic write practices for restart safety.
13. Emit adaptive final JSON shards:
14. One file per book by default.
15. Split to chapter files only when book threshold is exceeded.
16. Split to verse files only when chapter threshold is exceeded.
17. Add finalize/compaction pass to enforce shard thresholds and keep manifests consistent.
18. Implement in a separate exporter repo; keep Paperless deployment workspace changes minimal and operational only.

**Relevant files**
1. package.json
2. packages/GitBible.Research.Load/src
3. packages/GitBible.Research.Load.Paperless/src
4. packages/GitBible.Research.Extract/src
5. packages/GitBible.Research.Extract.PDF/src
6. packages/GitBible.Research.Extract.Paperless/src
7. packages/GitBible.Research.Transform/src
8. packages/GitBible.Research.Transform.Paperless/src
9. packages/GitBible.Research.Transform/src/storage/sqlite
10. packages/GitBible.Research.Transform/src/output
11. apps/paperless-exporter-cli/src

**Verification**
1. Confirm API content is used only for coarse filtering and page text comes from PDF extraction.
2. Confirm Romans 10:8-11 expands to four verse entries.
3. Confirm duplicate references on one page collapse to one normalized occurrence.
4. Confirm interruption and restart resume behavior with minimal repeated work.
5. Confirm normalized SQLite storage: page text exists once per page row only.
6. Confirm shard escalation behavior: book to chapter to verse only when thresholds are exceeded.
7. Confirm bounded memory behavior with large PDFs.
8. Confirm output includes metadata sufficient to reconstruct doc/page links from Paperless URL.
9. Confirm dependency boundaries: Paperless-specific packages depend on PDF-specific packages where needed; shared logic stays technology-agnostic.

**Decisions**
1. Node.js with embedded SQLite.
2. Paperless API content for coarse filter only.
3. PDF-based page attribution for detailed hits.
4. Extract.PDF designed for future standalone npm reuse.
5. Scripture parsing kept reusable and technology-agnostic.
6. Adaptive threshold-triggered shard splitting.

**Scope Boundaries**
1. Included: load, extract, transform pipeline; normalized storage; resumability; final JSON shard generation.
2. Excluded: Paperless OCR internals, Paperless schema changes, Bible app UI concerns.
