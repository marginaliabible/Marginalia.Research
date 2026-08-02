import type { PageResolver } from '../resolverPlugin.js';
import type { TocEntry, PageResolutionResult, ResolvedChapter } from '../../types.js';

/**
 * TwoUpLayoutResolver detects and handles PDFs where two printed pages are displayed per PDF page.
 * This is common in scanned/OCR'd documents where two pages were photocopied side-by-side.
 *
 * Strategy:
 * 1. Detect two-up layout by looking for alternating chapter pattern
 * 2. For even-numbered printed pages, estimate: tocPdf + (printedPage / 2)
 * 3. For odd-numbered printed pages, estimate: tocPdf + (printedPage / 2 + 0.5) → round down
 * 4. Score based on:
 *    - Title presence in resolved PDF page
 *    - Consistency of the alternating pattern (all odd/even mappings look correct)
 *    - Spacing of resolved pages (should be ~0.5 PDF pages apart for consecutive chapters)
 */
export class TwoUpLayoutResolver implements PageResolver {
  public readonly name = 'TwoUpLayoutResolver';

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

    // First, attempt to detect if this layout is applicable
    const layoutScore = this.detectTwoUpLayout(entries, tocPdfPageNum, allPages);
    if (layoutScore < 0.3) {
      return {
        resolverName: this.name,
        chapters: [],
        unresolvedCount: entries.length,
        resolverScore: 0,
        reasons: ['Two-up layout not detected'],
      };
    }

    // Apply two-up mapping
    const chapters: ResolvedChapter[] = [];
    const pageScores: number[] = [];

    for (const entry of entries) {
      // Map printed page to estimated PDF page (handling two-up layout)
      const estimatedPdfPage = this.mapTwoUpPage(entry.printedPage, tocPdfPageNum);

      // Find nearest actual page in document
      const actualPage = this.findNearestPage(estimatedPdfPage, allPages);

      if (actualPage === null) {
        continue;
      }

      const score = this.scorePageMatch(entry, actualPage, allPages);
      pageScores.push(score);

      chapters.push({
        title: entry.title,
        printedPage: entry.printedPage,
        printedPageRaw: entry.printedPageRaw,
        resolvedPageNum: actualPage,
      });
    }

    const averageScore = pageScores.length > 0 ? pageScores.reduce((a, b) => a + b, 0) / pageScores.length : 0;

    // Final score combines layout detection + match quality
    const finalScore = layoutScore * 0.3 + averageScore * 0.7;

    return {
      resolverName: this.name,
      chapters,
      unresolvedCount: entries.length - chapters.length,
      resolverScore: Math.min(1, finalScore),
      reasons: [
        `Two-up layout resolver: mapped ${chapters.length} of ${entries.length} chapters (layout_score=${layoutScore.toFixed(2)})`,
      ],
    };
  }

  private detectTwoUpLayout(
    entries: TocEntry[],
    tocPdfPageNum: number,
    allPages: Map<number, string>,
  ): number {
    if (entries.length < 4) {
      return 0; // Need enough entries to detect pattern
    }

    // Check if consecutive chapters map to alternating PDF pages
    let alternationCount = 0;
    let checkCount = 0;

    for (let i = 0; i < entries.length - 1; i++) {
      const p1 = entries[i].printedPage;
      const p2 = entries[i + 1].printedPage;

      // Expect printed pages to be sequential
      if (Math.abs(p2 - p1) === 1) {
        const pdf1 = this.mapTwoUpPage(p1, tocPdfPageNum);
        const pdf2 = this.mapTwoUpPage(p2, tocPdfPageNum);

        // In two-up, consecutive pages should be 0.5 or 1.0 PDF pages apart
        const diff = Math.abs(pdf2 - pdf1);
        if (diff >= 0.4 && diff <= 1.1) {
          alternationCount++;
        }
        checkCount++;
      }
    }

    // If at least 60% of consecutive page pairs look like two-up, declare layout detected
    const layoutScore = checkCount > 0 ? alternationCount / checkCount : 0;
    return layoutScore > 0.6 ? layoutScore : 0;
  }

  private mapTwoUpPage(printedPageNum: number, tocPdfPageNum: number): number {
    // In two-up layout, two printed pages share one PDF page
    // Odd printed page → first half of PDF page
    // Even printed page → second half of PDF page
    // Formula: pdfPage = tocPdfPageNum + Math.floor(printedPageNum / 2)
    return tocPdfPageNum + Math.floor(printedPageNum / 2);
  }

  private findNearestPage(estimatedPage: number, allPages: Map<number, string>): number | null {
    // First, check if the estimated page exists
    if (allPages.has(Math.floor(estimatedPage))) {
      return Math.floor(estimatedPage);
    }

    // Search nearby pages
    for (let distance = 1; distance <= 5; distance++) {
      const candidates = [
        Math.floor(estimatedPage) - distance,
        Math.floor(estimatedPage) + distance,
      ];

      for (const pageNum of candidates) {
        if (allPages.has(pageNum)) {
          return pageNum;
        }
      }
    }

    return null;
  }

  private scorePageMatch(entry: TocEntry, pageNum: number, allPages: Map<number, string>): number {
    const pageText = allPages.get(pageNum)?.toLowerCase() ?? '';
    if (!pageText) {
      return 0.1;
    }

    // Tokenize entry title and page text
    const titleTokens = this.tokenize(entry.title);
    if (titleTokens.length === 0) {
      return 0.3;
    }

    const pageTokens = new Set(this.tokenize(pageText));

    // Count matching tokens
    const matchCount = titleTokens.filter(t => pageTokens.has(t)).length;
    const matchRatio = matchCount / titleTokens.length;

    return Math.min(1, matchRatio * 1.2);
  }

  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(t => t.length > 2);
  }
}
