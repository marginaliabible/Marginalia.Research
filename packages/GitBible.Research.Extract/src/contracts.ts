import type { ExtractInput, ExtractionRecord } from "./types.js";

export interface IExtractor {
  extract(input: ExtractInput): AsyncIterable<ExtractionRecord>;
}
