import { PdfExtractor } from "@marginalia/research-extract-pdf";
import type { IExtractor } from "@marginalia/research-extract";
import { PaperlessClient, createPaperlessDocumentSource } from "@marginalia/research-load-paperless";
import type { PageSink, PaperlessExtractCheckpointStore, PaperlessExtractRunOptions, PaperlessExtractRunResult } from "./types.js";

const EXTRACT_STAGE = "extract";

export interface PaperlessExtractOrchestratorOptions {
  extractor?: IExtractor;
}

export class PaperlessExtractOrchestrator {
  private readonly extractor: IExtractor;

  public constructor(options?: PaperlessExtractOrchestratorOptions) {
    this.extractor = options?.extractor ?? new PdfExtractor();
  }

  public async run(
    client: PaperlessClient,
    sink: PageSink,
    checkpoints: PaperlessExtractCheckpointStore,
    options?: PaperlessExtractRunOptions,
  ): Promise<PaperlessExtractRunResult> {
    const source = createPaperlessDocumentSource(client, {
      searchQuery: options?.searchQuery,
      searchTags: options?.searchTags,
      searchExcludeTags: options?.searchExcludeTags,
      extractTags: options?.extractTags,
    });
    let processedDocuments = 0;
    let skippedDocuments = 0;
    let extractedPages = 0;

    for await (const document of source.streamDocuments()) {
      const alreadyDone = await checkpoints.hasCompleted(
        document.sourceType,
        document.id,
        EXTRACT_STAGE,
      );
      if (alreadyDone) {
        skippedDocuments += 1;
        continue;
      }

      options?.onDocumentStart?.(document);
      let documentPages = 0;
      let manuallySkipped = false;

      const bytes = await client.downloadDocument(document.id);
      for await (const record of this.extractor.extract({
        documentId: document.id,
        bytes,
      })) {
        await sink.upsertPage(record, document);
        extractedPages += 1;
        documentPages += 1;
        if (options?.shouldSkipCurrentDocument?.()) {
          manuallySkipped = true;
          break;
        }
      }

      if (manuallySkipped) {
        continue;
      }

      await checkpoints.markCompleted(document.sourceType, document.id, EXTRACT_STAGE);
      processedDocuments += 1;
      options?.onDocumentComplete?.(document, documentPages);
    }

    return {
      processedDocuments,
      skippedDocuments,
      extractedPages,
    };
  }
}
