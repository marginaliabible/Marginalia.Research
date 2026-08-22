import { countRawVerseReferences, formatVerseHitsAsShardEntries, type VerseEntry } from "./output/shardExporter.js";
import { parseScriptureHits } from "./parser.js";
import type { ParseCandidate } from "./types.js";

export interface PageReferenceResult {
  entries: VerseEntry[];
  json: string;
  referenceCount: number;
}

export function extractPageReferences(candidate: ParseCandidate): PageReferenceResult {
  const parsed = parseScriptureHits(candidate);
  const entries = formatVerseHitsAsShardEntries(parsed.hits);

  return {
    entries,
    json: JSON.stringify(entries, null, 2),
    referenceCount: countRawVerseReferences(parsed.hits),
  };
}