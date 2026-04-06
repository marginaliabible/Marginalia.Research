import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { StoredDocument, StoredVerseHit } from "../storage/sqlite/repository.js";

export interface Occurrence {
  documentId: string;
  page: number;
}

export interface VerseEntry {
  ref: string;
  raw: string;
  occurrences: Occurrence[];
}

export interface ShardExporterOptions {
  outputDir: string;
  sourceMetadata: ExportSourceMetadata;
  bookThresholdBytes: number;
  chapterThresholdBytes: number;
}

export interface ExportSourceMetadata {
  sourceType: string;
  baseUrl: string;
  documentUrlTemplate: string;
}

export interface ExportManifest {
  generatedAt: string;
  shards: Array<{
    file: string;
    scope: "book" | "chapter" | "verse";
    refPrefix: string;
  }>;
}

export async function exportAdaptiveShards(
  hits: StoredVerseHit[],
  documents: StoredDocument[],
  options: ShardExporterOptions,
): Promise<ExportManifest> {
  await mkdir(options.outputDir, { recursive: true });
  const shardsDir = join(options.outputDir, "references");
  await mkdir(shardsDir, { recursive: true });

  const entries = foldHits(hits);
  const groupedByBook = groupBy(entries, (entry) => entry.ref.split(".")[0] ?? "UNK");

  const manifest: ExportManifest = {
    generatedAt: new Date().toISOString(),
    shards: [],
  };

  for (const [book, bookEntries] of groupedByBook.entries()) {
    const bookFile = `${book}.json`;
    const bookPayload = JSON.stringify(bookEntries, null, 2);

    if (Buffer.byteLength(bookPayload, "utf8") <= options.bookThresholdBytes) {
      await writeFile(join(shardsDir, bookFile), bookPayload, "utf8");
      manifest.shards.push({ file: bookFile, scope: "book", refPrefix: book });
      continue;
    }

    const chapters = groupBy(bookEntries, (entry) => entry.ref.split(".")[1] ?? "0");
    for (const [chapter, chapterEntries] of chapters.entries()) {
      const chapterFile = `${book}.${chapter}.json`;
      const chapterPayload = JSON.stringify(chapterEntries, null, 2);
      if (Buffer.byteLength(chapterPayload, "utf8") <= options.chapterThresholdBytes) {
        await writeFile(join(shardsDir, chapterFile), chapterPayload, "utf8");
        manifest.shards.push({ file: chapterFile, scope: "chapter", refPrefix: `${book}.${chapter}` });
        continue;
      }

      for (const verseEntry of chapterEntries) {
        const verseFile = `${verseEntry.ref}.json`;
        await writeFile(join(shardsDir, verseFile), JSON.stringify([verseEntry], null, 2), "utf8");
        manifest.shards.push({ file: verseFile, scope: "verse", refPrefix: verseEntry.ref });
      }
    }
  }

  await writeFile(
    join(options.outputDir, "config.json"),
    JSON.stringify(
      {
        generatedAt: manifest.generatedAt,
        source: options.sourceMetadata,
      },
      null,
      2,
    ),
    "utf8",
  );

  await writeFile(join(options.outputDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(join(options.outputDir, "documents.json"), JSON.stringify(documents, null, 2), "utf8");
  return manifest;
}

function foldHits(hits: StoredVerseHit[]): VerseEntry[] {
  const index = new Map<string, VerseEntry>();

  for (const hit of hits) {
    const ref = `${hit.book}.${hit.chapter}.${hit.verse}`;
    const key = `${ref}|${hit.rawRef}`;

    if (!index.has(key)) {
      index.set(key, {
        ref,
        raw: hit.rawRef,
        occurrences: [],
      });
    }

    const current = index.get(key);
    if (!current) {
      continue;
    }

    current.occurrences.push({
      documentId: hit.documentId,
      page: hit.pageNumber,
    });
  }

  return [...index.values()].sort((a, b) => a.ref.localeCompare(b.ref));
}

function groupBy<T>(list: T[], keySelector: (item: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();

  for (const item of list) {
    const key = keySelector(item);
    const bucket = grouped.get(key) ?? [];
    bucket.push(item);
    grouped.set(key, bucket);
  }

  return grouped;
}
