import type { IDocumentSource } from "@marginalia/research-load";
import { PaperlessClient } from "./paperlessClient.js";
import { PAPERLESS_SOURCE_TYPE } from "./types.js";
import type { PaperlessDocument, PaperlessDocumentMeta } from "./types.js";

export interface IPaperlessDocumentSource extends IDocumentSource {
  streamDocuments(): AsyncIterable<PaperlessDocumentMeta>;
}

export function createPaperlessDocumentSource(client: PaperlessClient, options?: {
  searchQuery?: string;
  searchTags?: string[];
  searchExcludeTags?: string[];
  extractTags?: string[];
}): IPaperlessDocumentSource {
  const normalizedExtractTagSet = normalizeTagSet(options?.extractTags);

  return {
    async *streamDocuments(): AsyncIterable<PaperlessDocumentMeta> {
      for await (const document of client.streamDocuments(options)) {
        const extractedTags = await extractDocumentTags(client, document, normalizedExtractTagSet);
        yield toPaperlessDocumentMeta(document, extractedTags);
      }
    },
  };
}

export function toPaperlessDocumentMeta(document: PaperlessDocument, tags?: string[]): PaperlessDocumentMeta {
  return {
    id: String(document.id),
    sourceType: PAPERLESS_SOURCE_TYPE,
    title: document.title,
    ...(tags ? { tags } : {}),
    content: document.content,
    createdAt: document.created,
    originalFileName: document.original_file_name,
  };
}

async function extractDocumentTags(
  client: PaperlessClient,
  document: PaperlessDocument,
  normalizedExtractTagSet: Set<string>,
): Promise<string[]> {
  if (normalizedExtractTagSet.size === 0) {
    return [];
  }

  const tagIds = document.tags ?? [];
  if (tagIds.length === 0) {
    return [];
  }

  const resolvedTagNames = await client.resolveTagNames(tagIds);
  const matchedTags = resolvedTagNames.filter((name) => normalizedExtractTagSet.has(normalizeTagValue(name)));
  matchedTags.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }) || left.localeCompare(right));

  return matchedTags;
}

function normalizeTagSet(values?: string[]): Set<string> {
  const set = new Set<string>();
  for (const value of values ?? []) {
    const normalized = normalizeTagValue(value);
    if (normalized.length > 0) {
      set.add(normalized);
    }
  }

  return set;
}

function normalizeTagValue(value: string): string {
  return value.trim().toLocaleLowerCase();
}
