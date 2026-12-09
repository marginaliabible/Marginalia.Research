import { dedupePageHits } from "./dedupe.js";
import { followsBookNumber, getBookAliasPattern, normalizeBookName, splitBookNumber } from "./books.js";
import { findOcrTolerantMatches, type TextSpan } from "./ocrTolerant.js";
import { readRomanNumeral } from "./romanNumerals.js";
import { coerceVerseSpec, dropTrailingSpaceVerse, expandVerseSpec } from "./verseSpec.js";
import { getChapterCount, isValidRef } from "./versification.js";
import type { ParseCandidate, ParsedPageResult, VerseHit, VerseHeadingContext, VerseRef } from "./types.js";

const BOOK_PATTERN = getBookAliasPattern();
// Dash class includes en/em dashes. After the first verse: hyphen/comma continuations, one
// whitespace-separated verse when extraction dropped the dash (`Romans 8:37 39`), or Magazine
// `and` continuations (`Genesis 1:1 and 2`, `Isaiah 5:20 and 21`, `Genesis 1:1 and 1:2`). Not mixed.
const VERSE_CONTINUATION = `(?:(?:\\s*[-–—,]\\s*(?!(?:${BOOK_PATTERN})\\b)\\d{1,3})+|\\s+(?!(?:${BOOK_PATTERN})\\b)\\d{1,3}|(?:\\s+and\\s+(?:\\d{1,3}:)?(?!(?:${BOOK_PATTERN})\\b)\\d{1,3})+)?`;
// A list item never starts a new numbered book: `Rom 3:23, 1 John 1:9` is not Romans 3:1.
const VERSE_LIST = `\\d{1,3}${VERSE_CONTINUATION}`;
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

// Only the first verse may be OCR look-alike glyphs (`John i. II` is 1:11); later list/range items must be digits.
const ROMAN_VERSE_LIST = `[0-9Iil|]{1,3}${VERSE_CONTINUATION}`;
/**
 * `Rev. xviii. 21, 22, 23`, `Prov. XX. 14`: older citations write the chapter as a roman numeral, separated from
 * the verse by a period or a space (never `:`, where `ii:16` is more likely OCR of `11:16`). The verse is optional
 * so a chapter-only citation (`Rom. iii`) is still claimed and never read by the OCR pass as `1:1`.
 */
const ROMAN_REF_PATTERN = new RegExp(
  `\\b(${BOOK_PATTERN})(\\.\\s*|\\s+)([ivxlc]{1,8})(?:([ \\t]*\\.\\s*|[ \\t]+)(${ROMAN_VERSE_LIST})(?![A-Za-z0-9])|(?![A-Za-z0-9]|[ \\t]*[:;][ \\t]*[0-9Iil|]))`,
  "gi",
);
// A look-alike verse must not be the pronoun `I` (`Rom. iii. I think`) or start `i.e.`.
const GLYPH_VERSE_FOLLOWED_BY_WORD = /^(?:[ \t]*['\u2019]|[ \t]+[A-Za-z]|\.[A-Za-z])/;
const BOOK_NUMBER_PREFIX = /^(?:[123](?:st|nd|rd)?\s*|i{1,3}\s+|(?:first|second|third)\s+)/i;
/** Whole-line commentary heading: `Verse 3` / `Verse 3.` — not `v. 3`, `vs. 3`, or `Verses 3-5`. */
const VERSE_HEADING_PATTERN = /^verse\s+(\d{1,3})$/i;
const LINE_WRAP_LEADING = /^[\s"'“”‘’([{]+/u;
const LINE_WRAP_TRAILING = /[\s"'“”‘’)\]}.,;:!?…*†‡—–]+$/u;

/**
 * Text that must never yield a reference, because it reads as one (often only after OCR correction)
 * but almost always means something else, e.g. a `Rev. Bill Greene` byline read as Revelation 8:11.
 * Patterns must use the `g` flag.
 */
const NON_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\bRev[.,]?\s*Bill/gi,
];

export function parseScriptureHits(
  candidate: ParseCandidate,
  incomingContext?: VerseHeadingContext | null,
): ParsedPageResult {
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
    const chapterRaw = match[2] ?? "";
    const coerced = coerceVerseSpec(match[3] ?? "");
    const matchedText = coerced.dropTrailingSpaceVerse ? dropTrailingSpaceVerse(match[0]) : match[0];
    let span = { start: match.index, end: match.index + matchedText.length };
    if (overlapsAny(span, blockedSpans)) {
      continue;
    }

    const rawBook = match[1] ?? "";
    let book = normalizeBookName(rawBook);
    if (book && followsBookNumber(candidate.text, match.index, book, rawBook)) {
      continue;
    }

    // OCR `J John` / `l John` for `I John` — rewrite before claiming the span so plain John is not emitted.
    let matchedWithPrefix = matchedText;
    if (book === "JHN") {
      const rewritten = rewriteOcrFirstJohn(candidate.text, match.index, matchedText);
      if (rewritten) {
        book = "1JN";
        matchedWithPrefix = rewritten.raw;
        span = rewritten.span;
      }
    }
    exactSpans.push(span);

    const chapter = Number.parseInt(chapterRaw, 10);

    if (!Number.isInteger(chapter) || chapter <= 0) {
      continue;
    }

    if (!book) {
      continue;
    }

    const raw = matchedWithPrefix.replace(/\s+/g, " ").trim();
    const refs = expandVerseSpec(book, chapter, coerced.verseSpec).filter(exists);
    if (refs.length > 0) {
      pushHits(refs, raw, "exact");
      continue;
    }

    // `3 John 13:1` after a page number 3: a numbered book without that verse falls back to `John 13:1`.
    const unnumbered = splitBookNumber(rawBook);
    if (unnumbered) {
      pushHits(
        expandVerseSpec(unnumbered.book, chapter, coerced.verseSpec).filter(exists),
        matchedText.slice(unnumbered.offset).replace(/\s+/g, " ").trim(),
        "exact",
      );
    }
  }

  for (const match of candidate.text.matchAll(ROMAN_REF_PATTERN)) {
    const span = { start: match.index, end: match.index + match[0].length };
    if (overlapsAny(span, exactSpans) || overlapsAny(span, blockedSpans)) {
      continue;
    }

    const rawBook = match[1] ?? "";
    const bookSeparator = match[2] ?? "";
    const numeral = match[3] ?? "";
    const chapterSeparator = match[4] ?? "";
    const book = normalizeBookName(rawBook);
    const chapters = readRomanNumeral(numeral);
    if (!book || chapters.length === 0 || !isCitationBookSpelling(rawBook, bookSeparator)) {
      continue;
    }
    const verses = readRomanCitationVerses(match[5] ?? "", candidate.text.slice(span.end));
    // The pronoun `I` (`Mark I 5 times`) only counts as chapter one in full `Gen. I. 3` notation.
    if (
      numeral === "I" &&
      !(bookSeparator.startsWith(".") && chapterSeparator.includes(".") && verses && !verses.corrected)
    ) {
      continue;
    }
    if (followsBookNumber(candidate.text, match.index, book, rawBook)) {
      continue;
    }
    // Claimed even without a verse that exists, so the OCR pass never reads `iii` as look-alike digits `111` or `1:1`.
    exactSpans.push(span);
    if (!verses) {
      continue;
    }

    // An OCR `Ix` that reads as both lx and ix is kept only when exactly one of them names an existing verse.
    const readings = chapters
      .map((chapter) => ({ chapter, refs: expandVerseSpec(book, chapter.value, verses.spec).filter(exists) }))
      .filter((reading) => reading.refs.length > 0);
    const reading = readings.length === 1 ? readings[0] : undefined;
    if (reading) {
      const corrected = reading.chapter.corrected || verses.corrected;
      pushHits(reading.refs, match[0].replace(/\s+/g, " ").trim(), corrected ? "ocr-tolerant" : "exact");
    }
  }

  const referenceSpans = [...exactSpans];
  for (const match of candidate.text.matchAll(VERSE_ONLY_REF_PATTERN)) {
    const coerced = coerceVerseSpec(match[2] ?? "");
    const matchedText = coerced.dropTrailingSpaceVerse ? dropTrailingSpaceVerse(match[0]) : match[0];
    const span = { start: match.index, end: match.index + matchedText.length };
    if (overlapsAny(span, referenceSpans) || overlapsAny(span, blockedSpans)) {
      continue;
    }

    const rawBook = match[1] ?? "";
    const book = normalizeBookName(rawBook);
    // A number the book's one chapter can hold (`Jude 1`) names the chapter, and shards have no chapter-only refs.
    if (!book || Number.parseInt(coerced.verseSpec, 10) <= getChapterCount(book)) {
      continue;
    }
    const refs = expandVerseSpec(book, 1, coerced.verseSpec).filter(exists);
    if (refs.length === 0) {
      continue;
    }
    if (followsBookNumber(candidate.text, match.index, book, rawBook)) {
      continue;
    }
    exactSpans.push(span);

    pushHits(refs, matchedText.replace(/\s+/g, " ").trim(), "exact");
  }

  for (const match of findOcrTolerantMatches(candidate.text, [...exactSpans, ...blockedSpans])) {
    pushHits(match.refs, match.rawRef, "ocr-tolerant");
  }

  const verseHeadingContext = applyVerseHeadings(candidate.text, hits, incomingContext, pushHits);

  return {
    hits: dedupePageHits(hits),
    verseHeadingContext,
  };
}

function applyVerseHeadings(
  text: string,
  hits: readonly VerseHit[],
  incomingContext: VerseHeadingContext | null | undefined,
  pushHits: (refs: VerseRef[], rawRef: string, matchKind: VerseHit["matchKind"]) => void,
): VerseHeadingContext {
  const context = cloneVerseHeadingContext(incomingContext);
  const exactAnchors = hits
    .filter((hit) => hit.matchKind === "exact")
    .map((hit) => ({
      raw: hit.rawRef.replace(/\s+/g, " ").trim(),
      book: hit.book,
      chapter: hit.chapter,
    }));

  for (const line of text.split(/\r?\n/)) {
    const core = unwrapCitationLine(line);
    if (!core) {
      continue;
    }

    const heading = core.match(VERSE_HEADING_PATTERN);
    if (heading) {
      const verse = Number.parseInt(heading[1] ?? "", 10);
      const chapterContext = context.activeChapter ?? context.lastStandalone;
      if (
        chapterContext &&
        Number.isInteger(verse) &&
        verse > 0 &&
        isValidRef(chapterContext.book, chapterContext.chapter, verse)
      ) {
        pushHits(
          [{ book: chapterContext.book, chapter: chapterContext.chapter, verse }],
          heading[0].replace(/\s+/g, " "),
          "exact",
        );
        context.activeChapter = { book: chapterContext.book, chapter: chapterContext.chapter };
      }
      continue;
    }

    const anchor = exactAnchors.find((entry) => entry.raw === core);
    if (!anchor) {
      continue;
    }

    context.lastStandalone = { book: anchor.book, chapter: anchor.chapter };
    if (context.activeChapter) {
      context.activeChapter = { book: anchor.book, chapter: anchor.chapter };
    }
  }

  return context;
}

function cloneVerseHeadingContext(
  incoming: VerseHeadingContext | null | undefined,
): VerseHeadingContext {
  return {
    lastStandalone: incoming?.lastStandalone
      ? { book: incoming.lastStandalone.book, chapter: incoming.lastStandalone.chapter }
      : null,
    activeChapter: incoming?.activeChapter
      ? { book: incoming.activeChapter.book, chapter: incoming.activeChapter.chapter }
      : null,
  };
}

/** Strip wrapping punctuation/quotes so `Galatians 6:3.` and `(Verse 3)` still count as whole-line forms. */
function unwrapCitationLine(line: string): string {
  return line
    .trim()
    .replace(LINE_WRAP_LEADING, "")
    .replace(LINE_WRAP_TRAILING, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function findNonReferenceSpans(text: string): TextSpan[] {
  return NON_REFERENCE_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length })),
  );
}

/** Roman-chapter citations capitalize the book, and a two-letter abbreviation needs its period (`Ps.`, not `Am`). */
function isCitationBookSpelling(rawBook: string, bookSeparator: string): boolean {
  const name = rawBook.replace(BOOK_NUMBER_PREFIX, "");
  return /^[A-Z]/.test(name) && (name.replace(/\s+/g, "").length > 2 || bookSeparator.startsWith("."));
}

/** The verse spec of a roman-chapter citation, reading a look-alike first verse (`II`, `i8`) as digits. */
function readRomanCitationVerses(verseList: string, following: string): { spec: string; corrected: boolean } | null {
  const first = verseList.match(/^[^\s,-]+/)?.[0];
  if (!first) {
    return null;
  }
  if (/^\d+$/.test(first)) {
    return { spec: verseList, corrected: false };
  }
  if (first.length === verseList.length && GLYPH_VERSE_FOLLOWED_BY_WORD.test(following)) {
    return null;
  }
  const digits = first.replace(/[Iil|]/g, "1");
  return /^[1-9]\d*$/.test(digits) ? { spec: digits + verseList.slice(first.length), corrected: true } : null;
}

function exists(ref: VerseRef): boolean {
  return isValidRef(ref.book, ref.chapter, ref.verse);
}

/**
 * When `John` is immediately preceded by OCR debris `J ` / `l ` (for `I `), treat the cite as 1 John
 * and widen the raw/span to include that prefix.
 */
function rewriteOcrFirstJohn(
  text: string,
  johnIndex: number,
  matchedText: string,
): { raw: string; span: TextSpan } | null {
  if (johnIndex < 2) {
    return null;
  }
  const prefixStart = johnIndex - 2;
  const prefix = text.slice(prefixStart, johnIndex);
  if (prefix !== "J " && prefix !== "l ") {
    return null;
  }
  const prev = prefixStart > 0 ? text[prefixStart - 1] : undefined;
  if (prev !== undefined && /[A-Za-z0-9]/.test(prev)) {
    return null;
  }
  return {
    raw: `${prefix}${matchedText}`,
    span: { start: prefixStart, end: johnIndex + matchedText.length },
  };
}

function overlapsAny(span: TextSpan, others: readonly TextSpan[]): boolean {
  return others.some((other) => span.start < other.end && other.start < span.end);
}
