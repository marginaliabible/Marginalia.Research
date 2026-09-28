import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  PatchWithResult,
  exportAdaptiveShards,
  openResearchDatabase,
  SqliteResearchRepository,
  type ExportDocument,
  type ExportResources,
  type PatchOptions,
  type PatchResult,
  type VerseEntry,
} from "@marginalia/research-transform";

export interface ReshardOptions {
  bookThresholdBytes: number;
  chapterThresholdBytes: number;
  prettyPrint?: boolean;
}

export interface ReshardFromTemplateOptions extends ReshardOptions {
  resourcesPath: string;
  verseEntryPathTemplate: string;
}

export interface PatchFromTemplateOptions extends PatchOptions {
  resourcesPath: string;
  verseEntryPathTemplate: string;
  documentIds?: string[];
}

export async function Reshard(resourcesPath: string, options: ReshardOptions): Promise<ExportResources> {
  const resourcesText = await readFile(resourcesPath, "utf8");
  const resources = parseResources(resourcesText);
  const outputDir = dirname(resourcesPath);
  const documentsPath = resolveAddress(resourcesPath, resources.documentManifestAddress ?? "documents.json", false);
  const referencesDir = resolveAddress(resourcesPath, resources.referencesAddress ?? "references/", true);
  const documentsText = await readFile(documentsPath, "utf8");
  const documentsFile = parseDocuments(documentsText);
  return runReshard(resourcesPath, resourcesText, resources, documentsFile, referencesDir, async function* () {
    for (const shard of resources.shards) {
      const entries = await readShard(resolveShardPath(referencesDir, shard.file));
      yield* entries;
    }
  }(), options);
}

export async function ReshardFromTemplate(options: ReshardFromTemplateOptions): Promise<ExportResources> {
  const resourcesText = await readFile(options.resourcesPath, "utf8");
  const resources = parseResources(resourcesText);
  const documentsPath = resolveAddress(
    options.resourcesPath,
    resources.documentManifestAddress ?? "documents.json",
    false,
  );
  const referencesDir = resolveAddress(
    options.resourcesPath,
    resources.referencesAddress ?? "references/",
    true,
  );
  const documentsFile = parseDocuments(await readFile(documentsPath, "utf8"));

  return runReshard(
    options.resourcesPath,
    resourcesText,
    resources,
    documentsFile,
    referencesDir,
    loadTemplateEntries(options.verseEntryPathTemplate, options.resourcesPath, documentsFile.documents),
    options,
  );
}

export async function buildNewShardsFromTemplate(options: PatchFromTemplateOptions): Promise<string[]> {
  const resourcesText = await readFile(options.resourcesPath, "utf8");
  const resources = parseResources(resourcesText);
  const documentsPath = resolveAddress(
    options.resourcesPath,
    resources.documentManifestAddress ?? "documents.json",
    false,
  );
  const documents = parseDocuments(await readFile(documentsPath, "utf8"));
  const requestedIds = options.documentIds === undefined ? undefined : new Set(options.documentIds);
  // A document matches a requested id via either its documentId or its hash (when known) — MarkupServer
  // requests by hash; other callers may request by documentId.
  const knownIds = new Set<string>();
  for (const document of documents.documents) {
    knownIds.add(document.documentId);
    if (document.hash) {
      knownIds.add(document.hash);
    }
  }
  const unknownRequestedIds = [...(requestedIds ?? [])].filter(documentId => !knownIds.has(documentId));
  if (unknownRequestedIds.length > 0) {
    throw new Error(`PatchFromTemplate contains document IDs not contained in the affiliated documents.json: ${unknownRequestedIds.join(", ")}`);
  }

  const selectedDocuments = documents.documents.filter(document =>
    requestedIds === undefined || requestedIds.has(document.documentId) || (document.hash !== undefined && requestedIds.has(document.hash))
  );
  const newShards: string[] = [];
  for await (const entries of loadTemplateShardEntries(
    options.verseEntryPathTemplate,
    options.resourcesPath,
    selectedDocuments,
    requestedIds,
  )) {
    newShards.push(JSON.stringify(entries));
  }

  return newShards;
}

export async function PatchFromTemplate(options: PatchFromTemplateOptions): Promise<ExportResources> {
  return (await PatchFromTemplateWithResult(options)).resources;
}

export async function PatchFromTemplateWithResult(options: PatchFromTemplateOptions): Promise<PatchResult> {
  const newShards = await buildNewShardsFromTemplate(options);
  return PatchWithResult(options.resourcesPath, newShards, {
    bookThresholdBytes: options.bookThresholdBytes,
    chapterThresholdBytes: options.chapterThresholdBytes,
    ensureShardLocal: options.ensureShardLocal,
  });
}

async function runReshard(
  resourcesPath: string,
  resourcesText: string,
  resources: ParsedResources,
  documentsFile: { documents: ReshardDocument[] },
  referencesDir: string,
  entries: AsyncIterable<VerseEntry>,
  options: ReshardOptions,
): Promise<ExportResources> {
  const outputDir = dirname(resourcesPath);
  const stagingDir = join(outputDir, `.reshard-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const databasePath = join(stagingDir, "research.db");
  const stagedOutputDir = join(stagingDir, "output");
  const sourceType = "reshard";
  const database = await createDatabase(databasePath);
  const repository = new SqliteResearchRepository(database);

  try {
    const pageIds = new Map<string, number>();
    // Registered under both documentId and hash (when known) so an occurrence tagged with either one
    // resolves to the same document -- MarkupServer tags occurrences by hash; other callers may tag by documentId.
    const knownDocuments = new Map<string, ReshardDocument>();
    for (const document of documentsFile.documents) {
      knownDocuments.set(document.documentId, document);
      if (document.hash) {
        knownDocuments.set(document.hash, document);
      }
    }

    for await (const entry of entries) {
      const reference = parseReference(entry.ref);
      for (const occurrence of entry.occurrences) {
        const document = knownDocuments.get(occurrence.documentId);
        if (!document) {
          throw new Error(`Shard entry contains unknown document ID: ${occurrence.documentId}`);
        }

        const pageKey = `${occurrence.documentId}\u0000${occurrence.page}`;
        let pageId = pageIds.get(pageKey);
        if (pageId === undefined) {
          pageId = repository.upsertPage(
            { documentId: occurrence.documentId, pageNumber: occurrence.page, text: "" },
            {
              id: document.documentId,
              sourceType,
              title: document.title,
              tags: document.tags,
              hash: document.hash,
            },
          );
          pageIds.set(pageKey, pageId);
        }

        repository.appendVerseHit(pageId, {
          book: reference.book,
          chapter: reference.chapter,
          verse: reference.verse,
          rawRef: entry.raw,
          documentId: occurrence.documentId,
          pageNumber: occurrence.page,
        });
      }
    }

    const exportDocuments: ExportDocument[] = documentsFile.documents.map(document => ({
      documentId: document.documentId,
      title: document.title,
      tags: document.tags,
      ...(document.hash ? { hash: document.hash } : {}),
    }));

    const generated = await exportAdaptiveShards(
      repository.listVerseHits(sourceType),
      exportDocuments,
      {
        outputDir: stagedOutputDir,
        sourceMetadata: { name: "Reshard" },
        bookThresholdBytes: options.bookThresholdBytes,
        chapterThresholdBytes: options.chapterThresholdBytes,
        prettyPrint: options.prettyPrint,
      },
    );

    const updatedResources = {
      ...resources.raw,
      ...generated,
      modifiedOn: new Date().toISOString(),
    } satisfies ExportResources;
    await writeFile(join(stagedOutputDir, "resources.json"), JSON.stringify(updatedResources, null, options.prettyPrint ? 2 : undefined), "utf8");
    await replaceShardSet(
      referencesDir,
      join(stagedOutputDir, "references"),
      resources.shards.map(shard => shard.file),
      generated.shards.map(shard => shard.file),
      stagingDir,
      resourcesPath,
      resourcesText,
      JSON.stringify(updatedResources, null, options.prettyPrint ? 2 : undefined),
    );
    return updatedResources;
  } finally {
    database.close();
    await rm(stagingDir, { recursive: true, force: true });
  }
}

async function createDatabase(databasePath: string): Promise<ReturnType<typeof openResearchDatabase>> {
  await mkdir(dirname(databasePath), { recursive: true });
  return openResearchDatabase(databasePath);
}

interface ParsedResources extends ExportResources {
  raw: Record<string, unknown>;
}

function parseResources(content: string): ParsedResources {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed) || !Array.isArray(parsed.shards)) {
    throw new Error("resources.json must contain a shards array");
  }

  const shards = parsed.shards.map(shard => {
    if (!isRecord(shard) || typeof shard.file !== "string" || typeof shard.scope !== "string" || typeof shard.refPrefix !== "string") {
      throw new Error("resources.json contains an invalid shard entry");
    }
    if (shard.scope !== "book" && shard.scope !== "chapter" && shard.scope !== "verse") {
      throw new Error(`resources.json contains an invalid shard scope: ${shard.scope}`);
    }
    return { file: shard.file, scope: shard.scope, refPrefix: shard.refPrefix } as ExportResources["shards"][number];
  });

  return {
    raw: parsed,
    modifiedOn: typeof parsed.modifiedOn === "string" ? parsed.modifiedOn : "",
    shards,
    ...(typeof parsed.documentManifestAddress === "string" ? { documentManifestAddress: parsed.documentManifestAddress } : {}),
    ...(typeof parsed.referencesAddress === "string" ? { referencesAddress: parsed.referencesAddress } : {}),
  };
}

interface ReshardDocument {
  documentId: string;
  title: string;
  tags: string[];
  hash?: string;
}

function parseDocuments(content: string): { documents: ReshardDocument[] } {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed) || !Array.isArray(parsed.documents)) {
    throw new Error("document manifest must contain a documents array");
  }

  return {
    documents: parsed.documents.map(document => {
      if (!isRecord(document) || typeof document.documentId !== "string" || typeof document.title !== "string") {
        throw new Error("document manifest contains an invalid document entry");
      }
      return {
        documentId: document.documentId,
        title: document.title,
        tags: Array.isArray(document.tags) ? document.tags.filter((tag): tag is string => typeof tag === "string") : [],
        ...(typeof document.hash === "string" ? { hash: document.hash } : {}),
      };
    }),
  };
}

async function readShard(path: string): Promise<VerseEntry[]> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isVerseEntry)) {
    throw new Error(`Shard ${path} must contain an array of verse entries`);
  }
  return parsed;
}

async function* loadTemplateEntries(
  template: string,
  resourcesPath: string,
  documents: ReshardDocument[],
): AsyncGenerator<VerseEntry> {
  const hasPage = template.includes("{page}");
  // Documents with identical content share a hash and therefore the same verse files.
  const readPaths = new Set<string>();

  for (const document of documents) {
    if (!hasPage) {
      const path = resolveTemplatePath(template, resourcesPath, document, undefined);
      if (readPaths.has(path)) {
        continue;
      }
      readPaths.add(path);
      const entries = await readOptionalShard(path);
      if (entries) {
        yield* entries;
      }
      continue;
    }

    for (let page = 1; ; page += 1) {
      const path = resolveTemplatePath(template, resourcesPath, document, page);
      if (readPaths.has(path)) {
        continue;
      }
      readPaths.add(path);
      const entries = await readOptionalShard(path);
      if (!entries) {
        break;
      }
      yield* entries;
    }
  }
}

async function* loadTemplateShardEntries(
  template: string,
  resourcesPath: string,
  documents: ReshardDocument[],
  selectedDocumentIds: Set<string> | undefined,
): AsyncGenerator<VerseEntry[]> {
  const hasPage = template.includes("{page}");
  // Documents with identical content share a hash and therefore the same verse files.
  const readPaths = new Set<string>();

  for (const document of documents) {
    const pages = hasPage ? pageSequence() : singlePageSequence();
    for await (const page of pages) {
      const path = resolveTemplatePath(template, resourcesPath, document, page);
      if (readPaths.has(path)) {
        continue;
      }
      readPaths.add(path);
      const entries = await readOptionalShard(path);
      if (!entries) {
        if (hasPage) {
          break;
        }
        continue;
      }

      yield entries.map(entry => ({
        ...entry,
        occurrences: entry.occurrences.filter(occurrence =>
          selectedDocumentIds === undefined || selectedDocumentIds.has(occurrence.documentId),
        ),
      })).filter(entry => entry.occurrences.length > 0);
    }
  }
}

async function* pageSequence(): AsyncGenerator<number> {
  for (let page = 1; ; page += 1) {
    yield page;
  }
}

async function* singlePageSequence(): AsyncGenerator<number | undefined> {
  yield undefined;
}

async function readOptionalShard(path: string): Promise<VerseEntry[] | undefined> {
  try {
    return await readShard(path);
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw error;
  }
}

function resolveTemplatePath(
  template: string,
  resourcesPath: string,
  document: ReshardDocument,
  page: number | undefined,
): string {
  const path = template.replace(/\{(documentId|hash)(?:\[(\d+)\.\.(\d+)\])?\}|\{page\}/g, (
    _match,
    field: "documentId" | "hash" | undefined,
    start: string | undefined,
    end: string | undefined,
  ) => {
    if (field) {
      const value = field === "documentId" ? document.documentId : document.hash;
      if (value === undefined) {
        throw new Error(`Document ${document.documentId} is missing ${field} required by the path template`);
      }
      return start === undefined ? value : value.slice(Number(start), Number(end));
    }
    if (page === undefined) {
      throw new Error("The path template contains {page}, but no page was provided");
    }
    return String(page);
  });

  return isAbsolute(path) ? path : resolve(dirname(resourcesPath), path);
}

function isMissingFile(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function parseReference(value: string): { book: string; chapter: number; verse: number } {
  const match = /^([^.]+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) {
    throw new Error(`Invalid verse reference: ${value}`);
  }
  return { book: match[1], chapter: Number(match[2]), verse: Number(match[3]) };
}

function resolveShardPath(referencesDir: string, file: string): string {
  const path = resolve(referencesDir, file);
  if (!isWithin(referencesDir, path)) {
    throw new Error(`Shard path escapes references directory: ${file}`);
  }
  return path;
}

function resolveAddress(resourcesPath: string, address: string, directory: boolean): string {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(address)) {
    throw new Error(`Reshard cannot read remote address: ${address}`);
  }
  const resolved = isAbsolute(address) ? address : resolve(dirname(resourcesPath), address);
  return directory ? resolved : resolved;
}

function isWithin(parent: string, child: string): boolean {
  const root = resolve(parent);
  const target = resolve(child);
  const prefix = root.endsWith("\\") || root.endsWith("/") ? root : `${root}${process.platform === "win32" ? "\\" : "/"}`;
  return target === root || target.startsWith(prefix);
}

async function replaceShardSet(
  referencesDir: string,
  stagedReferencesDir: string,
  oldFiles: string[],
  newFiles: string[],
  stagingDir: string,
  resourcesPath: string,
  originalResourcesText: string,
  updatedResourcesText: string,
): Promise<void> {
  await mkdir(referencesDir, { recursive: true });
  const backupDir = join(stagingDir, "backup");
  await mkdir(backupDir, { recursive: true });
  const oldUniqueFiles = [...new Set(oldFiles)];
  const newUniqueFiles = [...new Set(newFiles)];
  const backedUp: string[] = [];
  const copied: string[] = [];

  try {
    for (const file of oldUniqueFiles) {
      const source = resolveShardPath(referencesDir, file);
      if (!(await exists(source))) {
        continue;
      }
      const backup = resolveShardPath(backupDir, file);
      await mkdir(dirname(backup), { recursive: true });
      await rename(source, backup);
      backedUp.push(file);
    }

    for (const file of newUniqueFiles) {
      const source = resolveShardPath(stagedReferencesDir, file);
      const destination = resolveShardPath(referencesDir, file);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(source, destination);
      copied.push(file);
    }

    await writeFile(resourcesPath, updatedResourcesText, "utf8");
  } catch (error) {
    for (const file of copied) {
      await rm(resolveShardPath(referencesDir, file), { force: true });
    }
    for (const file of backedUp.reverse()) {
      const backup = resolveShardPath(backupDir, file);
      const destination = resolveShardPath(referencesDir, file);
      await mkdir(dirname(destination), { recursive: true });
      await rename(backup, destination);
    }
    await writeFile(resourcesPath, originalResourcesText, "utf8");
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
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
