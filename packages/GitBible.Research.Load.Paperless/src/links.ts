export function buildPaperlessDocumentPageUrl(
  baseUrl: string,
  documentId: string,
  pageNumber: number,
): string {
  const cleanBaseUrl = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return `${cleanBaseUrl}/api/documents/${documentId}/preview/#page=${pageNumber}`;
}
