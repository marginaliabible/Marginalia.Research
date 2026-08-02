import { TocExtractionResult, TocCandidate } from '../types.js';

/**
 * TocExtractor: Parses chapter entries and page references from a TOC page.
 * Multiple extractors can run on the same page; results are scored and ranked.
 */
export interface TocExtractor {
  /** Unique extractor identifier (e.g., "dot-leader", "whitespace-column", "numbered-prefix", "ocr-noise") */
  readonly name: string;

  /**
   * Extract chapter entries from a TOC page.
   * @param page Page to parse
   * @returns Extraction result with entries, score, and reasoning
   */
  extract(page: TocCandidate): TocExtractionResult;
}

/**
 * Registry to manage and run all TOC extractors.
 */
export class TocExtractorRegistry {
  private extractors: Map<string, TocExtractor> = new Map();

  /**
   * Register an extractor.
   */
  register(extractor: TocExtractor): void {
    if (this.extractors.has(extractor.name)) {
      throw new Error(`Extractor '${extractor.name}' already registered`);
    }
    this.extractors.set(extractor.name, extractor);
  }

  /**
   * Get an extractor by name.
   */
  get(name: string): TocExtractor | undefined {
    return this.extractors.get(name);
  }

  /**
   * Get all registered extractors.
   */
  getAll(): TocExtractor[] {
    return Array.from(this.extractors.values());
  }

  /**
   * Run all extractors on a page and return results sorted by score (descending).
   */
  extractAll(page: TocCandidate): TocExtractionResult[] {
    const results = this.getAll().map(extractor => extractor.extract(page));
    // Sort by score descending
    return results.sort((a, b) => b.score - a.score);
  }

  /**
   * Compute consensus evidence: which extractors produce similar results to the winner.
   * Similarity is based on overlap of entry count and title/page matches (fuzzy).
   */
  computeConsensus(
    winningResult: TocExtractionResult,
    allResults: TocExtractionResult[],
    titleSimilarityThreshold: number = 0.8,
    pageToleranceDelta: number = 2
  ): string[] {
    const agreeingExtractors: string[] = [];

    for (const result of allResults) {
      if (result.extractorName === winningResult.extractorName) {
        continue; // Skip the winner itself
      }

      if (result.entries.length === 0 || winningResult.entries.length === 0) {
        continue;
      }

      // Simple heuristic: if entry counts are close and at least half of entries match closely
      const countDiff = Math.abs(result.entries.length - winningResult.entries.length);
      if (countDiff > 2) {
        continue; // Too different in size
      }

      let matchCount = 0;
      for (const winEntry of winningResult.entries) {
        for (const otherEntry of result.entries) {
          // Match if page is within tolerance and title similarity is high
          const pageDiff = Math.abs(winEntry.printedPage - otherEntry.printedPage);
          if (pageDiff <= pageToleranceDelta) {
            const titleSim = stringSimilarity(winEntry.title, otherEntry.title);
            if (titleSim >= titleSimilarityThreshold) {
              matchCount++;
              break;
            }
          }
        }
      }

      // If at least 50% match, consider it consensus
      if (matchCount >= winningResult.entries.length * 0.5) {
        agreeingExtractors.push(result.extractorName);
      }
    }

    return agreeingExtractors;
  }
}

/**
 * Normalize strings and compute similarity (0..1).
 * Very simple: tokenize, count overlapping tokens, ratio to total unique.
 */
function stringSimilarity(a: string, b: string): number {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(t => t.length > 0);

  const tokensA = new Set(normalize(a));
  const tokensB = new Set(normalize(b));

  if (tokensA.size === 0 && tokensB.size === 0) return 1.0;
  if (tokensA.size === 0 || tokensB.size === 0) return 0.0;

  const intersection = [...tokensA].filter(t => tokensB.has(t)).length;
  const union = new Set([...tokensA, ...tokensB]).size;

  return union > 0 ? intersection / union : 0;
}
