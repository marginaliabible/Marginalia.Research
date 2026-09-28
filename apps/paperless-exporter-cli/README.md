# Paperless Exporter CLI

## Purpose
This CLI runs a Paperless research pipeline with staged execution:
1. Extract pages from Paperless PDFs into SQLite
2. Parse Scripture references into normalized verse hits
3. Export adaptive JSON shards

## Prerequisites
1. Node 22 or newer
2. npm install completed in the workspace
3. A Paperless API token (From paperless web UI: User Profile > My Profile > API Auth Token)

## Build
From the repository root:

```bash
npm run build
```

## Run
From the repository root:

```bash
npx paperless-exporter --api-token YOUR_TOKEN
```

## Environment Variables
1. PAPERLESS_URL
2. PAPERLESS_TOKEN
3. PRETTY_PRINT_JSON

Defaults:
1. PAPERLESS_URL defaults to http://127.0.0.1:8000/
2. PAPERLESS_TOKEN has no default and is required unless --api-token is provided
3. PRETTY_PRINT_JSON defaults to false. Set it to true for readable local export files.

## Main Flags
1. --paperless-url
Paperless base URL (default http://127.0.0.1:8000/)

2. --paperless-public-url
Base URL used in emitted document links (defaults to --paperless-url)

3. --api-token
Paperless API token (or use PAPERLESS_TOKEN)

4. --db-path
SQLite file path.
Default: [apps/paperless-exporter-cli/research.db](apps/paperless-exporter-cli/research.db), regardless of current working directory.

5. --output-dir
Export output folder.
Default: [apps/paperless-exporter-cli/output](apps/paperless-exporter-cli/output), regardless of current working directory.

6. --stage
One of: load, extract, transform, export, all
Default: all

Note:
In current implementation, stage load behaves like extract for pipeline startup.

7. --book-threshold
Book shard split threshold in bytes (default 500000)

8. --chapter-threshold
Chapter shard split threshold in bytes (default 500000)

9. --search-query
Optional full-text search query forwarded to Paperless when fetching documents.
Limits extraction to matching documents only.
Supports free-text (e.g. "Hello World").

10. --search-tags
Include only documents that have all of the specified tags.
May be repeated for multiple tags (e.g. --search-tags series1 --search-tags series2).
Tag names are resolved to IDs via the Paperless API; an unrecognized name is a fatal error.

11. --search-exclude-tags
Exclude documents that have any of the specified tags.
May be repeated for multiple tags (e.g. --search-exclude-tags skip_index --search-exclude-tags draft).
Tag names are resolved to IDs via the Paperless API; an unrecognized name is a fatal error.

12. --extract-tags
Extract document tags into documents.json only when they match one of the specified tag names.
Matching is case-insensitive.
May be repeated and can also accept comma-separated values (e.g. --extract-tags topic,series --extract-tags Highlight).
If omitted, documents are still exported with a tags field, but as an empty array.

13. --restart
Clears checkpoint state before run

14. --no-chapters
Disable TOC chapter extraction during transform and omit chapters from documents.json during export.

## Common Examples
Run full pipeline with local Paperless:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --stage all
```

Run transform and export from existing SQLite data:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --stage transform
npx paperless-exporter --api-token YOUR_TOKEN --stage export
```

Force checkpoint reset:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --restart --stage all
```

Limit extraction to documents matching a free-text query:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --search-query "Hello World"
```

Limit extraction to documents with a specific tag:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --search-tags HelloWorld
```

Include multiple tags and exclude others:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --search-tags series1 --search-tags series2 --search-exclude-tags skip_index
```

Extract only selected tags into documents.json:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --extract-tags topic,series --extract-tags Highlights
```

Use different public URL for emitted links:

```bash
npx paperless-exporter --api-token YOUR_TOKEN --paperless-url http://127.0.0.1:8000/ --paperless-public-url https://paperless.example.com --stage export
```

## Outputs
1. library.json in --output-dir with source metadata
2. resources.json in --output-dir listing generated shard files
3. documents.json in --output-dir with a documents array for all processed documents
4. JSON shards in --output-dir/references/

## Resume Behavior
1. Default behavior resumes using checkpoint records
2. Use --restart to clear checkpoints and reprocess from scratch
