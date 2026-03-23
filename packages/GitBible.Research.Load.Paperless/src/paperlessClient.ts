import type {
  PaperlessClientOptions,
  PaperlessDocument,
  PaperlessPageResponse,
  PaperlessTagWriteback,
} from "./types.js";

export class PaperlessClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly pageSize: number;
  private readonly search?: string;

  public constructor(options: PaperlessClientOptions) {
    this.baseUrl = stripTrailingSlash(options.baseUrl);
    this.token = options.apiToken;
    this.pageSize = options.pageSize ?? 100;
    this.search = options.search;
  }

  public async *streamDocuments(): AsyncIterable<PaperlessDocument> {
    let nextUrl: string | null = this.buildDocumentsUrl();

    while (nextUrl) {
      const page: PaperlessPageResponse = await this.fetchJson<PaperlessPageResponse>(nextUrl);
      for (const document of page.results) {
        yield document;
      }
      nextUrl = page.next;
    }
  }

  public async downloadDocument(docId: string): Promise<Uint8Array> {
    const url = `${this.baseUrl}/api/documents/${docId}/download/`;
    const response = await this.request(url, { method: "GET" }, `download paperless document ${docId}`);

    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  public async writeBackTag(docId: string, payload: PaperlessTagWriteback): Promise<void> {
    const url = `${this.baseUrl}/api/documents/${docId}/`;
    await this.request(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tags: [payload.tagId] }),
    }, `write tag ${payload.tagId} to document ${docId}`);
  }

  private buildDocumentsUrl(): string {
    const url = new URL(`${this.baseUrl}/api/documents/`);
    url.searchParams.set("page_size", String(this.pageSize));
    if (this.search) {
      url.searchParams.set("search", this.search);
    }
    return url.toString();
  }

  private buildHeaders(): HeadersInit {
    return {
      Authorization: `Token ${this.token}`,
    };
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await this.request(url, { method: "GET" }, "paperless request");

    return (await response.json()) as T;
  }

  private async request(url: string, init: RequestInit, operation: string): Promise<Response> {
    const response = await fetch(url, {
      ...init,
      headers: {
        ...this.buildHeaders(),
        ...(init.headers ?? {}),
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to ${operation}: ${response.status} ${response.statusText}`);
    }

    return response;
  }
}

function stripTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}
