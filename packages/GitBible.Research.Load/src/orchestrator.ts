import type {
  ICheckpointStore,
  IDocumentProcessor,
  IDocumentSource,
} from "./contracts.js";
import type { LoadResult } from "./types.js";

export interface LoadOrchestratorOptions {
  stageName: string;
}

export class LoadOrchestrator {
  private readonly stageName: string;

  public constructor(options: LoadOrchestratorOptions) {
    this.stageName = options.stageName;
  }

  public async run(
    source: IDocumentSource,
    processor: IDocumentProcessor,
    checkpoints: ICheckpointStore,
  ): Promise<LoadResult> {
    let processed = 0;
    let skipped = 0;

    for await (const document of source.streamDocuments()) {
      const alreadyDone = await checkpoints.hasCompleted(
        document.sourceType,
        document.id,
        this.stageName,
      );
      if (alreadyDone) {
        skipped += 1;
        continue;
      }

      await processor.process(document);
      await checkpoints.markCompleted(document.sourceType, document.id, this.stageName);
      processed += 1;
    }

    return { processed, skipped };
  }
}
