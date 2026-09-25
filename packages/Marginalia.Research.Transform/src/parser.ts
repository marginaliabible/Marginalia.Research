import { dedupePageHits } from "./dedupe.js";
import { getBookAliasPattern, normalizeBookName } from "./books.js";
import { findOcrTolerantMatches, type TextSpan } from "./ocrTolerant.js";
import { expandVerseSpec } from "./verseSpec.js";
import type { ParseCandidate, ParsedPageResult, VerseHit } from "./types.js";

const BOOK_PATTERN = getBookAliasPattern();
const REF_PATTERN = new RegExp(
  `\\b(${BOOK_PATTERN})\\.?\\s+(\\d{1,3}):(\\d{1,3}(?:\\s*[-,]\\s*\\d{1,3})*)`,
  "gi",
);

export function parseScriptureHits(candidate: ParseCandidate): ParsedPageResult {
  const hits: VerseHit[] = [];
  const exactSpans: TextSpan[] = [];

  for (const match of candidate.text.matchAll(REF_PATTERN)) {
    exactSpans.push({ start: match.index, end: match.index + match[0].length });

    const rawBook = match[1] ?? "";
    const chapterRaw = match[2] ?? "";
    const verseSpec = match[3] ?? "";
    const chapter = Number.parseInt(chapterRaw, 10);

    if (!Number.isInteger(chapter) || chapter <= 0) {
      continue;
    }

    const book = normalizeBookName(rawBook);
    if (!book) {
      continue;
    }

    const refs = expandVerseSpec(book, chapter, verseSpec);
    const rawRef = `${rawBook} ${chapterRaw}:${verseSpec}`.replace(/\s+/g, " ").trim();

    for (const ref of refs) {
      hits.push({
        ...ref,
        rawRef,
        documentId: candidate.documentId,
        pageNumber: candidate.pageNumber,
        title: candidate.title,
        matchKind: "exact",
      });
    }
  }

  for (const match of findOcrTolerantMatches(candidate.text, exactSpans)) {
    for (const ref of match.refs) {
      hits.push({
        ...ref,
        rawRef: match.rawRef,
        documentId: candidate.documentId,
        pageNumber: candidate.pageNumber,
        title: candidate.title,
        matchKind: "ocr-tolerant",
      });
    }
  }

  return {
    hits: dedupePageHits(hits),
  };
}
