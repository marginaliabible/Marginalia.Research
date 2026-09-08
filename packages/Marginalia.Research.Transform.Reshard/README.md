# @marginalia/research-transform-reshard

Reshard an existing Marginalia research export when its shards exceed configured size thresholds.

## Usage

```ts
import { Reshard } from "@marginalia/research-transform-reshard";

await Reshard("/path/to/resources.json", {
  bookThresholdBytes: 500_000,
  chapterThresholdBytes: 100_000,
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
  chapterThresholdBytes: 100_000,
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

`documentIds` is optional. When supplied, only matching manifest documents are processed; unknown IDs fail before `Patch` changes any files. Discovered occurrences outside the selected documents are ignored.

Node 22 or newer is required.
