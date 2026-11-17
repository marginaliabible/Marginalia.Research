/**
 * Table of Contents (TOC) Chapter Extraction - Plugin Architecture
 *
 * This module provides extensible plugins for:
 * 1. Detecting TOC pages (TocDetector)
 * 2. Extracting chapter entries (TocExtractor)
 * 3. Resolving printed pages to PDF page numbers (PageResolver)
 *
 * Each plugin type can be registered and orchestrated to build a robust,
 * configurable TOC extraction pipeline.
 */

// Plugin contracts and registries
export { TocDetector, TocDetectorRegistry } from './detectorPlugin.js';
export { TocExtractor, TocExtractorRegistry } from './extractorPlugin.js';
export { PageResolver, PageResolverRegistry } from './resolverPlugin.js';
export {
  TocPolicy,
  DEFAULT_TOC_POLICY,
  computeFinalConfidence,
  scoreToReason,
} from './tocPolicy.js';
export {
  isMultiColumnTocLine,
  isMultiColumnTocPage,
  titleLooksLikeMergedColumns,
} from './multiColumnToc.js';

// Detector implementations
export { KeywordDensityDetector } from './detectors/index.js';
export { NumericLinePatternDetector } from './detectors/index.js';

// Extractor implementations
export { DotLeaderExtractor } from './extractors/index.js';
export { WhitespaceColumnExtractor } from './extractors/index.js';
export { NumberedPrefixExtractor } from './extractors/index.js';
export { PrefixedPageExtractor } from './extractors/index.js';

// Resolver implementations
export { OffsetWindowResolver } from './resolvers/index.js';
export { ConsistentOffsetResolver } from './resolvers/index.js';
export { BoundaryPageNumberResolver } from './resolvers/index.js';
export { HeadingMatchResolver } from './resolvers/index.js';
export { TwoUpLayoutResolver } from './resolvers/index.js';

// Orchestrator
export { TocChapterOrchestrator } from './orchestrator.js';

// File-/map-backed runner (Paperless + MarkupServer)
export {
  createDefaultTocOrchestrator,
  runTocFromPageTexts,
  runTocFromPageTextsDetailed,
  type DocumentChapter,
  type RunTocFromPageTextsOptions,
} from './runTocFromPageTexts.js';
