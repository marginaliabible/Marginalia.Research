# Marginalia.Research

Marginalia.Research is a TypeScript monorepo for building Bible-reference research pipelines.

The workspace is organized as independently publishable npm packages plus a CLI entry point:

## Core Packages

1. `@marginalia/research-load`
Load contracts and orchestration primitives.

2. `@marginalia/research-load-paperless`
Paperless-specific document loading and link generation.

3. `@marginalia/research-extract`
Extraction contracts and collection primitives.

4. `@marginalia/research-extract-pdf`
PDF-backed extraction support built on top of the extract package.

5. `@marginalia/research-extract-paperless`
Paperless extraction orchestration.

6. `@marginalia/research-transform`
Reference parsing, dedupe, SQLite-backed storage, and shard export helpers.

7. `@marginalia/research-transform-paperless`
Paperless-focused transform and export orchestration.

8. `@marginalia/research-transform-reshard`
Rebuild shard files from an existing `resources.json` export when configured size thresholds are exceeded.

## CLI

1. `@marginalia/paperless-exporter-cli`
Command-line entry point for running the Paperless research pipeline end to end.

## Development

Install dependencies:

```bash
npm install
```

Build all workspaces:

```bash
npm run build
```

Type-check all workspaces:

```bash
npm run typecheck
```

## Publish Readiness

Each public workspace package is intended to be publishable independently to npm.

Before the first publish, fill in the GitHub repository metadata in each package manifest:

1. `repository`
2. `homepage`
3. `bugs`

Those fields are intentionally not guessed here because the final GitHub owner/repository URL is not yet known.

## License

MIT