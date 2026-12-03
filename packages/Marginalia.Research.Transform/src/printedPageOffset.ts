import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Detect a constant printed→PDF page offset from folio numbers in page text.
 *
 * Strategy:
 * 1. Harvest folio-shaped numbers from the first/last lines of each page
 * 2. Keep only candidates within ±folioWindow of the PDF page index
 * 3. Seed offsets from the middle of the document
 * 4. Score each offset by the longest gap-tolerant run of matches
 *    (up to maxGap consecutive pages may lack a matching folio)
 */
export interface PrintedPageOffsetOptions {
  /** Max |printed − pdfPage| accepted as a folio candidate (default 20). */
  folioWindow?: number;
  /** Minimum matching pages in one gap-tolerant run (default 5). */
  minSupport?: number;
  /**
   * Consecutive pages without a match before a run breaks (default 2).
   * A value of 2 covers verso/recto headers that OCR only catches on every other page.
   */
  maxGap?: number;
  /** Lines taken from the start and end of each page (default 4). */
  boundaryLineCount?: number;
}

export interface PrintedPageOffsetSample {
  pdfPage: number;
  printedPage: number;
}

export interface PrintedPageOffsetResult {
  /** pdfPage = printedPage + offset */
  offset: number;
  /** Matching pages in the best gap-tolerant run. */
  support: number;
  /** Total pages across the document that matched this offset. */
  matchCount: number;
  /** 0..1 confidence from run length and mid-document agreement. */
  confidence: number;
  samples: PrintedPageOffsetSample[];
}

interface OffsetScore {
  offset: number;
  support: number;
  matchCount: number;
  midHit: boolean;
  samples: PrintedPageOffsetSample[];
}

const DEFAULT_FOLIO_WINDOW = 20;
const DEFAULT_MIN_SUPPORT = 5;
const DEFAULT_MAX_GAP = 2;
const DEFAULT_BOUNDARY_LINES = 4;

/**
 * Detect printedPageOffset from a pdfPage → text map (e.g. loaded from page*.txt).
 * Returns null when no offset clears the consistency threshold.
 */
export function detectPrintedPageOffset(
  pagesByNumber: Map<number, string> | ReadonlyMap<number, string>,
  options?: PrintedPageOffsetOptions,
): PrintedPageOffsetResult | null {
  const folioWindow = options?.folioWindow ?? DEFAULT_FOLIO_WINDOW;
  const minSupport = options?.minSupport ?? DEFAULT_MIN_SUPPORT;
  const maxGap = options?.maxGap ?? DEFAULT_MAX_GAP;
  const boundaryLineCount = options?.boundaryLineCount ?? DEFAULT_BOUNDARY_LINES;

  const pageNums = [...pagesByNumber.keys()]
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => a - b);

  if (pageNums.length < minSupport) {
    return null;
  }

  const candidates = new Map<number, number[]>();
  for (const pdfPage of pageNums) {
    const folios = extractBoundaryFolios(
      pagesByNumber.get(pdfPage) ?? "",
      pdfPage,
      folioWindow,
      boundaryLineCount,
    );
    if (folios.length > 0) {
      candidates.set(pdfPage, folios);
    }
  }

  if (candidates.size < minSupport) {
    return null;
  }

  const midPage = pageNums[Math.floor(pageNums.length / 2)]!;
  const seedOffsets = collectSeedOffsets(pageNums, candidates, midPage);
  const offsetsToScore =
    seedOffsets.length > 0 ? seedOffsets : collectAllOffsets(candidates);

  let best: OffsetScore | null = null;
  for (const offset of offsetsToScore) {
    const scored = scoreOffset(pageNums, candidates, offset, midPage, maxGap);
    if (scored.support < minSupport) {
      continue;
    }
    if (!best || compareScores(scored, best) > 0) {
      best = scored;
    }
  }

  if (!best) {
    return null;
  }

  const confidence = Math.min(
    1,
    best.support / Math.max(minSupport * 2, 10) * 0.7 +
      (best.midHit ? 0.2 : 0) +
      Math.min(0.1, best.matchCount / Math.max(pageNums.length, 1)),
  );

  return {
    offset: best.offset,
    support: best.support,
    matchCount: best.matchCount,
    confidence,
    samples: best.samples,
  };
}

/**
 * Load page{n}.txt files from a directory into a pdfPage → text map.
 */
export async function loadPageTextsFromDir(dir: string): Promise<Map<number, string>> {
  const pages = new Map<number, string>();
  const names = await readdir(dir);
  for (const name of names) {
    const match = /^page(\d+)\.txt$/i.exec(name);
    if (!match) {
      continue;
    }
    const pageNumber = Number(match[1]);
    if (!Number.isFinite(pageNumber) || pageNumber < 1) {
      continue;
    }
    try {
      pages.set(pageNumber, await readFile(join(dir, name), "utf8"));
    } catch {
      // Skip unreadable pages; detection can still succeed from neighbors.
    }
  }
  return pages;
}

/**
 * Convenience: load page*.txt from a directory and detect the offset.
 */
export async function detectPrintedPageOffsetFromDir(
  dir: string,
  options?: PrintedPageOffsetOptions,
): Promise<PrintedPageOffsetResult | null> {
  const pages = await loadPageTextsFromDir(dir);
  return detectPrintedPageOffset(pages, options);
}

/**
 * Folio-shaped integers from the first/last lines of a page, within ±window of pdfPage.
 */
export function extractBoundaryFolios(
  pageText: string,
  pdfPage: number,
  folioWindow: number = DEFAULT_FOLIO_WINDOW,
  boundaryLineCount: number = DEFAULT_BOUNDARY_LINES,
): number[] {
  if (!pageText) {
    return [];
  }

  const lines = pageText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return [];
  }

  const boundaryLines = [
    ...lines.slice(0, boundaryLineCount),
    ...lines.slice(Math.max(0, lines.length - boundaryLineCount)),
  ];

  const minPrinted = Math.max(1, pdfPage - folioWindow);
  const maxPrinted = pdfPage + folioWindow;
  const found = new Set<number>();

  for (const line of boundaryLines) {
    for (const printed of foliosFromBoundaryLine(line)) {
      if (printed >= minPrinted && printed <= maxPrinted) {
        found.add(printed);
      }
    }
  }

  return [...found].sort((a, b) => a - b);
}

function foliosFromBoundaryLine(line: string): number[] {
  const compact = line.replace(/\s+/g, " ").trim();
  if (!compact) {
    return [];
  }

  const patterns: RegExp[] = [
    /^(?:p\.?\s*)?(\d{1,4})$/i,
    /^(\d{1,4})\s*\/\s*[\w\s'".,:;()\-/]+$/i,
    /^[\w\s'".,:;()\-/]+\s*\/\s*(?:p\.?\s*)?(\d{1,4})$/i,
    /^(?:p\.?\s*)?(\d{1,4})\s*[\-–—:]\s*[\w\s'".,:;()/]+$/i,
    /^[\w\s'".,:;()/]+\s*[\-–—:]\s*(?:p\.?\s*)?(\d{1,4})$/i,
    // Running headers: folio on the left ("58 LIVING THE WORD") or right ("LIVING THE WORD 61")
    /^(?:p\.?\s*)?(\d{1,4})\s+(?=.*[A-Za-z].*[A-Za-z])[\w\s'".,:;()\-/]+$/i,
    /^(?=.*[A-Za-z].*[A-Za-z])[\w\s'".,:;()\-/]+?\s+(\d{1,4})$/,
  ];

  const values: number[] = [];
  for (const pattern of patterns) {
    const match = pattern.exec(compact);
    if (!match) {
      continue;
    }
    const printed = Number(match[1]);
    if (Number.isFinite(printed) && printed >= 1) {
      values.push(printed);
    }
  }
  return values;
}

function collectSeedOffsets(
  pageNums: number[],
  candidates: Map<number, number[]>,
  midPage: number,
): number[] {
  const midIndex = pageNums.indexOf(midPage);
  const offsets = new Set<number>();

  // Walk outward from the middle until we have seed offsets.
  for (let radius = 0; radius < pageNums.length && offsets.size === 0; radius += 1) {
    const indexes = radius === 0
      ? [midIndex]
      : [midIndex - radius, midIndex + radius];

    for (const index of indexes) {
      if (index < 0 || index >= pageNums.length) {
        continue;
      }
      const pdfPage = pageNums[index]!;
      const folios = candidates.get(pdfPage);
      if (!folios) {
        continue;
      }
      for (const printed of folios) {
        offsets.add(pdfPage - printed);
      }
    }
  }

  return [...offsets].sort((a, b) => a - b);
}

function collectAllOffsets(candidates: Map<number, number[]>): number[] {
  const offsets = new Set<number>();
  for (const [pdfPage, folios] of candidates) {
    for (const printed of folios) {
      offsets.add(pdfPage - printed);
    }
  }
  return [...offsets].sort((a, b) => a - b);
}

function scoreOffset(
  pageNums: number[],
  candidates: Map<number, number[]>,
  offset: number,
  midPage: number,
  maxGap: number,
): OffsetScore {
  let matchCount = 0;
  let gap = 0;
  let runSupport = 0;
  let bestSupport = 0;
  let bestSamples: PrintedPageOffsetSample[] = [];
  let runSamples: PrintedPageOffsetSample[] = [];
  let midHit = false;

  for (const pdfPage of pageNums) {
    const expected = pdfPage - offset;
    if (expected < 1) {
      gap += 1;
      if (gap > maxGap) {
        if (runSupport > bestSupport) {
          bestSupport = runSupport;
          bestSamples = runSamples;
        }
        runSupport = 0;
        runSamples = [];
        gap = 0;
      }
      continue;
    }

    const folios = candidates.get(pdfPage);
    if (folios?.includes(expected)) {
      matchCount += 1;
      runSupport += 1;
      gap = 0;
      const sample = { pdfPage, printedPage: expected };
      runSamples.push(sample);
      if (pdfPage === midPage) {
        midHit = true;
      }
      continue;
    }

    gap += 1;
    if (gap > maxGap) {
      if (runSupport > bestSupport) {
        bestSupport = runSupport;
        bestSamples = runSamples;
      }
      runSupport = 0;
      runSamples = [];
      gap = 0;
    }
  }

  if (runSupport > bestSupport) {
    bestSupport = runSupport;
    bestSamples = runSamples;
  }

  return {
    offset,
    support: bestSupport,
    matchCount,
    midHit,
    samples: bestSamples,
  };
}

function compareScores(left: OffsetScore, right: OffsetScore): number {
  if (left.support !== right.support) {
    return left.support - right.support;
  }
  if (left.midHit !== right.midHit) {
    return left.midHit ? 1 : -1;
  }
  if (left.matchCount !== right.matchCount) {
    return left.matchCount - right.matchCount;
  }
  // Prefer smaller absolute offsets when everything else ties (less front matter).
  return Math.abs(right.offset) - Math.abs(left.offset);
}
