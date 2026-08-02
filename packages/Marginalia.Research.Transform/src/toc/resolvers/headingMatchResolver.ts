import type { PageResolver } from '../resolverPlugin.js';
import type { TocEntry, PageResolutionResult, ResolvedChapter } from '../../types.js';

/**
 * HeadingMatchResolver maps TOC entries to pages where the chapter title appears
 * as a heading near the top of the OCR text.
 *
 * This handles books where printed-page offsets drift and simple offset formulas fail.
 */
export class HeadingMatchResolver implements PageResolver {
  public readonly name = 'HeadingMatchResolver';

  private readonly minHeadingScore = 0.5;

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

    const sortedPageNums = Array.from(allPages.keys()).sort((a, b) => a - b);
    const chapters: ResolvedChapter[] = [];
    const scores: number[] = [];
    let unresolvedCount = 0;

    let lowerBound = tocPdfPageNum + 1;

    for (const entry of entries) {
      let bestPage: number | null = null;
      let bestScore = 0;

      for (const pageNum of sortedPageNums) {
        if (pageNum < lowerBound) continue;

        const pageText = allPages.get(pageNum) ?? '';
        const score = this.scoreHeadingMatch(entry.title, pageText, entry.printedPage);
        if (score > bestScore) {
          bestScore = score;
          bestPage = pageNum;
        }
      }

      if (bestPage === null || bestScore < this.minHeadingScore) {
        unresolvedCount += 1;
        continue;
      }

      chapters.push({
        title: entry.title,
        printedPage: entry.printedPage,
        printedPageRaw: entry.printedPageRaw,
        resolvedPageNum: bestPage,
      });
      scores.push(bestScore);

      // Enforce chapter ordering.
      lowerBound = bestPage;
    }

    const coverage = chapters.length / entries.length;
    const avgScore = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    const monotonicity = this.computeMonotonicity(chapters);
    const resolverScore = Math.min(1, coverage * 0.45 + avgScore * 0.4 + monotonicity * 0.15);

    return {
      resolverName: this.name,
      chapters,
      unresolvedCount,
      resolverScore,
      reasons: [
        `Heading matches: ${chapters.length}/${entries.length}`,
      ],
    };
  }

  private scoreHeadingMatch(title: string, pageText: string, printedPage: number): number {
    if (!pageText) return 0;

    const lines = pageText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return 0;

    const titleNorm = this.normalize(title);
    if (!titleNorm) return 0;

    const topLines = lines.slice(0, 12);
    const topNorm = this.normalize(topLines.join(' '));
    const wholeNorm = this.normalize(lines.join(' '));

    let score = 0;

    // Strong signal: full title appears near top.
    if (topNorm.includes(titleNorm)) score += 0.65;
    else if (wholeNorm.includes(titleNorm)) score += 0.45;

    // Token overlap in heading region.
    const titleTokens = this.tokens(titleNorm);
    const topTokens = new Set(this.tokens(topNorm));
    const overlap = titleTokens.length > 0
      ? titleTokens.filter((t) => topTokens.has(t)).length / titleTokens.length
      : 0;
    score += overlap * 0.25;

    // Boundary folio anchor bonus when printed page appears near line boundaries.
    if (this.hasBoundaryPrintedPage(lines, printedPage)) {
      score += 0.2;
    }

    return Math.min(1, score);
  }

  private hasBoundaryPrintedPage(lines: string[], printedPage: number): boolean {
    const boundary = [
      ...lines.slice(0, 4),
      ...lines.slice(Math.max(0, lines.length - 4)),
    ];
    const p = String(printedPage);
    const re = new RegExp(`(?:^|\\s)(?:p\\.?\\s*)?${p}(?:$|\\s|[).,:;\\-])`, 'i');
    return boundary.some((line) => re.test(line));
  }

  private normalize(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private tokens(value: string): string[] {
    return value.split(/\s+/).filter((t) => t.length > 2);
  }

  private computeMonotonicity(chapters: ResolvedChapter[]): number {
    if (chapters.length <= 1) return 1;
    let ok = 0;
    for (let index = 1; index < chapters.length; index += 1) {
      if (chapters[index].resolvedPageNum >= chapters[index - 1].resolvedPageNum) {
        ok += 1;
      }
    }
    return ok / (chapters.length - 1);
  }
}
