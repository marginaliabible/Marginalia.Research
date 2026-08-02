import type { PageResolver } from '../resolverPlugin.js';
import type { TocEntry, PageResolutionResult, ResolvedChapter } from '../../types.js';

/**
 * ConsistentOffsetResolver resolves printed page numbers to PDF page numbers by
 * finding the single global offset that best explains all TOC entries together.
 *
 * Most books have a constant offset: pdfPage ≈ printedPage + k, where k accounts
 * for front matter (preface, acknowledgments, TOC pages, etc.) before the body starts.
 *
 * This resolver sweeps candidate offsets and picks the k with the highest aggregate
 * text-match score across all entries. It works well even when individual chapter
 * titles are short or use common words, because the aggregate signal across a
 * full TOC is strong even when individual signals are weak.
 */
export class ConsistentOffsetResolver implements PageResolver {
  public readonly name = 'ConsistentOffsetResolver';

  // How many offset values to test
  private readonly minOffset = -5;
  private readonly maxOffset = 80;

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

    // Phase 1: Find the best global offset by sweeping
    const bestOffset = this.findBestOffset(entries, allPages);

    if (bestOffset === null) {
      return {
        resolverName: this.name,
        chapters: [],
        unresolvedCount: entries.length,
        resolverScore: 0,
        reasons: ['No consistent offset found'],
      };
    }

    // Phase 2: Apply the best offset to resolve all entries
    const chapters: ResolvedChapter[] = [];
    let unresolvedCount = 0;
    const matchScores: number[] = [];

    for (const entry of entries) {
      const estimatedPdf = entry.printedPage + bestOffset.offset;

      if (!allPages.has(estimatedPdf)) {
        unresolvedCount++;
        continue;
      }

      const score = this.scoreMatch(entry.title, allPages.get(estimatedPdf)!);
      matchScores.push(score);

      chapters.push({
        title: entry.title,
        printedPage: entry.printedPage,
        printedPageRaw: entry.printedPageRaw,
        resolvedPageNum: estimatedPdf,
      });
    }

    // Phase 3: Score the resolution
    const coverageRatio = chapters.length / entries.length;
    const avgMatch = matchScores.length > 0
      ? matchScores.reduce((a, b) => a + b, 0) / matchScores.length
      : 0;

    // The sweep quality (how clearly the best offset beat others) combined with coverage
    const finalScore = bestOffset.sweepQuality * 0.4 + coverageRatio * 0.4 + avgMatch * 0.2;

    return {
      resolverName: this.name,
      chapters,
      unresolvedCount,
      resolverScore: Math.min(1, finalScore),
      reasons: [
        `Best offset: ${bestOffset.offset} (sweep quality ${bestOffset.sweepQuality.toFixed(2)})`,
        `Resolved ${chapters.length} of ${entries.length} chapters`,
      ],
    };
  }

  /**
   * Sweep candidate offsets and return the one with the highest aggregate match score.
   * sweepQuality is how "clearly" the best offset won vs the average.
   */
  private findBestOffset(
    entries: TocEntry[],
    allPages: Map<number, string>,
  ): { offset: number; sweepQuality: number } | null {
    let bestOffset = this.minOffset;
    let bestScore = -1;
    const scores: number[] = [];

    for (let k = this.minOffset; k <= this.maxOffset; k++) {
      let total = 0;
      let coverage = 0;

      for (const entry of entries) {
        const pdfPage = entry.printedPage + k;
        const pageText = allPages.get(pdfPage);
        if (pageText !== undefined) {
          coverage++;
          total += this.scoreMatch(entry.title, pageText);
        }
      }

      // Weight by coverage so we prefer offsets that land on real pages
      const score = coverage > 0 ? (total / entries.length) * (coverage / entries.length) : 0;
      scores.push(score);

      if (score > bestScore) {
        bestScore = score;
        bestOffset = k;
      }
    }

    if (bestScore <= 0) return null;

    // Compute sweep quality: how much better the best offset is vs the average
    const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;
    const sweepQuality = avgScore > 0 ? Math.min(1, bestScore / (avgScore * 2)) : 0.5;

    return { offset: bestOffset, sweepQuality };
  }

  private scoreMatch(title: string, pageText: string): number {
    const titleTokens = this.tokenize(title);
    if (titleTokens.length === 0) return 0.2;

    const pageTokens = new Set(this.tokenize(pageText));
    const matchCount = titleTokens.filter(t => pageTokens.has(t)).length;
    return matchCount / titleTokens.length;
  }

  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(t => t.length > 2);
  }
}
