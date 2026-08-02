import type { TocExtractor } from '../extractorPlugin.js';
import type { TocCandidate, TocEntry, TocExtractionResult } from '../../types.js';

/**
 * DotLeaderExtractor handles classic TOC format with dot leaders:
 * "Chapter Title...................99"
 *
 * Extracts lines matching pattern: text + dot leaders + page number
 */
export class DotLeaderExtractor implements TocExtractor {
  public readonly name = 'DotLeaderExtractor';

  // Pattern: any text, followed by 3+ dots, followed by optional "p." and a 1-5 digit page number
  private readonly dotLeaderPattern = /^(.+?)\s*\.{3,}\s*(?:p\.?\s*)?(\d{1,5})[\s.]*$/i;

  // Minimum length of title text (to avoid false matches on sparse text)
  private readonly minTitleLength = 3;

  private countLikelyEntryLines(lines: string[]): number {
    return lines.filter((line) => /\.{3,}\s*(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line.trim())).length;
  }

  extract(candidate: TocCandidate): TocExtractionResult {
    const lines = candidate.text.split(/\n/).filter((l) => l.trim().length > 0);
    const entries: TocEntry[] = [];
    let matchCount = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(this.dotLeaderPattern);

      if (!match) continue;

      matchCount++;
      const titleRaw = match[1].trim();
      const pageRaw = match[2];
      const pageNum = parseInt(pageRaw, 10);

      // Skip if title is too short or page number is invalid
      if (titleRaw.length < this.minTitleLength || isNaN(pageNum) || pageNum <= 0) {
        continue;
      }

      // Clean up title: remove chapter/section numbering prefixes like "1. " or "Chapter 1: "
      const title = this.cleanTitle(titleRaw);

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
      reasons.push('No dot-leader patterns found');
    } else {
      reasons.push(
        `Extracted ${entries.length} entries from ${matchCount} potential dot-leader patterns`,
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
   *
   * Examples:
   * "1. Chapter One" → "Chapter One"
   * "Chapter 5: Introduction" → "Introduction"
   * "5.2.1 Subsection" → "Subsection"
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
