import type { PageResolver } from '../resolverPlugin.js';
import type { TocEntry, PageResolutionResult, ResolvedChapter } from '../../types.js';

/**
 * OffsetWindowResolver resolves printed page numbers to PDF page numbers using a sliding window offset.
 *
 * Strategy:
 * 1. Assume printed pages are sequential within a reasonable window after the TOC
 * 2. For each chapter, estimate PDF page as: tocPdfPage + offset + (printedPage - 1)
 * 3. Score based on:
 *    - Presence of chapter title in the resolved PDF page (text matching)
 *    - Monotonic ordering (each resolved page > previous)
 *    - Neighbor consistency: if adjacent chapters both resolve monotonically, boost confidence
 * 4. OCR outlier detection: if a chapter breaks monotonicity, check neighbors to infer correction
 *
 * This is a simple but robust approach for most TOC structures.
 */
export class OffsetWindowResolver implements PageResolver {
  public readonly name = 'OffsetWindowResolver';

  private readonly pageSearchWindow = 50; // Look up to 50 pages ahead

  resolve(
    entries: TocEntry[],
    tocPdfPageNum: number,
    allPages: Map<number, string>,
  ): PageResolutionResult {
    if (entries.length === 0) {
      return {
        resolverName: this.name,
        chapters: [],
        unresolvedCount: 0,
        resolverScore: 0,
        reasons: ['No entries to resolve'],
      };
    }

    const chapters: ResolvedChapter[] = [];
    let unresolvedCount = 0;
    const reasons: string[] = [];

    // Attempt to resolve each chapter
    let lastResolvedPage: number | null = null;
    const resolutions: Array<{ entry: TocEntry; estimatedPage: number; score: number }> = [];

    for (const entry of entries) {
      // Search for the best matching PDF page within a reasonable window
      const candidatePages = this.findCandidatePages(
        entry,
        tocPdfPageNum,
        allPages,
        lastResolvedPage,
      );

      if (candidatePages.length === 0) {
        unresolvedCount++;
        continue;
      }

      // Score each candidate and pick the best
      const scored = candidatePages.map(pageNum => ({
        pageNum,
        score: this.scorePageMatch(entry, pageNum, allPages),
      }));

      const best = scored.reduce((a, b) => (a.score > b.score ? a : b));

      chapters.push({
        title: entry.title,
        printedPage: entry.printedPage,
        printedPageRaw: entry.printedPageRaw,
        resolvedPageNum: best.pageNum,
      });

      resolutions.push({
        entry,
        estimatedPage: best.pageNum,
        score: best.score,
      });

      lastResolvedPage = best.pageNum;
    }

    // Check for monotonicity and outliers
    const monotonicityCheck = this.checkMonotonicity(chapters);

    // Compute overall score
    const averageMatchScore =
      chapters.length > 0
        ? resolutions.reduce((sum, r) => sum + r.score, 0) / chapters.length
        : 0;

    // Compute offset-consistency score: if the resolved PDF pages produce a stable
    // offset relative to printed pages, that strongly suggests correct resolution even
    // when individual title words are common (short chapters, generic titles, etc.).
    const offsetConsistencyScore = this.computeOffsetConsistency(chapters);

    const monotonicityScore = monotonicityCheck.isMonotonic ? 0.95 : monotonicityCheck.violationRatio < 0.1 ? 0.7 : 0.4;

    // Use the best of text-match or offset-consistency as the "match" evidence.
    // This allows books with short/common chapter titles (where text matching is weak)
    // to still score well if their resolved page offsets are consistent, without
    // penalizing books where text matching already provides strong evidence.
    const combinedMatchScore = Math.max(averageMatchScore, offsetConsistencyScore);
    const finalScore = combinedMatchScore * 0.7 + monotonicityScore * 0.3;

    if (chapters.length > 0) {
      reasons.push(`Resolved ${chapters.length} of ${entries.length} chapters`);
      if (!monotonicityCheck.isMonotonic) {
        reasons.push(
          `Non-monotonic ordering: ${monotonicityCheck.violations} violations detected`,
        );
      }
    }

    return {
      resolverName: this.name,
      chapters,
      unresolvedCount,
      resolverScore: Math.min(1, finalScore),
      reasons,
    };
  }

  private findCandidatePages(
    entry: TocEntry,
    tocPdfPageNum: number,
    allPages: Map<number, string>,
    lastResolvedPage: number | null,
  ): number[] {
    // Create a reasonable search window
    let lowerBound = tocPdfPageNum + Math.max(1, entry.printedPage - 5);
    let upperBound = tocPdfPageNum + entry.printedPage + this.pageSearchWindow;

    // If we have a previous resolved page, use it as a lower bound
    if (lastResolvedPage !== null) {
      lowerBound = Math.max(lowerBound, lastResolvedPage);
    }

    const candidates: number[] = [];
    for (let pageNum = lowerBound; pageNum <= upperBound; pageNum++) {
      if (allPages.has(pageNum)) {
        candidates.push(pageNum);
      }
    }

    return candidates;
  }

  private scorePageMatch(entry: TocEntry, pageNum: number, allPages: Map<number, string>): number {
    const pageText = allPages.get(pageNum)?.toLowerCase() ?? '';
    if (!pageText) {
      return 0.1; // Page exists but has no text
    }

    // Tokenize entry title and page text
    const titleTokens = this.tokenize(entry.title);
    if (titleTokens.length === 0) {
      return 0.3; // Very short title, weak signal
    }

    const pageTokens = new Set(this.tokenize(pageText));

    // Count matching tokens
    const matchCount = titleTokens.filter(t => pageTokens.has(t)).length;
    const matchRatio = matchCount / titleTokens.length;

    return Math.min(1, matchRatio * 1.2); // Boost slightly to normalize
  }

  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(t => t.length > 2); // Filter short tokens
  }

  /**
   * Compute how consistently the resolved PDF page numbers align with a stable
   * printed-to-PDF offset. A high score means most resolutions share the same offset,
   * which is strong evidence of correct resolution even when title text matching is weak.
   */
  private computeOffsetConsistency(chapters: ResolvedChapter[]): number {
    if (chapters.length === 0) return 0;
    if (chapters.length === 1) return 0.5; // Single chapter, no consistency to measure

    const offsets = chapters.map(c => c.resolvedPageNum - c.printedPage);
    offsets.sort((a, b) => a - b);

    // Find the median offset
    const mid = Math.floor(offsets.length / 2);
    const median = offsets.length % 2 === 0
      ? (offsets[mid - 1] + offsets[mid]) / 2
      : offsets[mid];

    // Count entries within ±5 pages of the median offset
    const tolerance = 5;
    const consistentCount = offsets.filter(o => Math.abs(o - median) <= tolerance).length;
    return consistentCount / offsets.length;
  }

  private checkMonotonicity(
    chapters: ResolvedChapter[],
  ): {
    isMonotonic: boolean;
    violations: number;
    violationRatio: number;
  } {
    let violations = 0;

    for (let i = 1; i < chapters.length; i++) {
      if (chapters[i].resolvedPageNum <= chapters[i - 1].resolvedPageNum) {
        violations++;
      }
    }

    return {
      isMonotonic: violations === 0,
      violations,
      violationRatio: chapters.length > 1 ? violations / (chapters.length - 1) : 0,
    };
  }
}
