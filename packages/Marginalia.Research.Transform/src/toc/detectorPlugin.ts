import { TocCandidate, TocDetectionResult } from '../types.js';

export type { TocDetectionResult } from '../types.js';

/**
 * TocDetector: Identifies pages that are likely table of contents pages.
 * Multiple detectors can run in parallel; their results are scored and ranked.
 */
export interface TocDetector {
  /** Unique detector identifier (e.g., "keyword-density", "numeric-line-pattern") */
  readonly name: string;

  /**
   * Detect if a page is a potential TOC page.
   * @param candidate Page to analyze
   * @returns Detection result with score and reasoning
   */
  detect(candidate: TocCandidate): TocDetectionResult;
}

/**
 * Registry to manage and run all TOC detectors.
 */
export class TocDetectorRegistry {
  private detectors: Map<string, TocDetector> = new Map();

  /**
   * Register a detector.
   */
  register(detector: TocDetector): void {
    if (this.detectors.has(detector.name)) {
      throw new Error(`Detector '${detector.name}' already registered`);
    }
    this.detectors.set(detector.name, detector);
  }

  /**
   * Get a detector by name.
   */
  get(name: string): TocDetector | undefined {
    return this.detectors.get(name);
  }

  /**
   * Get all registered detectors.
   */
  getAll(): TocDetector[] {
    return Array.from(this.detectors.values());
  }

  /**
   * Run all detectors on a candidate and return results sorted by score (descending).
   */
  detectAll(candidate: TocCandidate): TocDetectionResult[] {
    const results = this.getAll().map(detector => detector.detect(candidate));
    // Sort by score descending
    return results.sort((a, b) => b.score - a.score);
  }

  /**
   * Find the best detection result (lowest false-positive risk).
   * Only returns results where the detector is confident (isCandidate=true).
   */
  findBest(candidate: TocCandidate): TocDetectionResult | null {
    const results = this.detectAll(candidate);
    for (const result of results) {
      if (result.isCandidate) {
        return result;
      }
    }
    return null;
  }
}
