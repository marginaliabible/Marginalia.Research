import type { DocumentMeta } from "@gitbible/research-load";

export const PAPERLESS_SOURCE_TYPE = "Paperless";

export interface PaperlessClientOptions {
  baseUrl: string;
  apiToken: string;
  pageSize?: number;
  search?: string;
}

export interface PaperlessDocument {
  id: number;
  title: string;
  content?: string;
  created?: string;
  original_file_name?: string;
  tags?: number[];
}

export interface PaperlessPageResponse {
  next: string | null;
  previous: string | null;
  count: number;
  results: PaperlessDocument[];
}

export interface PaperlessTagWriteback {
  tagId: number;
}

export type PaperlessDocumentMeta = DocumentMeta;
