# @marginalia/research-transform

Transform-stage parsing, storage, dedupe, and shard export helpers for Marginalia research pipelines.

## Install

```bash
npm install @marginalia/research-transform
```

## Includes

1. Scripture reference parsing and book helpers
2. Dedupe utilities
3. SQLite storage, schema, and checkpoint helpers
4. JSON shard export helpers

## Runtime

Node 22 or newer.

This package contains the main processing and persistence primitives used after extraction.

## Shard Export

`exportAdaptiveShards` writes verse data to a set of JSON shard files and a `manifest.json` index alongside them.

### manifest.json

The manifest is a table of contents for the shard files. Each entry in `shards` has:
- `file` — filename of the shard (e.g. `ROM.json`)
- `scope` — granularity of the shard: `"book"`, `"chapter"`, or `"verse"`
- `refPrefix` — the Bible reference prefix covered by that shard (e.g. `"ROM"`, `"ROM.8"`, `"ROM.8.1"`)

Scopes are mutually exclusive per book: a book is written as a single shard unless it exceeds `bookThresholdBytes`, in which case it is split into chapter shards; chapters that exceed `chapterThresholdBytes` are further split into per-verse shards.

To resolve a reference (e.g. `ROM.8.1`), look up shards in order of specificity:
1. `refPrefix === "ROM.8.1"` (verse)
2. `refPrefix === "ROM.8"` (chapter)
3. `refPrefix === "ROM"` (book)