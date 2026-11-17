import type { TocExtractor } from '../extractorPlugin.js';
import type { TocCandidate, TocEntry, TocExtractionResult } from '../../types.js';
import { isMultiColumnTocLine, titleLooksLikeMergedColumns } from '../multiColumnToc.js';

/**
 * WhitespaceColumnExtractor handles TOC entries separated by multiple spaces/tabs.
 * Common pattern: title on left, page number on right, multiple spaces between.
 *
 * Examples:
 * "Chapter Title         99"
 * "Introduction    12"
 * "Appendix A       200"
 */
export class WhitespaceColumnExtractor implements TocExtractor {
  public readonly name = 'WhitespaceColumnExtractor';

  // Pattern: text, then 2+ spaces/tabs, then optional "p." and page number at end
  private readonly whitespaceColumnPattern = /^(.+?)\s{2,}(?:p\.?\s*)?(\d{1,5})[\s.]*$/i;

  // Minimum length of title text
  private readonly minTitleLength = 3;

  private countLikelyEntryLines(lines: string[]): number {
    return lines.filter((line) => /\s{2,}(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line.trim())).length;
  }

  extract(candidate: TocCandidate): TocExtractionResult {
    const lines = candidate.text.split(/\n/).filter((l) => l.trim().length > 0);
    const entries: TocEntry[] = [];
    let matchCount = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (isMultiColumnTocLine(line)) {
        continue;
      }

      const match = line.match(this.whitespaceColumnPattern);

      if (!match) continue;

      matchCount++;
      const titleRaw = match[1].trim();
      const pageRaw = match[2];
      const pageNum = parseInt(pageRaw, 10);

      // Skip if title is too short or page number is invalid
      if (titleRaw.length < this.minTitleLength || isNaN(pageNum) || pageNum <= 0) {
        continue;
      }

      // Verify there's actually significant whitespace (gap)
      // by checking the unmatched portion
      const beforePageMatch = line.match(/\s{2,}(\d{1,5})/);
      if (!beforePageMatch) continue;

      // Clean up title: remove chapter/section numbering prefixes
      const title = this.cleanTitle(titleRaw);
      if (titleLooksLikeMergedColumns(title)) {
        continue;
      }

      entries.push({
        title,
        printedPage: pageNum,
        printedPageRaw: undefined,
        entryIndex: entries.length,
      });
    }

    // Compute score based on match ratio
    const likelyEntryLines = this.countLikelyEntryLines(lines);
    const denominator = Math.max(matchCount, likelyEntryLines, 1);
    const score = entries.length > 0 ? Math.min(1, (entries.length / denominator)) : 0;

    const reasons: string[] = [];
    if (entries.length === 0) {
      reasons.push('No whitespace-column patterns found');
    } else {
      reasons.push(
        `Extracted ${entries.length} entries from ${matchCount} potential whitespace-column patterns`,
      );
    }

    return {
      extractorName: this.name,
      entries,
      score,
      reasons,
    };
  }

  /**
   * Remove common TOC entry prefixes (chapter numbers, section markers, etc.)
   * Keeps only the meaningful title text.
   */
  private cleanTitle(title: string): string {
    // Remove leading numbering patterns:
    // - "1. " or "1) " or "1: "
    // - "1.2.3 " (multi-level)
    // - Roman numerals "I. " or "i) "
    let cleaned = title.replace(/^[ivxlcdm]+[\s.)\-:]+/i, '');

    // Remove trailing spaced dot leaders: " . . . . . ."
    cleaned = cleaned.replace(/(\s+\.)+\s*$/, '');

    // Remove trailing consecutive periods
    cleaned = cleaned.replace(/\.+$/, '');

    // Remove "Chapter N:" or "Section N:" style prefixes
    cleaned = cleaned.replace(/^(chapter|section|part|appendix|index)\s+\d+[\s:–]*\s*/i, '');

    // Remove standalone chapter/section keywords if followed by the real title
    cleaned = cleaned.replace(/^(chapter|section|part|appendix|index)[\s:–]+/i, '');

    return cleaned.trim();
  }
}
