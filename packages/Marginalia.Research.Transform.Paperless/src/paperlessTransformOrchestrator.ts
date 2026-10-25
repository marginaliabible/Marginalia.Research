import {
  parseScriptureHits,
  TocChapterOrchestrator,
  DEFAULT_TOC_POLICY,
  KeywordDensityDetector,
  NumericLinePatternDetector,
  DotLeaderExtractor,
  WhitespaceColumnExtractor,
  NumberedPrefixExtractor,
  PrefixedPageExtractor,
  OffsetWindowResolver,
  TwoUpLayoutResolver,
  ConsistentOffsetResolver,
  BoundaryPageNumberResolver,
  HeadingMatchResolver,
} from "@marginalia/research-transform";
import type { SqliteResearchRepository, StoredPage, VerseHeadingContext } from "@marginalia/research-transform";
import { PAPERLESS_SOURCE_TYPE } from "@marginalia/research-load-paperless";

export interface PaperlessTransformOrchestratorOptions {
  tocPageScanLimit?: number;
}

export interface PaperlessTransformResult {
  transformedPages: number;
}

export interface PaperlessTransformRunOptions {
  includeChapters?: boolean;
  onPage?: (processed: number, total: number) => void;
  onPhase?: (phase: "toc" | "verses", processed: number, total: number) => void;
}

const EVENT_LOOP_YIELD_INTERVAL = 25;

export class PaperlessTransformOrchestrator {
  private readonly tocPageScanLimit: number;

  public constructor(options?: PaperlessTransformOrchestratorOptions) {
    this.tocPageScanLimit = options?.tocPageScanLimit ?? 20;
  }

  public async run(
    repository: SqliteResearchRepository,
    options?: PaperlessTransformRunOptions,
  ): Promise<PaperlessTransformResult> {
    const pages = repository.listPages(PAPERLESS_SOURCE_TYPE);
    const includeChapters = options?.includeChapters ?? true;
    let processed = 0;

    if (includeChapters) {
      const tocOrchestrator = this.createTocOrchestrator();
      const pagesByDocument = this.groupPagesByDocument(pages);
      const tocTotal = pagesByDocument.size;
      let tocProcessed = 0;

      options?.onPhase?.("toc", tocProcessed, tocTotal);

      for (const [documentId, documentPages] of pagesByDocument.entries()) {
        const tocScanPages = documentPages.filter((page) => page.pageNumber <= this.tocPageScanLimit);
        const candidates = this.buildTocCandidates(tocScanPages);
        const allPages = new Map(documentPages.map((page) => [page.pageNumber, page.text]));
        const chapters = await tocOrchestrator.process(documentId, candidates, allPages);

        repository.saveChapters(
          PAPERLESS_SOURCE_TYPE,
          documentId,
          (chapters ?? []).map((chapter) => ({
            title: chapter.title,
            printedPage: chapter.printedPage,
            resolvedPdfPage: chapter.resolvedPageNum,
            confidence: chapter.finalConfidence,
            extractionSource: chapter.resolverName,
          })),
        );

        tocProcessed += 1;
        options?.onPhase?.("toc", tocProcessed, tocTotal);
        await this.yieldToEventLoop();
      }
    }

    options?.onPhase?.("verses", 0, pages.length);

    let verseHeadingContext: VerseHeadingContext | undefined;
    let headingDocumentId: string | undefined;

    for (const page of pages) {
      if (page.documentId !== headingDocumentId) {
        verseHeadingContext = undefined;
        headingDocumentId = page.documentId;
      }

      const parsed = parseScriptureHits(
        {
          text: page.text,
          documentId: page.documentId,
          pageNumber: page.pageNumber,
        },
        verseHeadingContext,
      );
      verseHeadingContext = parsed.verseHeadingContext;
      repository.replaceVerseHitsForPage(page.id, parsed.hits);
      processed += 1;
      options?.onPage?.(processed, pages.length);

      if (processed % EVENT_LOOP_YIELD_INTERVAL === 0) {
        await this.yieldToEventLoop();
      }
    }

    return {
      transformedPages: pages.length,
    };
  }

  private async yieldToEventLoop(): Promise<void> {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }

  private createTocOrchestrator(): TocChapterOrchestrator {
    const orchestrator = new TocChapterOrchestrator(DEFAULT_TOC_POLICY);
    orchestrator.registerDetector(new KeywordDensityDetector());
    orchestrator.registerDetector(new NumericLinePatternDetector());
    orchestrator.registerExtractor(new DotLeaderExtractor());
    orchestrator.registerExtractor(new WhitespaceColumnExtractor());
    orchestrator.registerExtractor(new NumberedPrefixExtractor());
    orchestrator.registerExtractor(new PrefixedPageExtractor());
    orchestrator.registerResolver(new HeadingMatchResolver());
    orchestrator.registerResolver(new BoundaryPageNumberResolver());
    orchestrator.registerResolver(new OffsetWindowResolver());
    orchestrator.registerResolver(new TwoUpLayoutResolver());
    orchestrator.registerResolver(new ConsistentOffsetResolver());
    return orchestrator;
  }

  private groupPagesByDocument(pages: StoredPage[]): Map<string, StoredPage[]> {
    const grouped = new Map<string, StoredPage[]>();

    for (const page of pages) {
      const bucket = grouped.get(page.documentId) ?? [];
      bucket.push(page);
      grouped.set(page.documentId, bucket);
    }

    for (const documentPages of grouped.values()) {
      documentPages.sort((left, right) => left.pageNumber - right.pageNumber);
    }

    return grouped;
  }

  private buildTocCandidates(documentPages: StoredPage[]): Array<{ pageId: number; pageNumber: number; documentId: string; text: string }> {
    const candidates = [];

    for (let index = 0; index < documentPages.length; index += 1) {
      const current = documentPages[index];
      let text = current.text;

      // Merge up to two continuation pages to preserve long/multi-page TOCs.
      let continuationCount = 0;
      let probeIndex = index + 1;
      while (probeIndex < documentPages.length && continuationCount < 2) {
        const next = documentPages[probeIndex];
        if (!this.isLikelyTocContinuation(text, next.text)) {
          break;
        }

        text = `${text}\n${next.text}`;
        continuationCount += 1;
        probeIndex += 1;
      }

      candidates.push({
        pageId: current.id,
        pageNumber: current.pageNumber,
        documentId: current.documentId,
        text,
      });
    }

    return candidates;
  }

  private isLikelyTocContinuation(currentText: string, nextText: string): boolean {
    const currentHasTocSignal = /\b(contents|table of contents|section|appendix|chapter|part)\b/i.test(currentText);
    const nextHasTocSignal = /\b(contents|table of contents|section|appendix|chapter|part)\b/i.test(nextText);
    const currentLikelyLines = this.countLikelyTocLines(currentText);
    const nextLikelyLines = this.countLikelyTocLines(nextText);

    // Strong case: both pages look like TOC content.
    if ((currentHasTocSignal || currentLikelyLines >= 3) && (nextHasTocSignal || nextLikelyLines >= 3)) {
      return true;
    }

    // Continuation case: current already looks like TOC and next has enough entry lines.
    return (currentHasTocSignal || currentLikelyLines >= 4) && nextLikelyLines >= 2;
  }

  private countLikelyTocLines(text: string): number {
    return text
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => {
        if (/\.{2,}\s*(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line)) return true;
        if (/\s{2,}(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line) && /[a-z]/i.test(line)) return true;
        if (/^[ivxlcdm\d.)\-:]+\s+.+\s+(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line)) return true;
        return false;
      })
      .length;
  }
}
