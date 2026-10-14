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

### Incremental Patching

Use `Patch` to update an existing export when new page processing produces shard JSON without regenerating every shard:

```ts
import { Patch } from "@marginalia/research-transform";

await Patch("/path/to/resources.json", [pageReferences.json]);
```

The first argument is the local path to `resources.json`. `Patch` resolves `documentManifestAddress` and `referencesAddress` from that resource file, falling back to `documents.json` and `references/` relative to the resource file. It first validates every distinct `documentId` in the incoming shard JSON, so an unknown document fails before any output is changed. Each manifest document is matched against these ids by either its own `documentId` or its `hash` property (whichever matches) — so the manifest's `documentId` is free to be any caller-chosen identifier (e.g. a cloud file id) even when occurrences are tagged with the document's content hash instead. For matched document IDs, existing occurrences in the incoming references' target shards are replaced with the incoming occurrences while occurrences from other documents and unrelated shards are preserved. Reapplying the same patch is idempotent. In `resources.json`, only `shards` and `modifiedOn` are changed; other properties (such as `name` or `documentStoreAddress`) are caller-owned and preserved.

Only target shard files are read; the complete resource shard set is not scanned. A reference not covered by the current resource index is added to a new shard at the deepest level its book is already split into: a verse shard (e.g. `ROM.10.9.json`) when its chapter already has verse shards, a chapter shard (e.g. `ROM.11.json`) when its book already has chapter or verse shards, otherwise a book-level shard such as `GEN.json`. The new shard is added to `resources.shards`. `Patch` currently works with local filesystem exports; object-storage support should be provided by a future storage adapter.

#### Size thresholds

Pass `bookThresholdBytes` / `chapterThresholdBytes` as a third argument to keep patched shards within the same limits `exportAdaptiveShards` uses:

```ts
await Patch("/path/to/resources.json", [pageReferences.json], {
  bookThresholdBytes: 500_000,
  chapterThresholdBytes: 500_000,
});
```

Each patched or new shard is size-checked before it is written. A book shard over `bookThresholdBytes` is never written; it is split into chapter shards instead, with any chapter still over `chapterThresholdBytes` split into verse shards. A chapter shard over `chapterThresholdBytes` is split into verse shards. Verse shards are never split. Only the oversized shard's own entries are involved; no other shard is read and no SQLite database is used. The replaced file is deleted and its `resources.shards` entry is replaced by the new ones. Without thresholds, `Patch` never splits.

`PatchWithResult` takes the same arguments and returns `{ resources, writtenFiles, removedFiles, removedOccurrences, keptDocumentIds, scannedShards }` so remote-storage callers can upload exactly the files written and delete exactly the files a split replaced (or a removal emptied). If a split produces a piece whose filename is already listed in `resources.shards` (possible only with older layouts), the piece is merged into it. `ensureShardLocal(file)` is called before every read of a listed shard, so a remote-storage caller can fetch shards lazily; it may be called for a file that is already local and must be idempotent.

`planShards(entries, { scope, refPrefix }, thresholds)` exposes the book to chapter to verse decision itself; both `exportAdaptiveShards` and `Patch` use it.

**Note** Due to the nature of the method, `Patch` does not presently support remote `resources.json` files containing remote URLs for `documentManifestAddress` or `referencesAddress`.

Callers backed by remote storage (no local copy of the full shard set) can call `resolvePatchShardFiles(resourcesPath, newShards, { removalShards })` first to learn exactly which shard files (new and existing) a given `Patch` call will touch, without reading any shard content — fetch just those files locally, then call `PatchWithResult` and mirror its `writtenFiles` / `removedFiles` back to storage. Upload the written shards before `resources.json`, and delete the removed shards after it, so readers never see `resources.json` list a file that isn't there yet.

### Removing documents

`Patch` only replaces occurrences of documents present in the incoming entries, so a document that leaves the library (deselected, or edited and re-indexed under a new content hash) needs an explicit removal:

```ts
import { PatchWithResult, RemoveDocumentsFromShards } from "@marginalia/research-transform";

// Replace: add the new version and remove the old one in one pass (each shard read and written once).
await PatchWithResult(resourcesPath, newVersionShards, {
  removeDocumentIds: [oldHash],
  removalShards: oldVersionVerseFiles, // the old version's own page verse JSON, used only for routing
});

// Removal only.
await RemoveDocumentsFromShards(resourcesPath, { documentIds: [hash], removalShards, dryRun: true });
```

- Occurrences tagged with a removed ID are dropped from every shard its `removalShards` entries route to. Routing uses the same longest-prefix match against the **current** `resources.shards` as additions, so a book split into chapter or verse shards since the document was indexed is handled. Removal never creates a shard. The filter is per shard and per ID, so raw spellings don't need to match.
- IDs in `scanForDocumentIds` have no routing data (e.g. their package was purged): every listed shard is read, one at a time, and stripped of them. `scannedShards` reports how many.
- An ID that documents.json still uses (as `documentId` or `hash`, e.g. an identical copy) or that the incoming entries carry is never removed; it is reported in `keptDocumentIds`.
- A shard left with no entries is deleted, unlisted, and reported in `removedFiles`. Small shards are never merged back.
- `removedOccurrences` maps each removed ID to `{ occurrences, shards }`.
- `dryRun: true` computes all of the above without writing or deleting any file (including `resources.json`).