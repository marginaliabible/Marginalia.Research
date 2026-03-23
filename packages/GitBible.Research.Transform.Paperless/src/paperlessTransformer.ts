import { buildPaperlessDocumentPageUrl } from "@gitbible/research-load-paperless";
import { parseScriptureHits } from "@gitbible/research-transform";
import type { StoredPage } from "@gitbible/research-transform";

export interface PaperlessTransformerOptions {
  paperlessPublicUrl: string;
}

export interface EnrichedVerseHit {
  book: string;
  chapter: number;
  verse: number;
  rawRef: string;
  documentId: string;
  pageNumber: number;
  title?: string;
  url: string;
}

export class PaperlessTransformer {
  private readonly baseUrl: string;

  public constructor(options: PaperlessTransformerOptions) {
    this.baseUrl = options.paperlessPublicUrl;
  }

  public transformPage(page: StoredPage, title?: string): EnrichedVerseHit[] {
    const result = parseScriptureHits({
      text: page.text,
      documentId: page.documentId,
      pageNumber: page.pageNumber,
      title,
    });

    return result.hits.map((hit) => ({
      ...hit,
      url: buildPaperlessDocumentPageUrl(this.baseUrl, hit.documentId, hit.pageNumber),
    }));
  }
}
