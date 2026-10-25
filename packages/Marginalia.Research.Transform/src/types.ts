export interface VerseRef {
  book: string;
  chapter: number;
  verse: number;
}

export type VerseMatchKind = "exact" | "ocr-tolerant";

export interface VerseHit extends VerseRef {
  rawRef: string;
  documentId: string;
  pageNumber: number;
  pageId?: number;
  title?: string;
  /** How the parser found this hit; not persisted to shards. */
  matchKind?: VerseMatchKind;
}

export interface ParseCandidate {
  text: string;
  documentId: string;
  pageNumber: number;
  title?: string;
}

/** Book/chapter remembered from whole-line citations and `Verse N` headings. */
export interface VerseHeadingContext {
  lastStandalone: { book: string; chapter: number } | null;
  activeChapter: { book: string; chapter: number } | null;
}

export interface ParsedPageResult {
  hits: VerseHit[];
  /** Context to pass into the next page of the same document. */
  verseHeadingContext: VerseHeadingContext;
}

// ============================================================================
// Table of Contents (TOC) Chapter Extraction Domain Types
// ============================================================================

/**
 * Represents a page that might contain a table of contents.
 */
export interface TocCandidate {
  pageId: number;
  pageNumber: number;
  documentId: string;
  text: string;
}

/**
 * Result of running a single TOC detector on a page.
 */
export interface TocDetectionResult {
  detectorName: string;
  page: TocCandidate;
  isCandidate: boolean;
  score: number; // 0..1, normalized
  reasons: string[];
}

/**
 * A single chapter entry extracted from a TOC.
 */
export interface TocEntry {
  title: string;
  printedPage: number; // page number as printed in TOC (may be roman numeral or integer)
  printedPageRaw?: string; // original text if roman numeral or non-standard format
  entryIndex: number; // position in TOC (0-based)
}

/**
 * Result of running a single TOC extractor on a page.
 */
export interface TocExtractionResult {
  extractorName: string;
  entries: TocEntry[];
  score: number; // 0..1, normalized
  reasons: string[];
}

/**
 * Consensus evidence: how well other extractors agreed with the winning extractor.
 */
export interface ConsensusEvidence {
  agreeingExtractors: string[]; // names of extractors that produced similar results
  disagreementReason?: string;
  agreementScore: number; // 0..1
}

/**
 * Analysis of a potential TOC page: which detector(s) found it, which extractor(s) parsed it.
 */
export interface TocAnalysisResult {
  documentId: string;
  tocPageId: number;
  tocPageNumber: number;

  // Best detector result
  detectorName: string;
  detectorScore: number;

  // Best extractor result
  extractorName: string;
  extractorScore: number;
  extractionResults: TocExtractionResult[]; // all extractors for consensus

  // Consensus evidence
  consensus: ConsensusEvidence;

  // Overall acceptance
  accepted: boolean;
  finalScore: number; // 0..1
  reasons: string[];
}

/**
 * Chapter entry after resolution: printed page mapped to actual PDF page.
 */
export interface ResolvedChapter {
  title: string;
  printedPage: number;
  printedPageRaw?: string;
  resolvedPageNum: number; // actual PDF page
  pageId?: number; // resolved page's database ID
}

/**
 * Result of resolving a full chapter list: printed pages → PDF pages.
 */
export interface PageResolutionResult {
  resolverName: string;
  chapters: ResolvedChapter[];
  unresolvedCount: number;
  resolverScore: number; // 0..1
  reasons: string[];
}

/**
 * Final chapter data ready for export and storage.
 */
export interface ChapterForExport {
  documentId: string;
  chapterIndex: number; // stable sort order
  title: string;
  printedPage: number;
  printedPageRaw?: string;
  resolvedPageNum: number;
  resolverName: string;
  resolverScore: number;
  finalConfidence: number; // 0..1
  sourceTocPageId: number;
}
