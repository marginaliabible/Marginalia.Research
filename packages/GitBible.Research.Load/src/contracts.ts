import type { DocumentMeta } from "./types.js";

export interface IDocumentSource {
  streamDocuments(): AsyncIterable<DocumentMeta>;
}

export interface ICheckpointStore {
  hasCompleted(sourceType: string, docId: string, stage: string): Promise<boolean>;
  markCompleted(sourceType: string, docId: string, stage: string): Promise<void>;
}

export interface IDocumentProcessor {
  process(document: DocumentMeta): Promise<void>;
}
