
/**
 * Prepare documents for export, enriching with chapter data from the repository if available.
 * Chapters are only included if they were successfully extracted and stored.
 * If no chapters exist for a document, the chapters field is omitted entirely (not an empty array).
 */
function prepareExportDocuments(
  documents: StoredDocument[],
  repository: SqliteResearchRepository | undefined,
  sourceType: string | undefined,
): ExportDocument[] {
  const result: ExportDocument[] = [];

  for (const doc of documents) {
    const exportDoc: ExportDocument = {
      documentId: doc.documentId,
      title: doc.title,
      tags: doc.tags ?? [],
      ...(doc.hash ? { hash: doc.hash } : {}),
    };

    // Attempt to fetch chapters if repository and sourceType are available
    if (repository && sourceType) {
      const chapters = repository.getChapters(sourceType, doc.documentId);

      if (chapters.length > 0) {
        // Transform stored chapters to export format (title + page)
        // Use resolvedPdfPage (actual PDF page number) so consumers can link directly to the PDF page.
        // Fall back to printedPage if resolution wasn't available.
        exportDoc.chapters = chapters.map(ch => ({
          title: ch.title,
          page: ch.resolvedPdfPage ?? ch.printedPage,
        }));
      }
      // If no chapters or retrieval failed, chapters field is omitted
    }

    result.push(exportDoc);
  }

  return result;
}
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { StoredDocument, StoredVerseHit } from "../storage/sqlite/repository.js";
import type { SqliteResearchRepository } from "../storage/sqlite/repository.js";

export interface ShardVerseHit {
  book: string;
  chapter: number;
  verse: number;
  rawRef: string;
  documentId: string;
  pageNumber: number;
}

export interface Occurrence {
  documentId: string;
  page: number;
}

export interface VerseEntry {
  ref: string;
  raw: string;
  occurrences: Occurrence[];
}

export interface PageReferenceExport {
  entries: VerseEntry[];
  referenceCount: number;
}

/**
 * Chapter entry for document export.
 * Only included in documents.json if chapters were successfully extracted and exceeded confidence threshold.
 */
export interface ExportChapter {
  title: string;
  page: number; // printed page number from TOC
}

/**
 * Document for export to documents.json.
 * Includes optional chapters array if TOC extraction was successful.
 */
export interface ExportDocument {
  documentId: string;
  title: string;
  tags: string[];
  hash?: string; // SHA-256 hash of the originating file, when known
  chapters?: ExportChapter[]; // Omitted entirely if no chapters were extracted
}

export interface ShardExporterOptions {
  outputDir: string;
  sourceMetadata: ExportSourceMetadata;
  bookThresholdBytes: number;
  chapterThresholdBytes: number;
  prettyPrint?: boolean;
}

export interface ExportSourceMetadata {
  name: string;
  documentStoreAddress?: string;
}

export interface ExportResources {
  modifiedOn: string;
  shards: Array<{
    file: string;
    scope: "book" | "chapter" | "verse";
    refPrefix: string;
  }>;
  documentManifestAddress?: string;
  referencesAddress?: string;
}

interface ExportDocumentsFile {
  documents: Array<Pick<ExportDocument, "documentId"> & { hash?: string }>;
}

interface PatchTarget {
  file: string;
  scope: "book" | "chapter" | "verse";
  refPrefix: string;
  entries: Map<string, VerseEntry>;
}

export async function exportAdaptiveShards(
  hits: StoredVerseHit[],
  documents: StoredDocument[],
  options: ShardExporterOptions,
  repository?: SqliteResearchRepository,
  sourceType?: string,
): Promise<ExportResources> {
  await mkdir(options.outputDir, { recursive: true });
  const shardsDir = join(options.outputDir, "references");
  await mkdir(shardsDir, { recursive: true });

  const entries = foldHits(hits);
  const groupedByBook = groupBy(entries, (entry) => entry.ref.split(".")[0] ?? "UNK");

  const resources: ExportResources = {
    modifiedOn: new Date().toISOString(),
    shards: [],
  };

  for (const [book, bookEntries] of groupedByBook.entries()) {
    const bookFile = `${book}.json`;
    const bookPayload = serializeJson(bookEntries, options.prettyPrint);

    // If the entire book fits under the threshold, write it out as a single shard
    if (Buffer.byteLength(bookPayload, "utf8") <= options.bookThresholdBytes) {
      await writeFile(join(shardsDir, bookFile), bookPayload, "utf8");
      resources.shards.push({ file: bookFile, scope: "book", refPrefix: book });
      continue;
    }

    const chapters = groupBy(bookEntries, (entry) => entry.ref.split(".")[1] ?? "0");
    for (const [chapter, chapterEntries] of chapters.entries()) {
      const chapterFile = `${book}.${chapter}.json`;
      const chapterPayload = serializeJson(chapterEntries, options.prettyPrint);

      // If the chapter fits under the chapter threshold, write it out as a chapter-level shard
      if (Buffer.byteLength(chapterPayload, "utf8") <= options.chapterThresholdBytes) {
        await writeFile(join(shardsDir, chapterFile), chapterPayload, "utf8");
        resources.shards.push({ file: chapterFile, scope: "chapter", refPrefix: `${book}.${chapter}` });
        continue;
      }
      // If the chapter  is too big, break it down to verse-level shards
      for (const verseEntry of chapterEntries) {
        const verseFile = `${verseEntry.ref}.json`;
        await writeFile(join(shardsDir, verseFile), serializeJson([verseEntry], options.prettyPrint), "utf8");
        resources.shards.push({ file: verseFile, scope: "verse", refPrefix: verseEntry.ref });
      }
    }
  }

  await writeFile(
    join(options.outputDir, "library.json"),
    serializeJson(
      {
        name: options.sourceMetadata.name,
        modifiedOn: resources.modifiedOn,
        ...(options.sourceMetadata.documentStoreAddress
          ? { documentStoreAddress: options.sourceMetadata.documentStoreAddress }
          : {}),
        source: "resources.json",
      },
      options.prettyPrint,
    ),
    "utf8",
  );

  await writeFile(join(options.outputDir, "resources.json"), serializeJson(resources, options.prettyPrint), "utf8");
  // Prepare documents for export, enriching with chapters if available
  const exportDocs = prepareExportDocuments(documents, repository, sourceType);

  await writeFile(
    join(options.outputDir, "documents.json"),
    serializeJson({ documents: exportDocs }, options.prettyPrint),
    "utf8",
  );
  return resources;
}

/**
 * Replace occurrences for the documents represented by newShards without loading every shard at once.
 * Each manifest document is matched against verse-entry occurrences by either its `documentId` or its
 * `hash` (when present) — so the manifest's `documentId` is free to be any caller-chosen identifier
 * (e.g. a cloud file id) even when occurrences are tagged with the document's content hash instead.
 */
export async function Patch(resourcesPath: string, newShards: string[]): Promise<ExportResources> {
  const resources = parseResources(await readFile(resourcesPath, "utf8"));
  const documentsManifestPath = resolveResourceFile(resourcesPath, resources.documentManifestAddress ?? "documents.json");
  const referencesDir = resolveResourceDirectory(resourcesPath, resources.referencesAddress ?? "references/");
  const incoming = buildPatchTargets(newShards, resources.shards);
  const documentIds = new Set<string>();

  for (const target of incoming.values()) {
    for (const entry of target.entries.values()) {
      for (const occurrence of entry.occurrences) {
        documentIds.add(occurrence.documentId);
      }
    }
  }

  const documents = parseDocuments(await readFile(documentsManifestPath, "utf8"));
  // Register each document under both its documentId and hash (when known) so an occurrence can be
  // tagged with either — MarkupServer tags occurrences by hash; other callers may tag by documentId.
  const knownDocumentIds = new Set<string>();
  for (const document of documents.documents) {
    knownDocumentIds.add(document.documentId);
    if (document.hash) {
      knownDocumentIds.add(document.hash);
    }
  }
  const unknownDocumentIds = [...documentIds].filter(documentId => !knownDocumentIds.has(documentId));
  if (unknownDocumentIds.length > 0) {
    throw new Error(`Patch contains document IDs not contained in the affiliated documents.json: ${unknownDocumentIds.join(", ")}`);
  }

  for (const [file, target] of incoming) {
    if (!resources.shards.some(shard => shard.file === file)) {
      continue;
    }
    const shardPath = join(referencesDir, file);
    const entries = await readShard(shardPath);
    const patchedEntries = replaceDocumentOccurrences(entries, target.entries, documentIds);

    if (JSON.stringify(patchedEntries) !== JSON.stringify(entries)) {
      await writeFile(shardPath, serializeJson(patchedEntries), "utf8");
    }
  }

  for (const [file, target] of incoming) {
    if (resources.shards.some(shard => shard.file === file)) {
      continue;
    }

    await writeFile(join(referencesDir, file), serializeJson([...target.entries.values()]), "utf8");
    resources.shards.push({ file, scope: target.scope, refPrefix: target.refPrefix });
  }

  resources.modifiedOn = new Date().toISOString();
  await writeFile(resourcesPath, serializeJson(resources), "utf8");
  return resources;
}

/**
 * Determines exactly which shard files a `Patch(resourcesPath, newShards)` call will read/write,
 * without reading any shard content. Lets callers backed by remote storage fetch only those specific
 * files (new or existing) instead of every shard resources.json currently lists.
 */
export async function resolvePatchShardFiles(resourcesPath: string, newShards: string[]): Promise<string[]> {
  const resources = parseResources(await readFile(resourcesPath, "utf8"));
  const incoming = buildPatchTargets(newShards, resources.shards);
  return [...incoming.keys()];
}

export function formatVerseHitsAsShardEntries(hits: ShardVerseHit[]): VerseEntry[] {
  return foldHits(hits);
}

export function countRawVerseReferences(hits: ShardVerseHit[]): number {
  const rawReferences = new Set<string>();

  for (const hit of hits) {
    rawReferences.add(`${hit.documentId}|${hit.pageNumber}|${hit.rawRef}`);
  }

  return rawReferences.size;
}

function serializeJson(value: unknown, prettyPrint = false): string {
  return JSON.stringify(value, null, prettyPrint ? 2 : undefined);
}

function parseResources(content: string): ExportResources {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed) || typeof parsed.modifiedOn !== "string" || !Array.isArray(parsed.shards)) {
    throw new Error("resources.json must contain modifiedOn and shards");
  }

  const shards = parsed.shards.map(shard => {
    if (!isRecord(shard) || typeof shard.file !== "string" || typeof shard.scope !== "string" || typeof shard.refPrefix !== "string") {
      throw new Error("resources.json contains an invalid shard entry");
    }
    if (shard.scope !== "book" && shard.scope !== "chapter" && shard.scope !== "verse") {
      throw new Error(`resources.json contains an invalid shard scope: ${shard.scope}`);
    }
    return {
      file: shard.file,
      scope: shard.scope as "book" | "chapter" | "verse",
      refPrefix: shard.refPrefix,
    };
  });

  return {
    modifiedOn: parsed.modifiedOn,
    shards,
    ...(typeof parsed.documentManifestAddress === "string"
      ? { documentManifestAddress: parsed.documentManifestAddress }
      : {}),
    ...(typeof parsed.referencesAddress === "string" ? { referencesAddress: parsed.referencesAddress } : {}),
  };
}

function resolveResourceFile(resourcesPath: string, address: string): string {
  if (isRemoteAddress(address)) {
    throw new Error(`Patch cannot read remote document manifest address: ${address}`);
  }
  return isAbsolute(address) ? address : resolve(dirname(resourcesPath), address);
}

function resolveResourceDirectory(resourcesPath: string, address: string): string {
  if (isRemoteAddress(address)) {
    throw new Error(`Patch cannot read remote references address: ${address}`);
  }
  return isAbsolute(address) ? address : resolve(dirname(resourcesPath), address);
}

function isRemoteAddress(address: string): boolean {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(address);
}

function parseDocuments(content: string): ExportDocumentsFile {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed) || !Array.isArray(parsed.documents)) {
    throw new Error("documents.json must contain a documents array");
  }

  const documents = parsed.documents.map(document => {
    if (!isRecord(document) || typeof document.documentId !== "string") {
      throw new Error("documents.json contains an invalid document entry");
    }
    return {
      documentId: document.documentId,
      ...(typeof document.hash === "string" ? { hash: document.hash } : {}),
    };
  });

  return { documents };
}

async function readShard(path: string): Promise<VerseEntry[]> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isVerseEntry)) {
    throw new Error(`Shard ${path} must contain an array of verse entries`);
  }
  return parsed;
}

function buildPatchTargets(newShards: string[], resources: ExportResources["shards"]): Map<string, PatchTarget> {
  const incomingByReference = new Map<string, VerseEntry>();

  for (const shardJson of newShards) {
    const parsed: unknown = JSON.parse(shardJson);
    if (!Array.isArray(parsed) || !parsed.every(isVerseEntry)) {
      throw new Error("newShards must contain JSON arrays of verse entries");
    }

    for (const entry of parsed) {
      const key = `${entry.ref}|${entry.raw}`;
      const current = incomingByReference.get(key);
      if (current) {
        current.occurrences.push(...entry.occurrences);
      } else {
        incomingByReference.set(key, {
          ref: entry.ref,
          raw: entry.raw,
          occurrences: [...entry.occurrences],
        });
      }
    }
  }

  const targets = new Map<string, PatchTarget>();
  for (const entry of incomingByReference.values()) {
    const matchingShard = resources
      .filter(shard => entry.ref === shard.refPrefix || entry.ref.startsWith(`${shard.refPrefix}.`))
      .sort((left, right) => right.refPrefix.length - left.refPrefix.length)[0];
    const book = entry.ref.split(".")[0] ?? "UNK";
    const file = matchingShard?.file ?? `${book}.json`;
    const target = targets.get(file) ?? {
      file,
      scope: matchingShard?.scope ?? "book",
      refPrefix: matchingShard?.refPrefix ?? book,
      entries: new Map<string, VerseEntry>(),
    };
    target.entries.set(`${entry.ref}|${entry.raw}`, entry);
    targets.set(file, target);
  }

  return targets;
}

function replaceDocumentOccurrences(
  existingEntries: VerseEntry[],
  incomingEntries: Map<string, VerseEntry> | undefined,
  documentIds: Set<string>,
): VerseEntry[] {
  const result = new Map<string, VerseEntry>();

  for (const entry of existingEntries) {
    const key = `${entry.ref}|${entry.raw}`;
    const occurrences = entry.occurrences.filter(occurrence => !documentIds.has(occurrence.documentId));
    const incoming = incomingEntries?.get(key);
    if (incoming) {
      occurrences.push(...incoming.occurrences);
    }
    result.set(key, { ref: entry.ref, raw: entry.raw, occurrences: deduplicateOccurrences(occurrences) });
  }

  for (const incoming of incomingEntries?.values() ?? []) {
    const key = `${incoming.ref}|${incoming.raw}`;
    if (!result.has(key)) {
      result.set(key, { ...incoming, occurrences: deduplicateOccurrences(incoming.occurrences) });
    }
  }

  return [...result.values()];
}

function deduplicateOccurrences(occurrences: Occurrence[]): Occurrence[] {
  const seen = new Set<string>();
  return occurrences.filter(occurrence => {
    const key = `${occurrence.documentId}|${occurrence.page}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isVerseEntry(value: unknown): value is VerseEntry {
  if (!isRecord(value) || typeof value.ref !== "string" || typeof value.raw !== "string" || !Array.isArray(value.occurrences)) {
    return false;
  }
  return value.occurrences.every(occurrence =>
    isRecord(occurrence) && typeof occurrence.documentId === "string" && typeof occurrence.page === "number",
  );
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null;
}

function foldHits(hits: ShardVerseHit[]): VerseEntry[] {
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
