export interface DocumentMeta {
  id: string;
  sourceType: string;
  title: string;
  createdAt?: string;
  tags?: string[];
  content?: string;
  originalFileName?: string;
  hash?: string;
}

export interface LoadResult {
  processed: number;
  skipped: number;
}
