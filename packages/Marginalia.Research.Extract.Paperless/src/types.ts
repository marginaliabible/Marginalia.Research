import type { PaperlessDocumentMeta } from "@marginalia/research-load-paperless";
import type { ExtractionRecord } from "@marginalia/research-extract";

export interface PageSink {
  upsertPage(record: ExtractionRecord, document: PaperlessDocumentMeta): Promise<void>;
}

export interface PaperlessExtractRunOptions {
  searchQuery?: string;
  searchTags?: string[];
  searchExcludeTags?: string[];
  extractTags?: string[];
  onDocumentStart?: (document: PaperlessDocumentMeta) => void;
  onDocumentComplete?: (document: PaperlessDocumentMeta, pageCount: number) => void;
  shouldSkipCurrentDocument?: () => boolean;
}

export interface PaperlessExtractRunResult {
  processedDocuments: number;
  skippedDocuments: number;
  extractedPages: number;
}

export interface PaperlessExtractCheckpointStore {
  hasCompleted(sourceType: string, docId: string, stage: string): Promise<boolean>;
  markCompleted(sourceType: string, docId: string, stage: string): Promise<void>;
}
