export interface ExtractionRecord {
  documentId: string;
  pageNumber: number;
  text: string;
}

export interface ExtractInput {
  documentId: string;
  bytes: Uint8Array;
}
