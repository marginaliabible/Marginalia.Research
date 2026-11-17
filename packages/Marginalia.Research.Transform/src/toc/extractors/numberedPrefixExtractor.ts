import type { TocExtractor } from '../extractorPlugin.js';
import type { TocCandidate, TocEntry, TocExtractionResult } from '../../types.js';
import { isMultiColumnTocLine, titleLooksLikeMergedColumns } from '../multiColumnToc.js';

/**
 * NumberedPrefixExtractor handles TOC entries that start with numbering and end with a page number.
 * Discards the entry number prefix, keeps only the title and page.
 *
 * Examples:
 * "1. Chapter One 12" → title="Chapter One", page=12
 * "I. Introduction 5" → title="Introduction", page=5
 * "1.2.3 Subsection 45" → title="Subsection", page=45
 */
export class NumberedPrefixExtractor implements TocExtractor {
  public readonly name = 'NumberedPrefixExtractor';

  // Pattern: numbered prefix, then title text, then page number
  // Captures: (numbering prefix) (title text) (page number)
  private readonly numberedPattern = /^[ivxlcdm\d.)\-:]+\s+(.+?)\s+(?:p\.?\s*)?(\d{1,5})[\s.]*$/i;

  private readonly minTitleLength = 3;
  private readonly lineStartPattern = /^[ivxlcdm\d.)\-:]+\s+/i;
  private readonly endsWithPagePattern = /\d{1,5}[\s.]*$/;

  private countLikelyEntryLines(lines: string[]): number {
    return lines.filter((line) => /^[ivxlcdm\d.)\-:]+\s+.+\s+(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line.trim())).length;
  }

  private foldWrappedLines(lines: string[]): string[] {
    const folded: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      let current = lines[i].trim();
      if (!current) continue;

      if (this.lineStartPattern.test(current) && !this.endsWithPagePattern.test(current)) {
        let j = i + 1;
        let appended = 0;
        while (j < lines.length && appended < 5 && !this.endsWithPagePattern.test(current)) {
          const continuation = lines[j].trim();
          if (!continuation) {
            j++;
            continue;
          }

          // Stop folding if a new numbered entry begins before we found a page number.
          if (this.lineStartPattern.test(continuation)) {
            break;
          }

          current = `${current} ${continuation}`;
          appended++;
          j++;
        }

        i = j - 1;
      }

      folded.push(current);
    }

    return folded;
  }

  extract(candidate: TocCandidate): TocExtractionResult {
    const lines = this.foldWrappedLines(candidate.text.split(/\n/));
    const entries: TocEntry[] = [];
    let matchCount = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (isMultiColumnTocLine(line)) {
        continue;
      }

      const match = line.match(this.numberedPattern);

      if (!match) continue;

      matchCount++;
      const titleRaw = match[1].trim();
      const pageRaw = match[2];
      const pageNum = parseInt(pageRaw, 10);

      // Skip if title is too short or page number is invalid
      if (titleRaw.length < this.minTitleLength || isNaN(pageNum) || pageNum <= 0) {
        continue;
      }

      // Clean up title: remove any remaining markers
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
      reasons.push('No numbered-prefix patterns found');
    } else {
      reasons.push(
        `Extracted ${entries.length} entries from ${matchCount} potential numbered-prefix patterns`,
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
   * Remove any remaining prefixes or markers from the title.
   * This is a second pass after the regex extraction.
   */
  private cleanTitle(title: string): string {
    // Remove leading numbering patterns if present:
    let cleaned = title.replace(/^[ivxlcdm]+[\s.)\-:]+/i, '');

    // Remove trailing spaced dot leaders: " . . . . . ."
    cleaned = cleaned.replace(/(\s+\.)+\s*$/, '');

    // Remove trailing consecutive periods
    cleaned = cleaned.replace(/\.+$/, '');

    // Remove "Chapter N:" or "Section N:" style prefixes
    cleaned = cleaned.replace(/^(chapter|section|part|appendix|index)\s+\d+[\s:–]*\s*/i, '');

    // Remove standalone chapter/section keywords
    cleaned = cleaned.replace(/^(chapter|section|part|appendix|index)[\s:–]+/i, '');

    // Remove inline parenthetical page references (OCR noise)
    cleaned = cleaned.replace(/\s+\(\s*\d+\s*\)$/, '');

    return cleaned.trim();
  }
}
