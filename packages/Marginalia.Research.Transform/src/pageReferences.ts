import { countRawVerseReferences, formatVerseHitsAsShardEntries, type VerseEntry } from "./output/shardExporter.js";
import { parseScriptureHits } from "./parser.js";
import type { ParseCandidate } from "./types.js";

export interface PageReferenceResult {
  entries: VerseEntry[];
  json: string;
  referenceCount: number;
}

export interface ExtractPageReferencesOptions {
  prettyPrint?: boolean;
}

export function extractPageReferences(
  candidate: ParseCandidate,
  options: ExtractPageReferencesOptions = {},
): PageReferenceResult {
  const parsed = parseScriptureHits(candidate);
  const entries = formatVerseHitsAsShardEntries(parsed.hits);

  return {
    entries,
    json: JSON.stringify(entries, null, options.prettyPrint ? 2 : undefined),
    referenceCount: countRawVerseReferences(parsed.hits),
  };
}