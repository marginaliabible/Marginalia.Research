import { dedupePageHits } from "./dedupe.js";
import { followsBookNumber, getBookAliasPattern, normalizeBookName, splitBookNumber } from "./books.js";
import { findOcrTolerantMatches, type TextSpan } from "./ocrTolerant.js";
import { expandVerseSpec } from "./verseSpec.js";
import { getChapterCount, isValidRef } from "./versification.js";
import type { ParseCandidate, ParsedPageResult, VerseHit, VerseRef } from "./types.js";

const BOOK_PATTERN = getBookAliasPattern();
// A list item never starts a new numbered book: `Rom 3:23, 1 John 1:9` is not Romans 3:1.
const VERSE_LIST = `\\d{1,3}(?:\\s*[-,]\\s*(?!(?:${BOOK_PATTERN})\\b)\\d{1,3})*`;
const REF_PATTERN = new RegExp(`\\b(${BOOK_PATTERN})\\.?\\s+(\\d{1,3}):(${VERSE_LIST})`, "gi");

// Two-letter aliases (`pm`, `ju`, `ob`) are too common in prose to stand before a bare number.
const SINGLE_CHAPTER_BOOK_PATTERN = getBookAliasPattern(
  (alias, bookCode) => getChapterCount(bookCode) === 1 && !/^[a-z]{2}$/.test(alias),
);
/** `Jude 3`, `3 John 2:` (a heading, verse number on the next line): verse-only notation for one-chapter books. */
const VERSE_ONLY_REF_PATTERN = new RegExp(
  `\\b(${SINGLE_CHAPTER_BOOK_PATTERN})\\.?\\s+(${VERSE_LIST})(?!\\d|[ \\t]*:[ \\t]*\\d)`,
  "gi",
);

/**
 * Text that must never yield a reference, because it reads as one (often only after OCR correction)
 * but almost always means something else, e.g. a `Rev. Bill Greene` byline read as Revelation 8:11.
 * Patterns must use the `g` flag.
 */
const NON_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\bRev[.,]?\s*Bill/gi,
];

export function parseScriptureHits(candidate: ParseCandidate): ParsedPageResult {
  const hits: VerseHit[] = [];
  const blockedSpans = findNonReferenceSpans(candidate.text);
  const exactSpans: TextSpan[] = [];

  const pushHits = (refs: VerseRef[], rawRef: string, matchKind: VerseHit["matchKind"]) => {
    for (const ref of refs) {
      hits.push({
        ...ref,
        rawRef,
        documentId: candidate.documentId,
        pageNumber: candidate.pageNumber,
        title: candidate.title,
        matchKind,
      });
    }
  };

  for (const match of candidate.text.matchAll(REF_PATTERN)) {
    const span = { start: match.index, end: match.index + match[0].length };
    if (overlapsAny(span, blockedSpans)) {
      continue;
    }

    const rawBook = match[1] ?? "";
    const book = normalizeBookName(rawBook);
    if (book && followsBookNumber(candidate.text, match.index, book, rawBook)) {
      continue;
    }
    exactSpans.push(span);

    const chapterRaw = match[2] ?? "";
    const verseSpec = match[3] ?? "";
    const chapter = Number.parseInt(chapterRaw, 10);

    if (!Number.isInteger(chapter) || chapter <= 0) {
      continue;
    }

    if (!book) {
      continue;
    }

    const refs = expandVerseSpec(book, chapter, verseSpec).filter(exists);
    if (refs.length > 0) {
      pushHits(refs, match[0].replace(/\s+/g, " ").trim(), "exact");
      continue;
    }

    // `3 John 13:1` after a page number 3: a numbered book without that verse falls back to `John 13:1`.
    const unnumbered = splitBookNumber(rawBook);
    if (unnumbered) {
      pushHits(
        expandVerseSpec(unnumbered.book, chapter, verseSpec).filter(exists),
        match[0].slice(unnumbered.offset).replace(/\s+/g, " ").trim(),
        "exact",
      );
    }
  }

  const referenceSpans = [...exactSpans];
  for (const match of candidate.text.matchAll(VERSE_ONLY_REF_PATTERN)) {
    const span = { start: match.index, end: match.index + match[0].length };
    if (overlapsAny(span, referenceSpans) || overlapsAny(span, blockedSpans)) {
      continue;
    }

    const rawBook = match[1] ?? "";
    const verseSpec = match[2] ?? "";
    const book = normalizeBookName(rawBook);
    // A number the book's one chapter can hold (`Jude 1`) names the chapter, and shards have no chapter-only refs.
    if (!book || Number.parseInt(verseSpec, 10) <= getChapterCount(book)) {
      continue;
    }
    const refs = expandVerseSpec(book, 1, verseSpec).filter(exists);
    if (refs.length === 0) {
      continue;
    }
    if (followsBookNumber(candidate.text, match.index, book, rawBook)) {
      continue;
    }
    exactSpans.push(span);

    pushHits(refs, match[0].replace(/\s+/g, " ").trim(), "exact");
  }

  for (const match of findOcrTolerantMatches(candidate.text, [...exactSpans, ...blockedSpans])) {
    pushHits(match.refs, match.rawRef, "ocr-tolerant");
  }

  return {
    hits: dedupePageHits(hits),
  };
}

function findNonReferenceSpans(text: string): TextSpan[] {
  return NON_REFERENCE_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length })),
  );
}

function exists(ref: VerseRef): boolean {
  return isValidRef(ref.book, ref.chapter, ref.verse);
}

function overlapsAny(span: TextSpan, others: readonly TextSpan[]): boolean {
  return others.some((other) => span.start < other.end && other.start < span.end);
}
