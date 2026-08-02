import { Agent, request as undiciRequest } from "undici";
import type {
  PaperlessClientOptions,
  PaperlessDocument,
  PaperlessPageResponse,
  PaperlessTagsPageResponse,
  PaperlessTagWriteback,
} from "./types.js";

export class PaperlessClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly pageSize: number;
  private readonly downloadAgent: Agent;
  private tagNameById: Map<number, string> | undefined;

  public constructor(options: PaperlessClientOptions) {
    this.baseUrl = stripTrailingSlash(options.baseUrl);
    this.token = options.apiToken;
    this.pageSize = options.pageSize ?? 100;
    const timeoutMs = options.downloadTimeoutMs ?? 0;
    this.downloadAgent = new Agent({ headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
  }

  public async *streamDocuments(options?: { searchQuery?: string; searchTags?: string[]; searchExcludeTags?: string[] }): AsyncIterable<PaperlessDocument> {
    const tagIds = options?.searchTags?.length ? await this.resolveTagIds(options.searchTags) : [];
    const excludeTagIds = options?.searchExcludeTags?.length ? await this.resolveTagIds(options.searchExcludeTags) : [];
    let nextUrl: string | null = this.buildDocumentsUrl(options?.searchQuery, tagIds, excludeTagIds);

    while (nextUrl) {
      const page: PaperlessPageResponse = await this.fetchJson<PaperlessPageResponse>(nextUrl);
      for (const document of page.results) {
        yield document;
      }
      nextUrl = page.next;
    }
  }

  public async resolveTagNames(tagIds: number[]): Promise<string[]> {
    if (tagIds.length === 0) {
      return [];
    }

    await this.ensureTagNameCache();
    const names: string[] = [];

    for (const id of tagIds) {
      const name = this.tagNameById?.get(id);
      if (name) {
        names.push(name);
      }
    }

    return names;
  }

  private async resolveTagIds(tagNames: string[]): Promise<number[]> {
    const ids: number[] = [];
    for (const name of tagNames) {
      const url = new URL(`${this.baseUrl}/api/tags/`);
      url.searchParams.set("name__iexact", name);
      const page = await this.fetchJson<PaperlessTagsPageResponse>(url.toString());
      const match = page.results[0];
      if (!match) {
        throw new Error(`Tag not found: ${name}`);
      }
      ids.push(match.id);
    }
    return ids;
  }

  private async ensureTagNameCache(): Promise<void> {
    if (this.tagNameById) {
      return;
    }

    const tagNameById = new Map<number, string>();
    let nextUrl: string | null = `${this.baseUrl}/api/tags/?page_size=${this.pageSize}`;

    while (nextUrl) {
      const page: PaperlessTagsPageResponse = await this.fetchJson<PaperlessTagsPageResponse>(nextUrl);
      for (const tag of page.results) {
        tagNameById.set(tag.id, tag.name);
      }
      nextUrl = page.next;
    }

    this.tagNameById = tagNameById;
  }

  public async downloadDocument(docId: string): Promise<Uint8Array> {
    const url = `${this.baseUrl}/api/documents/${docId}/download/`;
    const { statusCode, body } = await undiciRequest(url, {
      method: "GET",
      headers: this.buildHeaders() as Record<string, string>,
      dispatcher: this.downloadAgent,
    });

    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`Failed to download paperless document ${docId}: ${statusCode}`);
    }

    const buffer = await body.arrayBuffer();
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

  private buildDocumentsUrl(query?: string, tagIds?: number[], excludeTagIds?: number[]): string {
    const url = new URL(`${this.baseUrl}/api/documents/`);
    url.searchParams.set("page_size", String(this.pageSize));
    if (query) {
      url.searchParams.set("query", query);
    }
    if (tagIds?.length) {
      url.searchParams.set("tags__id__all", tagIds.join(","));
    }
    if (excludeTagIds?.length) {
      url.searchParams.set("tags__id__none", excludeTagIds.join(","));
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
