/**
 * TOC extraction policy: thresholds, scoring rules, and aggregation logic.
 */
export interface TocPolicy {
  /** Detector score must be >= this to accept TOC page candidate (0..1) */
  detectionThreshold: number;

  /** Extractor score must be >= this to accept extraction result (0..1) */
  extractionThreshold: number;

  /** Resolver score must be >= this to accept page resolution (0..1) */
  resolutionThreshold: number;

  /** Final combined score must be >= this to export chapters (0..1) */
  finalThreshold: number;

  /** Minimum number of entries extracted to consider a valid TOC */
  minEntries: number;

  /** Weight applied to consensus evidence when boosting final score (0..1) */
  consensusWeight: number;

  /** If true, try to capture and store roman numeral page numbers. Otherwise ignore. */
  enableRomanNumerals: boolean;

  /** Tolerance (in pages) when comparing chapter page numbers for monotonicity checks */
  pageToleranceDelta: number;

  /** Min numeric page density: at least this fraction of entries must have numeric pages */
  minNumericPageDensity: number;

  /** String similarity threshold for consensus matching (0..1) */
  titleSimilarityThreshold: number;
}

/**
 * Default conservative policy for TOC extraction.
 */
export const DEFAULT_TOC_POLICY: TocPolicy = {
  detectionThreshold: 0.7,
  extractionThreshold: 0.65,
  resolutionThreshold: 0.6,
  finalThreshold: 0.7,
  minEntries: 5,
  consensusWeight: 0.15,
  enableRomanNumerals: true,
  pageToleranceDelta: 2,
  minNumericPageDensity: 0.8, // At least 80% must have numeric pages
  titleSimilarityThreshold: 0.8,
};

/**
 * Compute final confidence score incorporating consensus evidence.
 * @param scores Object with detectionScore, extractionScore, resolutionScore
 * @param consensus Object with agreeingExtractors array and agreementScore
 * @param policy Optional policy for consensus weight (uses default if not provided)
 * @returns Final confidence score (0..1)
 */
export function computeFinalConfidence(
  scores: {
    detectionScore: number;
    extractionScore: number;
    resolutionScore: number;
  },
  consensus: {
    agreeingExtractors: string[];
    agreementScore: number;
    disagreementReason?: string;
  },
  policy?: TocPolicy
): number {
  const policyToUse = policy || DEFAULT_TOC_POLICY;

  // Base score: average of detection, extraction, resolution
  const baseScore = (scores.detectionScore + scores.extractionScore + scores.resolutionScore) / 3;

  // Consensus boost: if extractors agreed, increase confidence
  const consensusBoost = consensus.agreementScore * policyToUse.consensusWeight;

  return Math.min(1.0, baseScore + consensusBoost);
}

/**
 * Interpret a final confidence score for human-readable reasoning.
 */
export function scoreToReason(score: number): string {
  if (score >= 0.9) return 'high confidence';
  if (score >= 0.8) return 'good confidence';
  if (score >= 0.7) return 'acceptable confidence';
  if (score >= 0.6) return 'moderate confidence';
  if (score >= 0.5) return 'low confidence';
  return 'very low confidence';
}
