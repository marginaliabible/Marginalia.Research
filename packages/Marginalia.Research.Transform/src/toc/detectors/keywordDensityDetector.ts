import type { TocDetector, TocDetectionResult } from '../detectorPlugin.js';
import type { TocCandidate } from '../../types.js';

/**
 * KeywordDensityDetector identifies TOC pages using:
 * 1. Presence of common TOC keywords (Contents, Table of Contents, Chapter, Part, Appendix, Index)
 * 2. Line structure indicative of TOC format:
 *    - Multiple lines with text + whitespace + potential page numbers
 *    - Average line length patterns typical of TOC entries
 * 3. Keyword density ratio (keywords vs total content)
 */
export class KeywordDensityDetector implements TocDetector {
  private readonly tocKeywords = [
    'contents',
    'table of contents',
    'toc',
    'chapter',
    'part',
    'section',
    'appendix',
    'index',
    'chapitre', // French
    'índice', // Spanish/Portuguese
    'inhaltsverzeichnis', // German
  ];

  private readonly minTocKeywordDensity = 0.02; // At least 2% of word count should be TOC keywords
  private readonly minLinesWithStructure = 3; // At least 3 lines that look like TOC entries

  public readonly name = 'KeywordDensityDetector';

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

    if (lines.length < this.minLinesWithStructure) {
      return {
        detectorName: this.name,
        page: candidate,
        isCandidate: false,
        score: 0,
        reasons: [`Insufficient line count (${lines.length} lines)`],
      };
    }

    // Score 1: Keyword presence and density
    const { score: keywordScore, debug: keywordDebug } = this.scoreKeywordDensity(
      pageText,
      lines,
    );

    // Score 2: Line structure (title + page-like pattern)
    const { score: structureScore, debug: structureDebug } = this.scoreLineStructure(lines);

    // Combined score with heavier weight on keyword match
    const finalScore = keywordScore * 0.6 + structureScore * 0.4;

    if (finalScore > 0.5) {
      reasons.push(`TOC keywords detected (${keywordDebug})`);
      reasons.push(`Line structure matches (${structureDebug})`);
    } else {
      reasons.push(`Insufficient TOC indicators (keyword=${keywordScore.toFixed(2)}, structure=${structureScore.toFixed(2)})`);
    }

    return {
      detectorName: this.name,
      page: candidate,
      isCandidate: finalScore > 0.5,
      score: Math.min(1, finalScore),
      reasons,
    };
  }

  private scoreKeywordDensity(
    pageText: string,
    lines: string[],
  ): {
    score: number;
    debug: string;
  } {
    // Check for explicit TOC header in first few lines
    const headerLines = lines.slice(0, Math.min(3, lines.length)).join(' ').toLowerCase();
    const hasExplicitTocHeader = this.tocKeywords.some((kw) => headerLines.includes(kw));

    if (hasExplicitTocHeader) {
      return {
        score: 0.9, // Strong signal if explicit "Table of Contents" or equivalent
        debug: 'explicit TOC header found',
      };
    }

    // Word-based keyword density in full page
    const words = pageText.toLowerCase().split(/\s+/);
    const keywordMatches = words.filter((word) =>
      this.tocKeywords.some((keyword) => {
        // Match whole keywords or as part of compound words
        return word.includes(keyword.replace(/\s+/g, ''));
      }),
    ).length;

    const density = keywordMatches / Math.max(words.length, 1);
    const score = Math.min(1, density / this.minTocKeywordDensity);

    return {
      score,
      debug: `density=${density.toFixed(3)}, matches=${keywordMatches}`,
    };
  }

  private scoreLineStructure(
    lines: string[],
  ): {
    score: number;
    debug: string;
  } {
    // Count lines that match typical TOC structure:
    // - Title-like text followed by whitespace and/or page numbers
    // - Reasonable length (not too short, not full-width)
    const structuredLines = lines.filter((line) => {
      const trimmed = line.trim();
      if (trimmed.length < 5) return false; // Too short

      // Look for patterns: text followed by page-like numbers
      // E.g., "Chapter 1: Introduction    12" or "Introduction........................112"
      const hasTrailingNumber = /\s+\d{1,4}[.\s]*$/.test(trimmed);
      const hasDotLeaders = /\.{3,}/.test(trimmed);
      const hasMultipleSpaces = /\s{2,}/.test(trimmed);

      return hasTrailingNumber || hasDotLeaders || hasMultipleSpaces;
    });

    const ratio = structuredLines.length / lines.length;
    const score = Math.min(1, ratio / 0.3); // If 30%+ of lines match structure, score well

    return {
      score,
      debug: `${structuredLines.length} of ${lines.length} lines match structure`,
    };
  }
}
