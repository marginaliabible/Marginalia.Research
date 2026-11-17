import type {
  TocCandidate,
  TocDetectionResult,
  TocExtractionResult,
  PageResolutionResult,
  ChapterForExport,
} from '../types.js';
import { TocDetectorRegistry } from './detectorPlugin.js';
import type { TocDetector } from './detectorPlugin.js';
import { TocExtractorRegistry } from './extractorPlugin.js';
import type { TocExtractor } from './extractorPlugin.js';
import { PageResolverRegistry } from './resolverPlugin.js';
import type { PageResolver } from './resolverPlugin.js';
import type { TocPolicy } from './tocPolicy.js';
import { computeFinalConfidence } from './tocPolicy.js';
import { isMultiColumnTocPage, titleLooksLikeMergedColumns } from './multiColumnToc.js';

/**
 * TocChapterOrchestrator coordinates the multi-phase pipeline:
 * 1. Detection: identify candidate TOC pages
 * 2. Extraction: extract chapter entries from TOC pages
 * 3. Resolution: map printed page numbers to actual PDF page numbers
 * 4. Acceptance: apply thresholds to decide whether to export chapters
 * 5. Export: prepare chapters for database storage and documents.json
 */
export class TocChapterOrchestrator {
  private readonly detectorRegistry: TocDetectorRegistry;
  private readonly extractorRegistry: TocExtractorRegistry;
  private readonly resolverRegistry: PageResolverRegistry;

  public constructor(
    private readonly policy: TocPolicy,
  ) {
    this.detectorRegistry = new TocDetectorRegistry();
    this.extractorRegistry = new TocExtractorRegistry();
    this.resolverRegistry = new PageResolverRegistry();
  }

  /**
   * Register detector, extractor, and resolver instances.
   */
  registerDetector(detector: TocDetector): void {
    this.detectorRegistry.register(detector);
  }

  registerExtractor(extractor: TocExtractor): void {
    this.extractorRegistry.register(extractor);
  }

  registerResolver(resolver: PageResolver): void {
    this.resolverRegistry.register(resolver);
  }

  /**
   * Execute the full pipeline: detect TOC pages, extract chapters, resolve pages.
   *
   * @param documentId Document being processed
   * @param candidates Potential TOC page candidates
   * @param allPages Map of all PDF pages (pageNum → text content)
   * @returns Chapter export data if accepted, null if rejected
   */
  async process(
    documentId: string,
    candidates: TocCandidate[],
    allPages: Map<number, string>,
  ): Promise<ChapterForExport[] | null> {
    // Run the full pipeline on every candidate page that passes detection threshold.
    // Take the one with the highest final confidence score.
    // This avoids being blocked by a high-scoring scripture index or appendix
    // that looks like a TOC but resolves poorly, while not accidentally picking
    // the wrong page just because its detection score was marginally higher.
    const detectedPages = candidates
      .map(c => this.detectorRegistry.findBest(c))
      .filter((d): d is TocDetectionResult => d !== null && d.score >= this.policy.detectionThreshold);

    // Deduplicate by page number so merged candidates don't double-count.
    const seen = new Set<number>();
    const uniqueDetected = detectedPages.filter(d => {
      if (seen.has(d.page.pageNumber)) return false;
      seen.add(d.page.pageNumber);
      return true;
    });

    type ScoredResult = { confidence: number; resolvedCount: number; chapters: ChapterForExport[] };
    const passing: ScoredResult[] = [];

    for (const detection of uniqueDetected) {
      const result = this.tryCandidate(documentId, detection, allPages);
      if (result !== null && result.length > 0) {
        passing.push({ confidence: result[0].finalConfidence, resolvedCount: result.length, chapters: result });
      }
    }

    if (passing.length === 0) return null;

    // Pick the candidate with the most resolved chapters; use final confidence as tiebreaker.
    // This prevents a partial late-page candidate (e.g. page 2 of a two-page TOC) from
    // winning over the full merged candidate just because its resolution score is slightly higher.
    passing.sort((a, b) => {
      if (b.resolvedCount !== a.resolvedCount) return b.resolvedCount - a.resolvedCount;
      return b.confidence - a.confidence;
    });
    return passing[0].chapters;
  }

  /**
   * Attempt full pipeline (extract → resolve → score) on a single detected page.
   * Returns chapters if accepted, null if any threshold fails.
   */
  private tryCandidate(
    documentId: string,
    detection: TocDetectionResult,
    allPages: Map<number, string>,
  ): ChapterForExport[] | null {
    // Phase 2: Extraction
    const tocCandidate = detection.page;

    // Two-column contents pages flatten as "title page title page" and yield
    // merged garbage titles. Skip rather than publish unusable chapters.
    if (isMultiColumnTocPage(tocCandidate.text)) {
      return null;
    }

    const allExtractions = this.extractorRegistry.extractAll(tocCandidate);
    const bestExtraction = this.selectBestExtraction(allExtractions);

    if (!bestExtraction || bestExtraction.score < this.policy.extractionThreshold) {
      return null;
    }

    const filteredEntries = bestExtraction.entries.filter((entry) => this.isPlausibleChapterTitle(entry.title));
    if (filteredEntries.length < this.policy.minEntries) {
      return null;
    }

    const extractionRetention = filteredEntries.length / Math.max(bestExtraction.entries.length, 1);
    const effectiveExtractionScore = bestExtraction.score * extractionRetention;
    if (effectiveExtractionScore < this.policy.extractionThreshold) {
      return null;
    }

    // Phase 3: Consensus evidence
    const consensusExtractors = this.extractorRegistry.computeConsensus(
      bestExtraction,
      allExtractions,
      this.policy.titleSimilarityThreshold,
      this.policy.pageToleranceDelta,
    );

    // Phase 4: Resolution
    const allResolutions = this.resolverRegistry.resolveAll(
      filteredEntries,
      tocCandidate.pageNumber,
      allPages,
    );
    const bestResolution = this.selectBestResolution(allResolutions, filteredEntries.length);

    if (!bestResolution || bestResolution.resolverScore < this.policy.resolutionThreshold) {
      return null;
    }

    // Phase 5: Final scoring with consensus boost
    const consensusScore = Math.min(1, consensusExtractors.length / Math.max(this.extractorRegistry.getAll().length - 1, 1));
    const finalConfidence = computeFinalConfidence(
      {
        detectionScore: detection.score,
        extractionScore: effectiveExtractionScore,
        resolutionScore: bestResolution.resolverScore,
      },
      {
        agreeingExtractors: consensusExtractors,
        agreementScore: consensusScore,
        disagreementReason: undefined,
      },
      this.policy,
    );

    if (finalConfidence < this.policy.finalThreshold) {
      return null;
    }

    // Phase 6: Prepare export
    return this.prepareExport(
      documentId,
      bestResolution,
      detection,
      finalConfidence,
    );
  }

  private selectBestExtraction(extractions: TocExtractionResult[]): TocExtractionResult | null {
    return extractions.length > 0 ? extractions[0] : null;
  }

  private selectBestResolution(
    resolutions: PageResolutionResult[],
    totalEntries: number,
  ): PageResolutionResult | null {
    if (resolutions.length === 0) return null;

    const coverage = (resolution: PageResolutionResult): number =>
      totalEntries > 0 ? resolution.chapters.length / totalEntries : 0;

    const boundary = resolutions.find((r) => r.resolverName === 'BoundaryPageNumberResolver');
    if (boundary && boundary.resolverScore >= 0.8 && coverage(boundary) >= 0.7) {
      return boundary;
    }

    const heading = resolutions.find((r) => r.resolverName === 'HeadingMatchResolver');
    if (heading && heading.resolverScore >= 0.85 && coverage(heading) >= 0.75) {
      return heading;
    }

    return resolutions[0];
  }

  private prepareExport(
    documentId: string,
    resolution: PageResolutionResult,
    detection: TocDetectionResult,
    finalConfidence: number,
  ): ChapterForExport[] {
    return resolution.chapters.map((chapter, index) => ({
      documentId,
      chapterIndex: index,
      title: this.sanitizeChapterTitle(chapter.title),
      printedPage: chapter.printedPage,
      printedPageRaw: chapter.printedPageRaw,
      resolvedPageNum: chapter.resolvedPageNum,
      resolverName: resolution.resolverName,
      resolverScore: resolution.resolverScore,
      finalConfidence,
      sourceTocPageId: detection.page.pageId,
    }));
  }

  private sanitizeChapterTitle(title: string): string {
    let cleaned = title.replace(/\s+/g, ' ').trim();

    // Remove trailing dot-leader artifacts: "...." or ". . . ."
    cleaned = cleaned.replace(/(?:\s*\.){2,}\s*$/g, '');
    cleaned = cleaned.replace(/\.{2,}\s*$/g, '');

    // Keep regular sentence punctuation intact; only remove obvious trailing separators.
    cleaned = cleaned.replace(/[,:;]\s*$/g, '').trim();

    return cleaned;
  }

  private isPlausibleChapterTitle(title: string): boolean {
    const value = title.trim();
    if (!value) return false;
    if (titleLooksLikeMergedColumns(value)) return false;
    if (value.length < 3 || value.length > 140) return false;

    const alnum = (value.match(/[a-z0-9]/gi) ?? []).length;
    const alpha = (value.match(/[a-z]/gi) ?? []).length;
    const digits = (value.match(/\d/g) ?? []).length;

    if (alnum === 0) return false;
    const alphaRatio = alpha / alnum;
    const digitRatio = digits / alnum;

    if (alpha < 3) return false;
    if (alphaRatio < 0.45) return false;
    if (digitRatio > 0.35) return false;

    const wordTokens = value.match(/[a-z]{3,}/gi) ?? [];
    if (wordTokens.length < 1) return false;
    if (wordTokens.length === 1 && alpha < 4) return false;
    if (wordTokens.length > 18) return false;

    // Reject lines that are mostly numeric separators rather than chapter-like text.
    if (/^\s*[\d,;:\-\s]+$/.test(value)) return false;

    const punctuationCount = (value.match(/[.,;:()\[\]{}\/\\]/g) ?? []).length;
    if (punctuationCount / Math.max(value.length, 1) > 0.09) return false;

    const lowercaseWords = (value.match(/\b[a-z]{3,}\b/g) ?? []).length;
    if (lowercaseWords > 12 && punctuationCount > 3) return false;

    const hasQuote = /["']/.test(value);
    if (hasQuote && wordTokens.length > 10) return false;

    // Reject titles that are mostly punctuation or OCR artifact dots.
    if ((value.match(/[.]/g) ?? []).length > Math.floor(value.length * 0.2)) return false;

    return true;
  }
}
