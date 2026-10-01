import type { VerseHit } from "./types.js";

export function dedupePageHits(hits: VerseHit[]): VerseHit[] {
  const seen = new Set<string>();
  const output: VerseHit[] = [];

  for (const hit of hits) {
    const key = `${hit.documentId}|${hit.pageNumber}|${hit.book}|${hit.chapter}|${hit.verse}|${hit.rawRef}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(hit);
  }

  return output;
}
