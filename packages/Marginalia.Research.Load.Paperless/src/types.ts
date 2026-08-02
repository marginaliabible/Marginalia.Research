import type { DocumentMeta } from "@marginalia/research-load";

export const PAPERLESS_SOURCE_TYPE = "Paperless";

export interface PaperlessClientOptions {
  baseUrl: string;
  apiToken: string;
  pageSize?: number;
  /** Timeout in ms for document downloads. 0 = no timeout (default). */
  downloadTimeoutMs?: number;
}

export interface PaperlessDocument {
  id: number;
  title: string;
  content?: string;
  created?: string;
  original_file_name?: string;
  tags?: number[];
}

export interface PaperlessTag {
  id: number;
  name: string;
}

export interface PaperlessPageResponse {
  next: string | null;
  previous: string | null;
  count: number;
  results: PaperlessDocument[];
}

export interface PaperlessTagsPageResponse {
  next: string | null;
  count: number;
  results: PaperlessTag[];
}

export interface PaperlessTagWriteback {
  tagId: number;
}

export type PaperlessDocumentMeta = DocumentMeta;
