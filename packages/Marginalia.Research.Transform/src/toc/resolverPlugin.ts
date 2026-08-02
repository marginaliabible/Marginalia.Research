import { TocEntry, PageResolutionResult } from '../types.js';

/**
 * PageResolver: Maps printed page numbers (from TOC) to actual PDF page numbers
 * using scoring signals like title overlap, neighbor consistency, and optional printed page markers.
 */
export interface PageResolver {
  /** Unique resolver identifier (e.g., "offset-window", "two-up-layout") */
  readonly name: string;

  /**
   * Resolve a list of TOC entries (with printed pages) to actual PDF pages.
   * @param entries Entries from TOC with printed_page values
   * @param tocPdfPageNum The PDF page number where the TOC itself starts
   * @param allPages A map of page numbers to their text content (for matching signals)
   * @returns Resolution result with resolved chapters, score, and reasoning
   */
  resolve(
    entries: TocEntry[],
    tocPdfPageNum: number,
    allPages: Map<number, string>
  ): PageResolutionResult;
}

/**
 * Registry to manage and run all page resolvers.
 */
export class PageResolverRegistry {
  private resolvers: Map<string, PageResolver> = new Map();

  /**
   * Register a resolver.
   */
  register(resolver: PageResolver): void {
    if (this.resolvers.has(resolver.name)) {
      throw new Error(`Resolver '${resolver.name}' already registered`);
    }
    this.resolvers.set(resolver.name, resolver);
  }

  /**
   * Get a resolver by name.
   */
  get(name: string): PageResolver | undefined {
    return this.resolvers.get(name);
  }

  /**
   * Get all registered resolvers.
   */
  getAll(): PageResolver[] {
    return Array.from(this.resolvers.values());
  }

  /**
   * Run all resolvers on entries and return results sorted by score (descending).
   */
  resolveAll(
    entries: TocEntry[],
    tocPdfPageNum: number,
    allPages: Map<number, string>
  ): PageResolutionResult[] {
    const results = this.getAll().map(resolver =>
      resolver.resolve(entries, tocPdfPageNum, allPages)
    );
    // Sort by score descending
    return results.sort((a, b) => b.resolverScore - a.resolverScore);
  }

}
