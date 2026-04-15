import type { IDocumentSource } from "@gitbible/research-load";
import { PaperlessClient } from "./paperlessClient.js";
import { PAPERLESS_SOURCE_TYPE } from "./types.js";
import type { PaperlessDocument, PaperlessDocumentMeta } from "./types.js";

export interface IPaperlessDocumentSource extends IDocumentSource {
  streamDocuments(): AsyncIterable<PaperlessDocumentMeta>;
}

export function createPaperlessDocumentSource(client: PaperlessClient, options?: { query?: string; tags?: string[]; excludeTags?: string[] }): IPaperlessDocumentSource {
  return {
    async *streamDocuments(): AsyncIterable<PaperlessDocumentMeta> {
      for await (const document of client.streamDocuments(options)) {
        yield toPaperlessDocumentMeta(document);
      }
    },
  };
}

export function toPaperlessDocumentMeta(document: PaperlessDocument): PaperlessDocumentMeta {
  return {
    id: String(document.id),
    sourceType: PAPERLESS_SOURCE_TYPE,
    title: document.title,
    content: document.content,
    createdAt: document.created,
    originalFileName: document.original_file_name,
  };
}
