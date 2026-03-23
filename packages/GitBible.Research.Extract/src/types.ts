export interface ExtractionRecord {
  sourceDocumentId: string;
  pageNumber: number;
  text: string;
}

export interface ExtractInput {
  sourceDocumentId: string;
  bytes: Uint8Array;
}

export interface ExtractResult {
  records: ExtractionRecord[];
}
