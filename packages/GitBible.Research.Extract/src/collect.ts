import type { IExtractor } from "./contracts.js";
import type { ExtractInput, ExtractionRecord } from "./types.js";

export async function collectExtraction(
  extractor: IExtractor,
  input: ExtractInput,
): Promise<ExtractionRecord[]> {
  const output: ExtractionRecord[] = [];
  for await (const record of extractor.extract(input)) {
    output.push(record);
  }
  return output;
}
