import { dedupePageHits } from "./dedupe.js";
import { getBookAliasPattern, normalizeBookName } from "./books.js";
import type { ParseCandidate, ParsedPageResult, VerseHit, VerseRef } from "./types.js";

const BOOK_PATTERN = getBookAliasPattern();
const REF_PATTERN = new RegExp(
  `\\b(${BOOK_PATTERN})\\.?\\s+(\\d{1,3}):(\\d{1,3}(?:\\s*[-,]\\s*\\d{1,3})*)`,
  "gi",
);

export function parseScriptureHits(candidate: ParseCandidate): ParsedPageResult {
  const hits: VerseHit[] = [];

  for (const match of candidate.text.matchAll(REF_PATTERN)) {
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
      });
    }
  }

  return {
    hits: dedupePageHits(hits),
  };
}

function expandVerseSpec(book: string, chapter: number, verseSpec: string): VerseRef[] {
  const output: VerseRef[] = [];
  const segments = verseSpec.split(",").map((part) => part.trim()).filter(Boolean);

  for (const segment of segments) {
    if (segment.includes("-")) {
      const [startRaw, endRaw] = segment.split("-").map((part) => part.trim());
      const start = Number.parseInt(startRaw, 10);
      const end = Number.parseInt(endRaw, 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end < start) {
        continue;
      }
      for (let verse = start; verse <= end; verse += 1) {
        output.push({ book, chapter, verse });
      }
      continue;
    }

    const verse = Number.parseInt(segment, 10);
    if (!Number.isInteger(verse) || verse <= 0) {
      continue;
    }
    output.push({ book, chapter, verse });
  }

  return output;
}
