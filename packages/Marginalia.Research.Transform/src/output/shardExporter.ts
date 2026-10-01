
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
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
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

export interface ShardThresholds {
  bookThresholdBytes: number;
  chapterThresholdBytes: number;
}

export interface ShardExporterOptions extends ShardThresholds {
  outputDir: string;
  sourceMetadata: ExportSourceMetadata;
  prettyPrint?: boolean;
}

export type ShardScope = "book" | "chapter" | "verse";

export interface PlannedShard {
  file: string;
  scope: ShardScope;
  refPrefix: string;
  entries: VerseEntry[];
  payload: string;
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

export interface PatchOptions extends Partial<ShardThresholds> {
  /**
   * Called before a split merges into a shard that resources.json lists but that may be absent locally
   * (e.g. a remote-storage caller that only staged the files `resolvePatchShardFiles` named).
   */
  ensureShardLocal?: (file: string) => Promise<void>;
}

export interface PatchResult {
  resources: ExportResources;
  /** Shard files written by this patch that remain listed in resources.shards. */
  writtenFiles: string[];
  /** Shard files resources.shards listed before this patch that it no longer lists. */
  removedFiles: string[];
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
    for (const shard of planShards(bookEntries, { scope: "book", refPrefix: book }, options, options.prettyPrint)) {
      await writeFile(join(shardsDir, shard.file), shard.payload, "utf8");
      resources.shards.push({ file: shard.file, scope: shard.scope, refPrefix: shard.refPrefix });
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
 * Decides the shard files for one book's or one chapter's entries: kept whole while under its scope's
 * threshold, otherwise split one level down (book to chapters, chapter to verses), cascading as needed.
 * Verse shards are never split further.
 */
export function planShards(
  entries: VerseEntry[],
  start: { scope: "book" | "chapter"; refPrefix: string },
  thresholds: ShardThresholds,
  prettyPrint = false,
): PlannedShard[] {
  if (start.scope === "chapter") {
    return planChapterShards(entries, start.refPrefix, thresholds, prettyPrint);
  }

  const payload = serializeJson(entries, prettyPrint);
  if (Buffer.byteLength(payload, "utf8") <= thresholds.bookThresholdBytes) {
    return [{ file: `${start.refPrefix}.json`, scope: "book", refPrefix: start.refPrefix, entries, payload }];
  }

  const planned: PlannedShard[] = [];
  for (const [chapter, chapterEntries] of groupBy(entries, (entry) => entry.ref.split(".")[1] ?? "0")) {
    planned.push(...planChapterShards(chapterEntries, `${start.refPrefix}.${chapter}`, thresholds, prettyPrint));
  }
  return planned;
}

function planChapterShards(
  entries: VerseEntry[],
  refPrefix: string,
  thresholds: ShardThresholds,
  prettyPrint: boolean,
): PlannedShard[] {
  const payload = serializeJson(entries, prettyPrint);
  if (Buffer.byteLength(payload, "utf8") <= thresholds.chapterThresholdBytes) {
    return [{ file: `${refPrefix}.json`, scope: "chapter", refPrefix, entries, payload }];
  }

  // Entries sharing a ref (different raw spellings of the same verse) belong in the same verse file.
  return [...groupBy(entries, (entry) => entry.ref)].map(([ref, verseEntries]) => ({
    file: `${ref}.json`,
    scope: "verse" as const,
    refPrefix: ref,
    entries: verseEntries,
    payload: serializeJson(verseEntries, prettyPrint),
  }));
}

/**
 * Replace occurrences for the documents represented by newShards without loading every shard at once.
 * Each manifest document is matched against verse-entry occurrences by either its `documentId` or its
 * `hash` (when present) — so the manifest's `documentId` is free to be any caller-chosen identifier
 * (e.g. a cloud file id) even when occurrences are tagged with the document's content hash instead.
 */
export async function Patch(resourcesPath: string, newShards: string[], options?: PatchOptions): Promise<ExportResources> {
  return (await PatchWithResult(resourcesPath, newShards, options)).resources;
}

/**
 * `Patch`, additionally reporting which shard files were written and which were removed so callers
 * backed by remote storage can mirror exactly those changes.
 *
 * When thresholds are supplied, each patched or new shard is size-checked before it is written; one
 * that exceeds its scope's threshold is never written and is split instead (book to chapters/verses,
 * chapter to verses). Verse shards are never split.
 */
export async function PatchWithResult(resourcesPath: string, newShards: string[], options: PatchOptions = {}): Promise<PatchResult> {
  const resourcesText = await readFile(resourcesPath, "utf8");
  const resources = parseResources(resourcesText);
  const originalFiles = resources.shards.map(shard => shard.file);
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

  const thresholds: ShardThresholds = {
    bookThresholdBytes: options.bookThresholdBytes ?? Number.POSITIVE_INFINITY,
    chapterThresholdBytes: options.chapterThresholdBytes ?? Number.POSITIVE_INFINITY,
  };
  const writtenFiles = new Set<string>();
  const isListed = (file: string) => resources.shards.some(shard => shard.file === file);

  // Writes a shard when it fits its scope's threshold; otherwise splits it and settles each piece,
  // merging a piece into any same-named shard that is already listed.
  const settle = async (
    shard: ExportResources["shards"][number],
    entries: VerseEntry[],
    changed: boolean,
  ): Promise<void> => {
    const shardPath = join(referencesDir, shard.file);
    const payload = serializeJson(entries);
    const limit = shard.scope === "book"
      ? thresholds.bookThresholdBytes
      : shard.scope === "chapter" ? thresholds.chapterThresholdBytes : Number.POSITIVE_INFINITY;

    if (shard.scope === "verse" || Buffer.byteLength(payload, "utf8") <= limit) {
      if (changed) {
        await writeFile(shardPath, payload, "utf8");
        writtenFiles.add(shard.file);
        if (!isListed(shard.file)) {
          resources.shards.push({ file: shard.file, scope: shard.scope, refPrefix: shard.refPrefix });
        }
      }
      return;
    }

    resources.shards = resources.shards.filter(listed => listed.file !== shard.file);
    writtenFiles.delete(shard.file);
    await rm(shardPath, { force: true });

    for (const piece of planShards(entries, { scope: shard.scope, refPrefix: shard.refPrefix }, thresholds)) {
      let pieceEntries = piece.entries;
      if (isListed(piece.file)) {
        await options.ensureShardLocal?.(piece.file);
        pieceEntries = mergeEntries(await readShard(join(referencesDir, piece.file)), piece.entries);
      }
      await settle(piece, pieceEntries, true);
    }
  };

  const applyTarget = async (target: PatchTarget, rerouted = false): Promise<void> => {
    const shard = { file: target.file, scope: target.scope, refPrefix: target.refPrefix };
    if (isListed(target.file)) {
      const entries = await readShard(join(referencesDir, target.file));
      const patchedEntries = replaceDocumentOccurrences(entries, target.entries, documentIds);
      await settle(shard, patchedEntries, JSON.stringify(patchedEntries) !== JSON.stringify(entries));
    } else if (!rerouted && originalFiles.includes(target.file)) {
      // An earlier split in this run replaced this shard, so route its entries against the current topology.
      for (const reroutedTarget of buildPatchTargets([JSON.stringify([...target.entries.values()])], resources.shards).values()) {
        await applyTarget(reroutedTarget, true);
      }
    } else {
      await settle(shard, [...target.entries.values()], true);
    }
  };

  // Existing shards first, so a new shard that a split has since created is patched rather than replaced.
  const orderedTargets = [...incoming.values()].sort((left, right) =>
    Number(!originalFiles.includes(left.file)) - Number(!originalFiles.includes(right.file)),
  );
  for (const target of orderedTargets) {
    await applyTarget(target);
  }

  resources.modifiedOn = new Date().toISOString();
  // Properties Patch doesn't model (e.g. the provider display `name`) are caller-owned and kept as-is.
  const updatedResources: ExportResources = { ...(JSON.parse(resourcesText) as Record<string, unknown>), ...resources };
  await writeFile(resourcesPath, serializeJson(updatedResources), "utf8");

  const finalFiles = new Set(resources.shards.map(shard => shard.file));
  return {
    resources: updatedResources,
    writtenFiles: [...writtenFiles].filter(file => finalFiles.has(file)),
    removedFiles: [...new Set(originalFiles)].filter(file => !finalFiles.has(file)),
  };
}

function mergeEntries(existing: VerseEntry[], incoming: VerseEntry[]): VerseEntry[] {
  const merged = new Map<string, VerseEntry>();
  for (const entry of [...existing, ...incoming]) {
    const key = `${entry.ref}|${entry.raw}`;
    const current = merged.get(key);
    merged.set(key, {
      ref: entry.ref,
      raw: entry.raw,
      occurrences: deduplicateOccurrences([...(current?.occurrences ?? []), ...entry.occurrences]),
    });
  }
  return [...merged.values()];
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
    const destination = matchingShard ?? newShardDestination(entry.ref, resources);
    const target = targets.get(destination.file) ?? {
      file: destination.file,
      scope: destination.scope,
      refPrefix: destination.refPrefix,
      entries: new Map<string, VerseEntry>(),
    };
    target.entries.set(`${entry.ref}|${entry.raw}`, entry);
    targets.set(destination.file, target);
  }

  return targets;
}

// A ref with no matching shard gets a new shard at the deepest level its book (or chapter) is already
// split into, so a split book never grows a book-level shard alongside its chapter or verse shards.
function newShardDestination(ref: string, resources: ExportResources["shards"]): ExportResources["shards"][number] {
  const [book = "UNK", chapter = "0"] = ref.split(".");
  const chapterPrefix = `${book}.${chapter}`;
  if (resources.some(shard => shard.scope === "verse" && shard.refPrefix.startsWith(`${chapterPrefix}.`))) {
    return { file: `${ref}.json`, scope: "verse", refPrefix: ref };
  }
  if (resources.some(shard => shard.scope !== "book" && shard.refPrefix.startsWith(`${book}.`))) {
    return { file: `${chapterPrefix}.json`, scope: "chapter", refPrefix: chapterPrefix };
  }
  return { file: `${book}.json`, scope: "book", refPrefix: book };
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
    if (occurrences.length > 0) {
      result.set(key, { ref: entry.ref, raw: entry.raw, occurrences: deduplicateOccurrences(occurrences) });
    }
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
