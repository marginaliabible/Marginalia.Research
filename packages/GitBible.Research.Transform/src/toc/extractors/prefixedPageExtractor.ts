import type { TocExtractor } from '../extractorPlugin.js';
import type { TocCandidate, TocEntry, TocExtractionResult } from '../../types.js';

/**
 * PrefixedPageExtractor handles OCR TOC lines that start with page markers:
 * "p. 2 THE TITLE ...." or "2 THE TITLE ...."
 *
 * It is designed for scans where page number is printed before title, with dot leaders after title.
 */
export class PrefixedPageExtractor implements TocExtractor {
  public readonly name = 'PrefixedPageExtractor';

  private readonly minTitleLength = 3;

  // Example: "p. 12 THE TITLE ...."
  private readonly prefixedLinePattern = /^\s*(?:p\.?\s*)?(\d{1,5})\s+(.+?)\s*(?:\.{2,}\s*)?$/i;

  extract(candidate: TocCandidate): TocExtractionResult {
    const lines = this.foldWrappedLines(candidate.text.split(/\r?\n/));
    const entries: TocEntry[] = [];

    for (const line of lines) {
      const match = line.match(this.prefixedLinePattern);
      if (!match) continue;

      const pageNum = Number.parseInt(match[1], 10);
      if (!Number.isFinite(pageNum) || pageNum <= 0) continue;

      const titleRaw = match[2].trim();
      const hadLeaderArtifacts = /(?:\.{2,}|(?:\s*\.){2,})\s*$/.test(titleRaw);
      const title = this.cleanTitle(titleRaw, hadLeaderArtifacts);
      if (title.length < this.minTitleLength) continue;

      entries.push({
        title,
        printedPage: pageNum,
        printedPageRaw: undefined,
        entryIndex: entries.length,
      });
    }

    const likelyLines = lines.filter((line) => /^\s*(?:p\.?\s*)?\d{1,5}\s+.+/i.test(line)).length;
    const score = entries.length > 0
      ? Math.min(1, entries.length / Math.max(likelyLines, 1))
      : 0;

    const reasons = entries.length > 0
      ? [`Extracted ${entries.length} prefixed-page entries`] 
      : ['No prefixed-page TOC patterns found'];

    return {
      extractorName: this.name,
      entries,
      score,
      reasons,
    };
  }

  private foldWrappedLines(lines: string[]): string[] {
    const out: string[] = [];

    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index].trim();
      if (!line) continue;

      // Handle split pattern:
      // line N: "p. 4"
      // line N+1: "THE TITLE ..."
      if (/^\s*(?:p\.?\s*)?\d{1,5}\s*$/i.test(line) && index + 1 < lines.length) {
        const next = lines[index + 1].trim();
        if (next) {
          line = `${line} ${next}`;
          index += 1;

          // Merge one more continuation line if title wrapped before dot leaders.
          if (!/\.{2,}/.test(line) && index + 1 < lines.length) {
            const next2 = lines[index + 1].trim();
            if (next2 && !/^\s*(?:p\.?\s*)?\d{1,5}\s+/i.test(next2)) {
              line = `${line} ${next2}`;
              index += 1;
            }
          }
        }
      }

      out.push(line);
    }

    return out;
  }

  private cleanTitle(title: string, hadLeaderArtifacts: boolean): string {
    let cleaned = title;

    // Remove trailing dot leaders
    cleaned = cleaned.replace(/\s*\.{2,}\s*$/g, '');
    cleaned = cleaned.replace(/(\s+\.)+\s*$/g, '');

    // Remove a remaining terminal period only if leader artifacts were present.
    if (hadLeaderArtifacts) {
      cleaned = cleaned.replace(/\.$/g, '');
    }

    // Remove leading separators/punctuation from OCR artifacts
    cleaned = cleaned.replace(/^[\s\-–—:;,.]+/, '');

    return cleaned.trim();
  }
}
