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

Node 22 or newer is required.
