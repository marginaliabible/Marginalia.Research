import {
  parseScriptureHits,
  runTocFromPageTextsDetailed,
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
      const pagesByDocument = this.groupPagesByDocument(pages);
      const tocTotal = pagesByDocument.size;
      let tocProcessed = 0;

      options?.onPhase?.("toc", tocProcessed, tocTotal);

      for (const [documentId, documentPages] of pagesByDocument.entries()) {
        const allPages = new Map(documentPages.map((page) => [page.pageNumber, page.text]));
        const chapters = await runTocFromPageTextsDetailed(allPages, {
          documentId,
          tocPageScanLimit: this.tocPageScanLimit,
        });

        repository.saveChapters(
          PAPERLESS_SOURCE_TYPE,
          documentId,
          chapters.map((chapter) => ({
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
}
