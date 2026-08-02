import type { TocDetector, TocDetectionResult } from '../detectorPlugin.js';
import type { TocCandidate } from '../../types.js';

/**
 * NumericLinePatternDetector identifies TOC pages by analyzing line endings.
 *
 * Looks for patterns where lines end with page-like numbers (1-4 digits),
 * suggesting a structured TOC format where each entry has an associated page number.
 *
 * Scoring factors:
 * - Density of lines ending in page-like numbers
 * - Presence of title-like tokens before the number
 * - Consistency of numeric patterns (all numbers same width, spacing)
 */
export class NumericLinePatternDetector implements TocDetector {
  private readonly minPageDensity = 0.15; // At least 15% of non-empty lines end with page numbers
  private readonly minLinesWithNumbers = 3; // At least 3 lines with page-like patterns
  private readonly pageNumberPattern = /(\d{1,5})[\s.]*$/; // 1-5 digit numbers at line end
  private readonly prefixedPagePattern = /^\s*(?:p\.?\s*)?(\d{1,5})\s+[a-z]/i; // page marker at line start

  public readonly name = 'NumericLinePatternDetector';

  detect(candidate: TocCandidate): TocDetectionResult {
    const pageText = candidate.text;
    const reasons: string[] = [];

    if (!pageText || pageText.trim().length === 0) {
      return {
        detectorName: this.name,
        page: candidate,
        isCandidate: false,
        score: 0,
        reasons: ['Empty page'],
      };
    }

    const lines = pageText.split(/\n/).filter((l) => l.trim().length > 0);

    if (lines.length < this.minLinesWithNumbers) {
      return {
        detectorName: this.name,
        page: candidate,
        isCandidate: false,
        score: 0,
        reasons: [`Insufficient lines (${lines.length})`],
      };
    }

    // Analyze page number patterns in line endings and prefixed forms (e.g., "p. 12 Title...")
    const { linesWithNumbers, numberPattern } = this.analyzeLineEndings(lines);

    if (linesWithNumbers.length < this.minLinesWithNumbers) {
      return {
        detectorName: this.name,
        page: candidate,
        isCandidate: false,
        score: 0,
        reasons: [
          `Insufficient lines with page numbers (${linesWithNumbers.length} of ${lines.length})`,
        ],
      };
    }

    const density = linesWithNumbers.length / lines.length;
    const densityScore = Math.min(1, density / this.minPageDensity);

    // Score title quality (words before page number)
    const titleScore = this.scoreTitleQuality(linesWithNumbers);

    // Pattern consistency (are page numbers aligned, same width, etc?)
    const patternScore = numberPattern.consistency;

    // Combine: density is primary indicator
    const finalScore = densityScore * 0.5 + titleScore * 0.3 + patternScore * 0.2;

    if (finalScore > 0.5) {
      reasons.push(
        `${linesWithNumbers.length} of ${lines.length} lines end with page-like numbers (pattern=${numberPattern.type})`,
      );
      reasons.push(`Title quality: ${titleScore.toFixed(2)}, Pattern consistency: ${patternScore.toFixed(2)}`);
    } else {
      reasons.push(
        `Insufficient page number density (${density.toFixed(2)}) or pattern inconsistency`,
      );
    }

    return {
      detectorName: this.name,
      page: candidate,
      isCandidate: finalScore > 0.5,
      score: Math.min(1, finalScore),
      reasons,
    };
  }

  private analyzeLineEndings(
    lines: string[],
  ): {
    linesWithNumbers: string[];
    numberPattern: {
      type: string;
      consistency: number;
      example?: string;
    };
  } {
    const linesWithNumbers: string[] = [];
    const pageNumbers: number[] = [];

    for (const line of lines) {
      const endMatch = line.match(this.pageNumberPattern);
      const prefixedMatch = line.match(this.prefixedPagePattern);

      if (endMatch) {
        linesWithNumbers.push(line);
        pageNumbers.push(parseInt(endMatch[1], 10));
        continue;
      }

      if (prefixedMatch) {
        linesWithNumbers.push(line);
        pageNumbers.push(parseInt(prefixedMatch[1], 10));
      }
    }

    // Analyze number pattern consistency
    let consistency = 0;
    let patternType = 'none';

    if (pageNumbers.length > 1) {
      // Check if numbers are monotonically increasing (typical for TOC)
      let violations = 0;

      for (let i = 1; i < pageNumbers.length; i++) {
        if (pageNumbers[i] <= pageNumbers[i - 1]) {
          violations++;
        }
      }

      if (violations === 0) {
        consistency = 0.95;
        patternType = 'monotonic_increasing';
      } else if (violations <= Math.ceil(pageNumbers.length * 0.1)) {
        // Allow up to 10% violations for mostly monotonic
        consistency = 0.7;
        patternType = 'mostly_monotonic';
      } else {
        consistency = 0.3; // Non-monotonic patterns less reliable
        patternType = 'scattered';
      }

      // Check width consistency (all page numbers same digit count)
      const widths = pageNumbers.map((n) => String(n).length);
      const uniformWidth = widths.every((w) => w === widths[0]);

      if (uniformWidth && consistency > 0.5) {
        consistency = Math.min(1, consistency * 1.15); // Boost for uniform formatting
        patternType += '_uniform';
      }
    }

    return {
      linesWithNumbers,
      numberPattern: {
        type: patternType,
        consistency: Math.min(1, consistency),
        example: linesWithNumbers[0],
      },
    };
  }

  private scoreTitleQuality(linesWithNumbers: string[]): number {
    // Score based on whether lines have reasonable title-like text before the page number
    let goodTitles = 0;

    for (const line of linesWithNumbers) {
      const endMatch = line.match(this.pageNumberPattern);
      const prefixedMatch = line.match(this.prefixedPagePattern);
      let titleRegion = '';

      if (endMatch && typeof endMatch.index === 'number') {
        titleRegion = line.substring(0, endMatch.index).trim();
      } else if (prefixedMatch && typeof prefixedMatch.index === 'number') {
        titleRegion = line.substring(prefixedMatch[0].length).trim();
      } else {
        continue;
      }

      // A good title should have:
      // - At least 2 words or meaningful tokens
      // - Mix of letters (not all numbers or special chars)
      // - Reasonable length
      if (titleRegion.length >= 5) {
        const hasLetters = /[a-zA-Z]{3,}/.test(titleRegion);
        const wordCount = titleRegion.split(/\s+/).length;

        if (hasLetters && wordCount >= 1) {
          goodTitles++;
        }
      }
    }

    return Math.min(1, goodTitles / Math.max(linesWithNumbers.length, 1));
  }
}
