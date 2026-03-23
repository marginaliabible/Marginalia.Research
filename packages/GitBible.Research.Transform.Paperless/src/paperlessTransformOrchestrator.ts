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

  public async run(repository: SqliteResearchRepository): Promise<PaperlessTransformResult> {
    const pages = repository.listPages(PAPERLESS_SOURCE_TYPE);
    for (const page of pages) {
      const parsed = parseScriptureHits({
        text: page.text,
        documentId: page.documentId,
        pageNumber: page.pageNumber,
      });
      repository.replaceVerseHitsForPage(page.id, parsed.hits);
    }

    return {
      transformedPages: pages.length,
    };
  }
}
