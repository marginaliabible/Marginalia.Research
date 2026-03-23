export interface VerseRef {
  book: string;
  chapter: number;
  verse: number;
}

export interface VerseHit extends VerseRef {
  rawRef: string;
  documentId: string;
  pageNumber: number;
  pageId?: number;
  title?: string;
}

export interface ParseCandidate {
  text: string;
  documentId: string;
  pageNumber: number;
  title?: string;
}

export interface ParsedPageResult {
  hits: VerseHit[];
}
