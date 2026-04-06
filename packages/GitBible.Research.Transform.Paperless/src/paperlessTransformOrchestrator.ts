import { parseScriptureHits } from "@gitbible/research-transform";
import type { SqliteResearchRepository } from "@gitbible/research-transform";
import { PAPERLESS_SOURCE_TYPE } from "@gitbible/research-load-paperless";

export interface PaperlessTransformOrchestratorOptions {
  // reserved for future options
}

export interface PaperlessTransformResult {
  transformedPages: number;
}

export class PaperlessTransformOrchestrator {
  public constructor(options?: PaperlessTransformOrchestratorOptions) {
    // reserved
  }

  public async run(
    repository: SqliteResearchRepository,
    options?: { onPage?: (processed: number, total: number) => void },
  ): Promise<PaperlessTransformResult> {
    const pages = repository.listPages(PAPERLESS_SOURCE_TYPE);
    let processed = 0;
    for (const page of pages) {
      const parsed = parseScriptureHits({
        text: page.text,
        documentId: page.documentId,
        pageNumber: page.pageNumber,
      });
      repository.replaceVerseHitsForPage(page.id, parsed.hits);
      processed += 1;
      options?.onPage?.(processed, pages.length);
    }

    return {
      transformedPages: pages.length,
    };
  }
}
