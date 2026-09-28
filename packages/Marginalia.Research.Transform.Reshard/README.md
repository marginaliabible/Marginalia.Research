# @marginalia/research-transform-reshard

Reshard an existing Marginalia research export when its shards exceed configured size thresholds.

## Usage

```ts
import { Reshard } from "@marginalia/research-transform-reshard";

await Reshard("/path/to/resources.json", {
  bookThresholdBytes: 500_000,
  chapterThresholdBytes: 500_000,
});
```

`Reshard` reads the document manifest and every shard listed by `resources.json`, reconstructs the verse hits in a temporary SQLite database, and regenerates the shard topology using the core adaptive exporter. The regenerated shard set is staged before it replaces the existing files. `resources.json.modifiedOn` is updated; `library.json` and the document manifest are not changed.

Local filesystem paths are supported. Remote `documentManifestAddress` and `referencesAddress` values are rejected until a storage adapter is available.

## Page-reference templates

Use `ReshardFromTemplate` when the source is a selected set of shard-format JSON files, such as MarkupServer `page*.verses.json` files:

```ts
import { ReshardFromTemplate } from "@marginalia/research-transform-reshard";

await ReshardFromTemplate({
  resourcesPath: "/path/to/resources.json",
  verseEntryPathTemplate: "documents/{documentId[0..2]}/{hash[0..2]}/pages/page{page}.verses.json",
  bookThresholdBytes: 500_000,
  chapterThresholdBytes: 500_000,
});
```

The template supports `{documentId}`, `{hash}`, `{documentId[start..end]}`, `{hash[start..end]}`, and `{page}`. Ranges are start-inclusive and end-exclusive. When `{page}` is present, each affiliated document is read from page 1 until its first missing file. When `{page}` is absent, exactly one file is read for each document. Only `resources.shards` and `modifiedOn` are changed; other resource properties remain caller-owned.

Use `PatchFromTemplate` when the template files contain updates for existing documents:

```ts
import { PatchFromTemplate } from "@marginalia/research-transform-reshard";

await PatchFromTemplate({
  resourcesPath: "/path/to/resources.json",
  verseEntryPathTemplate: "documents/{documentId}/page{page}.verses.json",
  documentIds: ["document-123"],
});
```

`documentIds` is optional and matches against either a manifest document's `documentId` or its `hash` (whichever matches, so a manifest document's `documentId` can be any caller-chosen identifier). When supplied, only matching manifest documents are processed; unknown IDs fail before `Patch` changes any files. Discovered occurrences outside the selected documents are ignored.

`PatchFromTemplate` also accepts `bookThresholdBytes` / `chapterThresholdBytes` (and `ensureShardLocal`), passed through to `Patch`: a patched shard that grows past its scope's threshold is split in place (book to chapters/verses, chapter to verses) instead of written, without reading any other shard or building a SQLite database. `PatchFromTemplateWithResult` returns `{ resources, writtenFiles, removedFiles }` for callers that mirror changes to remote storage. See the `Patch` size-threshold notes in `@marginalia/research-transform`.

`PatchFromTemplate` is a thin wrapper over two steps you can call separately when you don't have local access to the full shard set: `buildNewShardsFromTemplate(options)` reads the template files and returns the raw shard JSON strings (`newShards`), and `resolvePatchShardFiles(resourcesPath, newShards)` (from `@marginalia/research-transform`) tells you exactly which shard files those imply — fetch only those from remote storage before running `Patch(resourcesPath, newShards)` yourself.

Because patches keep shards within their thresholds, a full `Reshard` (which rebuilds every shard of a provider folder through a temporary SQLite database) is an administrative tool: use it after changing thresholds, migrating the shard format, or repairing a folder whose shards have drifted, not as routine maintenance.

Node 22 or newer is required.
