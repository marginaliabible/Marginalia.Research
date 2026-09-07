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

## Page Text References

Use `extractPageReferences` when you have a single page of document text and need the same JSON shape used by exported reference shards. Its JSON output is compact by default to avoid wasting storage space. Pass `{ prettyPrint: true }` as the second argument when running it locally for inspection or tests.

```ts
import { extractPageReferences } from "@marginalia/research-transform";

const pageReferences = extractPageReferences({
	text: "Ephesians 5:3 is mentioned here.",
	documentId: "document-123",
	pageNumber: 7,
});

console.log(pageReferences.json);
console.log(pageReferences.referenceCount);
```

`pageReferences.json` is a compact JSON array of shard-style entries by default:

```json
[
	{
		"ref": "EPH.5.3",
		"raw": "Ephesians 5:3",
		"occurrences": [
			{
				"documentId": "document-123",
				"page": 7
			}
		]
	}
]
```

For readable local output:

```ts
const pageReferences = extractPageReferences(candidate, { prettyPrint: true });
```

Ranges are expanded into verse entries in the JSON output, but `referenceCount` counts raw citations. For example, `Romans 10:9-10` contributes two verse entries and one reference count.

## Shard Export

`exportAdaptiveShards` writes verse data to a set of compact JSON shard files, a `library.json` source file, a `resources.json` shard index, and a companion `documents.json` file. Pass `{ prettyPrint: true }` in the options when running a local export and readable files are useful.

### resources.json

The resources file is a table of contents for the shard files. It has a required `modifiedOn` timestamp and a required `shards` array. Each entry in `shards` has:
- `file` — filename of the shard (e.g. `ROM.json`)
- `scope` — granularity of the shard: `"book"`, `"chapter"`, or `"verse"`
- `refPrefix` — the Bible reference prefix covered by that shard (e.g. `"ROM"`, `"ROM.8"`, `"ROM.8.1"`)

Optional fields include `name`, `documentStoreAddress`, `documentManifestAddress`, and `referencesAddress` when a source needs to override the parent `library.json` conventions.

Scopes are mutually exclusive per book: a book is written as a single shard unless it exceeds `bookThresholdBytes`, in which case it is split into chapter shards; chapters that exceed `chapterThresholdBytes` are further split into per-verse shards.

To resolve a reference (e.g. `ROM.8.1`), look up shards in order of specificity:
1. `refPrefix === "ROM.8.1"` (verse)
2. `refPrefix === "ROM.8"` (chapter)
3. `refPrefix === "ROM"` (book)