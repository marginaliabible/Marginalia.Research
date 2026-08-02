import type { PageResolver } from '../resolverPlugin.js';
import type { TocEntry, PageResolutionResult, ResolvedChapter } from '../../types.js';

/**
 * BoundaryPageNumberResolver uses printed page numbers that appear at the start/end
 * of OCR page text as hard anchors (e.g., "13", "p. 13", "... / 13").
 *
 * It first finds a dominant global offset (pdfPage - printedPage) from anchors,
 * then resolves all TOC entries through that offset. This is robust when chapter
 * titles are short/common and text-overlap matching is weak.
 */
export class BoundaryPageNumberResolver implements PageResolver {
  public readonly name = 'BoundaryPageNumberResolver';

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

    const anchorPairs = this.collectAnchorPairs(entries, allPages);
    if (anchorPairs.length === 0) {
      return {
        resolverName: this.name,
        chapters: [],
        unresolvedCount: entries.length,
        resolverScore: 0,
        reasons: ['No boundary page-number anchors found'],
      };
    }

    const offset = this.chooseDominantOffset(anchorPairs, tocPdfPageNum);
    const chapters: ResolvedChapter[] = [];

    for (const entry of entries) {
      const resolvedPageNum = entry.printedPage + offset;
      if (!allPages.has(resolvedPageNum)) {
        continue;
      }

      chapters.push({
        title: entry.title,
        printedPage: entry.printedPage,
        printedPageRaw: entry.printedPageRaw,
        resolvedPageNum,
      });
    }

    const unresolvedCount = Math.max(0, entries.length - chapters.length);
    const coverage = chapters.length / entries.length;
    const anchorSupport = anchorPairs.filter((p) => p.offset === offset).length / anchorPairs.length;
    const monotonicity = this.computeMonotonicity(chapters);

    const resolverScore = Math.min(1, coverage * 0.45 + anchorSupport * 0.35 + monotonicity * 0.2);

    return {
      resolverName: this.name,
      chapters,
      unresolvedCount,
      resolverScore,
      reasons: [
        `Boundary anchors: ${anchorPairs.length}`,
        `Dominant offset: ${offset}`,
        `Resolved ${chapters.length} of ${entries.length} chapters`,
      ],
    };
  }

  private collectAnchorPairs(
    entries: TocEntry[],
    allPages: Map<number, string>,
  ): Array<{ printedPage: number; pdfPage: number; offset: number }> {
    const pageNums = Array.from(allPages.keys()).sort((a, b) => a - b);
    const pairs: Array<{ printedPage: number; pdfPage: number; offset: number }> = [];

    for (const entry of entries) {
      for (const pdfPage of pageNums) {
        const text = allPages.get(pdfPage) ?? '';
        if (this.hasBoundaryPrintedPage(text, entry.printedPage)) {
          pairs.push({
            printedPage: entry.printedPage,
            pdfPage,
            offset: pdfPage - entry.printedPage,
          });
        }
      }
    }

    return pairs;
  }

  private hasBoundaryPrintedPage(pageText: string, printedPage: number): boolean {
    if (!pageText) return false;

    const lines = pageText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return false;

    const boundaryLines = [
      ...lines.slice(0, 4),
      ...lines.slice(Math.max(0, lines.length - 4)),
    ];

    const p = String(printedPage);
    const startOrEnd = new RegExp(`(?:^|\\s)(?:p\\.?\\s*)?${p}(?:$|\\s|[).,:;\\-])`, 'i');

    return boundaryLines.some((line) => {
      if (!startOrEnd.test(line)) return false;

      // Keep only likely folio/header/footer forms, not random inline references.
      const compact = line.replace(/\s+/g, ' ').trim();
      if (/^(?:p\.?\s*)?\d{1,4}$/.test(compact)) return true;
      if (/^\d{1,4}\s*\/\s*[\w\s'".,:;()\-]+$/i.test(compact)) return true;
      if (/^[\w\s'".,:;()\-]+\s*\/\s*(?:p\.?\s*)?\d{1,4}$/i.test(compact)) return true;
      if (/^(?:p\.?\s*)?\d{1,4}\s*[\-–—:]\s*[\w\s'".,:;()]+$/i.test(compact)) return true;
      if (/^[\w\s'".,:;()]+\s*[\-–—:]\s*(?:p\.?\s*)?\d{1,4}$/i.test(compact)) return true;
      return false;
    });
  }

  private chooseDominantOffset(
    pairs: Array<{ printedPage: number; pdfPage: number; offset: number }>,
    tocPdfPageNum: number,
  ): number {
    const byOffset = new Map<number, number>();
    for (const pair of pairs) {
      byOffset.set(pair.offset, (byOffset.get(pair.offset) ?? 0) + 1);
    }

    let bestOffset = 0;
    let bestCount = -1;

    for (const [offset, count] of byOffset.entries()) {
      if (count > bestCount) {
        bestOffset = offset;
        bestCount = count;
        continue;
      }

      // Tie-break toward offsets near TOC start heuristic.
      if (count === bestCount) {
        const currentDistance = Math.abs(bestOffset - (tocPdfPageNum - 1));
        const nextDistance = Math.abs(offset - (tocPdfPageNum - 1));
        if (nextDistance < currentDistance) {
          bestOffset = offset;
        }
      }
    }

    return bestOffset;
  }

  private computeMonotonicity(chapters: ResolvedChapter[]): number {
    if (chapters.length <= 1) return 1;
    let ok = 0;
    for (let i = 1; i < chapters.length; i += 1) {
      if (chapters[i].resolvedPageNum >= chapters[i - 1].resolvedPageNum) {
        ok += 1;
      }
    }
    return ok / (chapters.length - 1);
  }
}