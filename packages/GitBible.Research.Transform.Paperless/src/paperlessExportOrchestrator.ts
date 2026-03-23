import { exportAdaptiveShards } from "@gitbible/research-transform";
import type { SqliteResearchRepository, ExportManifest } from "@gitbible/research-transform";
import { PAPERLESS_SOURCE_TYPE } from "@gitbible/research-load-paperless";

export interface PaperlessExportOrchestratorOptions {
  paperlessPublicUrl: string;
  outputDir: string;
  bookThresholdBytes: number;
  chapterThresholdBytes: number;
}

export class PaperlessExportOrchestrator {
  private readonly publicUrl: string;
  private readonly outputDir: string;
  private readonly bookThresholdBytes: number;
  private readonly chapterThresholdBytes: number;

  public constructor(options: PaperlessExportOrchestratorOptions) {
    this.publicUrl = options.paperlessPublicUrl;
    this.outputDir = options.outputDir;
    this.bookThresholdBytes = options.bookThresholdBytes;
    this.chapterThresholdBytes = options.chapterThresholdBytes;
  }

  public async run(repository: SqliteResearchRepository): Promise<ExportManifest> {
    const hits = repository.listVerseHits(PAPERLESS_SOURCE_TYPE);
    return exportAdaptiveShards(hits, {
      outputDir: this.outputDir,
      sourceMetadata: {
        sourceType: PAPERLESS_SOURCE_TYPE,
        baseUrl: this.publicUrl,
        documentUrlTemplate: "{baseUrl}/api/documents/{documentId}/preview/#page={pageNumber}",
      },
      bookThresholdBytes: this.bookThresholdBytes,
      chapterThresholdBytes: this.chapterThresholdBytes,
    });
  }
}
