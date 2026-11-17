import type { ChapterForExport, TocCandidate } from '../types.js';
import { TocChapterOrchestrator } from './orchestrator.js';
import { DEFAULT_TOC_POLICY, type TocPolicy } from './tocPolicy.js';
import { KeywordDensityDetector, NumericLinePatternDetector } from './detectors/index.js';
import {
  DotLeaderExtractor,
  WhitespaceColumnExtractor,
  NumberedPrefixExtractor,
  PrefixedPageExtractor,
} from './extractors/index.js';
import {
  HeadingMatchResolver,
  BoundaryPageNumberResolver,
  OffsetWindowResolver,
  TwoUpLayoutResolver,
  ConsistentOffsetResolver,
} from './resolvers/index.js';

/** Lean chapter shape written to documents.json / chapters.json. */
export interface DocumentChapter {
  title: string;
  page: number;
}

export interface RunTocFromPageTextsOptions {
  documentId?: string;
  /** Only scan pages with pageNumber <= this for TOC candidates (default 20). */
  tocPageScanLimit?: number;
  policy?: TocPolicy;
}

/**
 * Wire the same detectors/extractors/resolvers Paperless and MarkupServer use.
 */
export function createDefaultTocOrchestrator(policy: TocPolicy = DEFAULT_TOC_POLICY): TocChapterOrchestrator {
  const orchestrator = new TocChapterOrchestrator(policy);
  orchestrator.registerDetector(new KeywordDensityDetector());
  orchestrator.registerDetector(new NumericLinePatternDetector());
  orchestrator.registerExtractor(new DotLeaderExtractor());
  orchestrator.registerExtractor(new WhitespaceColumnExtractor());
  orchestrator.registerExtractor(new NumberedPrefixExtractor());
  orchestrator.registerExtractor(new PrefixedPageExtractor());
  orchestrator.registerResolver(new HeadingMatchResolver());
  orchestrator.registerResolver(new BoundaryPageNumberResolver());
  orchestrator.registerResolver(new OffsetWindowResolver());
  orchestrator.registerResolver(new TwoUpLayoutResolver());
  orchestrator.registerResolver(new ConsistentOffsetResolver());
  return orchestrator;
}

/**
 * Run TOC extraction over a pageNumber → text map (no SQLite required).
 * Returns lean chapters for export, or [] when thresholds reject the TOC.
 */
export async function runTocFromPageTexts(
  pagesByNumber: Map<number, string> | ReadonlyMap<number, string>,
  options?: RunTocFromPageTextsOptions,
): Promise<DocumentChapter[]> {
  const detailed = await runTocFromPageTextsDetailed(pagesByNumber, options);
  return detailed.map((chapter) => ({
    title: chapter.title,
    page: chapter.resolvedPageNum ?? chapter.printedPage,
  }));
}

/**
 * Same as runTocFromPageTexts, but returns full ChapterForExport rows for SQLite persistence.
 */
export async function runTocFromPageTextsDetailed(
  pagesByNumber: Map<number, string> | ReadonlyMap<number, string>,
  options?: RunTocFromPageTextsOptions,
): Promise<ChapterForExport[]> {
  const documentId = options?.documentId?.trim() || 'document';
  const tocPageScanLimit = options?.tocPageScanLimit ?? 20;
  const policy = options?.policy ?? DEFAULT_TOC_POLICY;

  const sortedPages = [...pagesByNumber.entries()]
    .map(([pageNumber, text]) => ({ pageNumber, text: text ?? '' }))
    .sort((left, right) => left.pageNumber - right.pageNumber);

  if (sortedPages.length === 0) {
    return [];
  }

  const scanPages = sortedPages.filter((page) => page.pageNumber <= tocPageScanLimit);
  const candidates = buildTocCandidates(documentId, scanPages);
  const allPages = new Map(sortedPages.map((page) => [page.pageNumber, page.text]));

  const orchestrator = createDefaultTocOrchestrator(policy);
  const chapters = await orchestrator.process(documentId, candidates, allPages);
  return chapters ?? [];
}

function buildTocCandidates(
  documentId: string,
  documentPages: Array<{ pageNumber: number; text: string }>,
): TocCandidate[] {
  const candidates: TocCandidate[] = [];

  for (let index = 0; index < documentPages.length; index += 1) {
    const current = documentPages[index];
    let text = current.text;

    // Merge up to two continuation pages to preserve long/multi-page TOCs.
    let continuationCount = 0;
    let probeIndex = index + 1;
    while (probeIndex < documentPages.length && continuationCount < 2) {
      const next = documentPages[probeIndex];
      if (!isLikelyTocContinuation(text, next.text)) {
        break;
      }

      text = `${text}\n${next.text}`;
      continuationCount += 1;
      probeIndex += 1;
    }

    candidates.push({
      pageId: current.pageNumber,
      pageNumber: current.pageNumber,
      documentId,
      text,
    });
  }

  return candidates;
}

function isLikelyTocContinuation(currentText: string, nextText: string): boolean {
  const currentHasTocSignal = /\b(contents|table of contents|section|appendix|chapter|part)\b/i.test(currentText);
  const nextHasTocSignal = /\b(contents|table of contents|section|appendix|chapter|part)\b/i.test(nextText);
  const currentLikelyLines = countLikelyTocLines(currentText);
  const nextLikelyLines = countLikelyTocLines(nextText);

  if ((currentHasTocSignal || currentLikelyLines >= 3) && (nextHasTocSignal || nextLikelyLines >= 3)) {
    return true;
  }

  return (currentHasTocSignal || currentLikelyLines >= 4) && nextLikelyLines >= 2;
}

function countLikelyTocLines(text: string): number {
  return text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      if (/\.{2,}\s*(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line)) return true;
      if (/\s{2,}(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line) && /[a-z]/i.test(line)) return true;
      if (/^[ivxlcdm\d.)\-:]+\s+.+\s+(?:p\.?\s*)?\d{1,5}[\s.]*$/i.test(line)) return true;
      return false;
    })
    .length;
}
