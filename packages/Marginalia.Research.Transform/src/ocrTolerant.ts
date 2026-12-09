import { followsBookNumber, normalizeBookName } from "./books.js";
import { expandVerseSpec } from "./verseSpec.js";
import { isValidRef } from "./versification.js";
import type { VerseRef } from "./types.js";

export interface TextSpan {
  start: number;
  end: number;
}

export interface OcrTolerantMatch {
  refs: VerseRef[];
  /** Original matched text with whitespace collapsed, so viewers can find it in the page text layer. */
  rawRef: string;
  span: TextSpan;
}

const MAX_CORRECTIONS = 2;
const MIN_FUZZY_BOOK_LENGTH = 3;

/** Single glyph-sequence swaps OCR commonly makes inside book names (substitutions only). */
const BOOK_CONFUSIONS: ReadonlyArray<readonly [string, string]> = [
  ["n", "m"],
  ["m", "n"],
  ["a", "o"],
  ["o", "a"],
  ["e", "c"],
  ["c", "e"],
  ["u", "n"],
  ["n", "u"],
  ["rn", "m"],
  ["m", "rn"],
];

const DIGIT_GLYPHS: Record<string, string> = {
  S: "5",
  s: "5",
  O: "0",
  o: "0",
  I: "1",
  l: "1",
  "|": "1",
  i: "1",
  "!": "1",
  Z: "2",
  B: "8",
};

const GLYPH = "[0-9SsOoIil|!ZB]";
// Only the chapter and first verse may contain look-alike glyphs; later list/range items must be real digits.
// Trailing list: hyphen/comma continuations (incl. en/em dash), or one lost-dash space pair — not both.
const CHAPTER_VERSE_PATTERN = new RegExp(
  `(${GLYPH}{1,7})(?:\\s*([:;.])\\s*(${GLYPH}{1,3}))?((?:(?:\\s*[-–—,]\\s*\\d{1,3})+|\\s+\\d{1,3})?)(?![A-Za-z0-9])`,
  "y",
);
// `Isaiah 55. I remember`, `Romans 3. I’ll`: a sentence-ending period then the pronoun `I`, not verse 1.
const PRONOUN_I_AFTER_PERIOD = /\s*\.\s+I(?:\s+|['\u2019])[A-Za-z]/y;
const TRAILING_CHAPTER_GLYPH = /[sSlIOoZB]$/;
const NUMERAL_GLYPHS = /^[Iil|T]+$/;
const LEADING_PUNCTUATION = /^[("'[\u201C\u2018*]+/;
const TRAILING_BOOK_PUNCTUATION = /[.:;,]$/;
const LETTERS_ONLY = /^[A-Za-z]+$/;
const COLON_ONLY_BOOK = /^jud$/i;

interface Token {
  text: string;
  index: number;
}

interface BookContext {
  /** Text index where the candidate reference begins. */
  start: number;
  numeral: number;
  cost: number;
  bookTokenIndex: number;
  bookText: string;
  bookStart: number;
}

interface ResolvedBook {
  book: string;
  weak: boolean;
  cost: number;
}

interface ChapterVerseReading {
  chapter: number;
  verse: number;
  rest: string;
  separator: string;
  mapped: boolean;
  hasDigit: boolean;
  end: number;
}

interface Candidate {
  cost: number;
  refs: VerseRef[];
  span: TextSpan;
}

/**
 * Find references the exact parser misses because of OCR misreads (e.g. `Ron 4:25`, `ICar 1:30`,
 * `Rom Sil`, `Matts: 14-16`, `TI Cor. 4:6`). Every correction must produce a reference that exists,
 * and candidates overlapping an excluded span (exact matches, blacklisted text) are ignored.
 */
export function findOcrTolerantMatches(text: string, excludedSpans: readonly TextSpan[]): OcrTolerantMatch[] {
  const tokens: Token[] = [...text.matchAll(/\S+/g)].map((match) => ({ text: match[0], index: match.index }));
  const matches: OcrTolerantMatch[] = [];

  let tokenIndex = 0;
  while (tokenIndex < tokens.length) {
    const candidate = pickCandidate(text, tokens, tokenIndex, excludedSpans);
    if (!candidate) {
      tokenIndex += 1;
      continue;
    }

    matches.push({
      refs: candidate.refs,
      rawRef: text.slice(candidate.span.start, candidate.span.end).replace(/\s+/g, " ").trim(),
      span: candidate.span,
    });

    while (tokenIndex < tokens.length && tokens[tokenIndex]!.index < candidate.span.end) {
      tokenIndex += 1;
    }
  }

  return matches;
}

function pickCandidate(
  text: string,
  tokens: readonly Token[],
  tokenIndex: number,
  excludedSpans: readonly TextSpan[],
): Candidate | null {
  const candidates = buildBookContexts(tokens, tokenIndex)
    .flatMap((context) => evaluateContext(text, tokens, context))
    .filter((candidate) => !excludedSpans.some((span) => candidate.span.start < span.end && span.start < candidate.span.end));

  if (candidates.length === 0) {
    return null;
  }

  const minCost = Math.min(...candidates.map((candidate) => candidate.cost));
  const best = candidates.filter((candidate) => candidate.cost === minCost);
  const refKeys = new Set(best.map((candidate) => candidate.refs.map(refKey).join("|")));

  return refKeys.size === 1 ? best[0]! : null;
}

function buildBookContexts(tokens: readonly Token[], tokenIndex: number): BookContext[] {
  const token = tokens[tokenIndex]!;
  const leading = token.text.match(LEADING_PUNCTUATION)?.[0].length ?? 0;
  const tokenText = token.text.slice(leading);
  const tokenStart = token.index + leading;
  const contexts: BookContext[] = [
    { start: tokenStart, numeral: 0, cost: 0, bookTokenIndex: tokenIndex, bookText: tokenText, bookStart: tokenStart },
  ];

  const standalone = readNumeralPrefix(tokenText);
  const nextToken = tokens[tokenIndex + 1];
  if (standalone && nextToken) {
    contexts.push({
      start: tokenStart,
      numeral: standalone.value,
      cost: standalone.cost,
      bookTokenIndex: tokenIndex + 1,
      bookText: nextToken.text,
      bookStart: nextToken.index,
    });
  }

  // A letters-only token the unnumbered context reads whole (`Isa`) never hides a glued numeral (`I` + `Sa`);
  // `2Ch` is a compact alias too, but only the glued split can read it.
  const tokenCore = tokenText.replace(TRAILING_BOOK_PUNCTUATION, "");
  const gluedLimit = LETTERS_ONLY.test(tokenCore) && normalizeBookName(tokenCore) ? 0 : 3;
  for (let length = 1; length <= gluedLimit && length < tokenText.length; length += 1) {
    const glued = readNumeralPrefix(tokenText.slice(0, length));
    const rest = tokenText.slice(length);
    if (!glued || !/^[A-Za-z]/.test(rest)) {
      continue;
    }
    contexts.push({
      start: tokenStart,
      numeral: glued.value,
      cost: glued.cost + 1,
      bookTokenIndex: tokenIndex,
      bookText: rest,
      bookStart: tokenStart + length,
    });
  }

  return contexts;
}

/** `1`-`3`, or 1-3 roman-numeral glyphs; `T` reads as `I` only inside a 2-3 glyph prefix (`TI` = II). */
function readNumeralPrefix(value: string): { value: number; cost: number } | null {
  if (/^[123]$/.test(value)) {
    return { value: Number(value), cost: 0 };
  }
  if (value.length > 3 || !NUMERAL_GLYPHS.test(value)) {
    return null;
  }
  const hasT = value.includes("T");
  if (hasT && (value.length < 2 || !/[Iil|]/.test(value))) {
    return null;
  }
  return { value: value.length, cost: hasT ? 1 : 0 };
}

function evaluateContext(text: string, tokens: readonly Token[], context: BookContext): Candidate[] {
  const punctuation = context.bookText.match(TRAILING_BOOK_PUNCTUATION)?.[0] ?? "";
  const core = context.bookText.slice(0, context.bookText.length - punctuation.length);
  if (!LETTERS_ONLY.test(core)) {
    return [];
  }

  const candidates: Candidate[] = [];
  const nextToken = tokens[context.bookTokenIndex + 1];

  if (nextToken) {
    const punctuationCost = punctuation && punctuation !== "." ? 1 : 0;
    for (const resolved of resolveBook(core, context.numeral)) {
      candidates.push(
        ...readCandidates(text, nextToken.index, core, resolved, context.start, context.cost + resolved.cost + punctuationCost),
      );
    }
  }

  // A book name's own last letter is not a glued chapter digit: `Gal. 6` is not `Ga 1:6`.
  if (
    core.length >= MIN_FUZZY_BOOK_LENGTH &&
    TRAILING_CHAPTER_GLYPH.test(core) &&
    !normalizeBookName(bookKey(core, context.numeral))
  ) {
    const splitCore = core.slice(0, -1);
    const book = normalizeBookName(bookKey(splitCore, context.numeral));
    if (book) {
      const chapterStart = context.bookStart + core.length - 1;
      candidates.push(
        ...readCandidates(text, chapterStart, splitCore, { book, weak: false, cost: 0 }, context.start, context.cost + 1),
      );
    }
  }

  // The numbered reading starting at the book number was already tried; never fall back to `John` from `3 John`.
  if (context.numeral === 0) {
    return candidates.filter((candidate) => !followsBookNumber(text, context.bookStart, candidate.refs[0]!.book, core));
  }
  return candidates;
}

function resolveBook(core: string, numeral: number): ResolvedBook[] {
  const exact = normalizeBookName(bookKey(core, numeral));
  if (exact) {
    return [{ book: exact, weak: false, cost: 0 }];
  }
  if (core.length < MIN_FUZZY_BOOK_LENGTH) {
    return [];
  }

  const books = new Set<string>();
  for (const variant of substitutionVariants(core.toLowerCase())) {
    const book = normalizeBookName(bookKey(variant, numeral));
    if (book) {
      books.add(book);
    }
  }

  return books.size === 1 ? [{ book: [...books][0]!, weak: true, cost: 1 }] : [];
}

function substitutionVariants(core: string): string[] {
  const variants = new Set<string>();
  for (let position = 0; position < core.length; position += 1) {
    for (const [from, to] of BOOK_CONFUSIONS) {
      if (core.startsWith(from, position)) {
        variants.add(core.slice(0, position) + to + core.slice(position + from.length));
      }
    }
  }
  variants.delete(core);
  return [...variants];
}

function bookKey(core: string, numeral: number): string {
  return numeral ? `${numeral} ${core}` : core;
}

function readCandidates(
  text: string,
  chapterStart: number,
  bookCore: string,
  resolved: ResolvedBook,
  start: number,
  baseCost: number,
): Candidate[] {
  const candidates: Candidate[] = [];

  for (const reading of readChapterVerse(text, chapterStart)) {
    // A fuzzy book name must be followed by a clean chapter:verse; never stack both corrections.
    if (resolved.weak && reading.mapped) {
      continue;
    }
    // All-letter chapter:verse (e.g. `Sil`) is only trusted after a capitalized book of 3+ letters.
    if (!reading.hasDigit && (bookCore.length < MIN_FUZZY_BOOK_LENGTH || !/^[A-Z]/.test(bookCore))) {
      continue;
    }
    // Concordance `Jud. 14. 17` is Judah or a truncated `judgment`; only `Jud 3:11` is Judges.
    if (COLON_ONLY_BOOK.test(bookCore) && reading.separator !== ":") {
      continue;
    }

    const cost = baseCost + (reading.mapped ? 1 : 0);
    if (cost > MAX_CORRECTIONS) {
      continue;
    }

    // Keep whitespace so a lost-dash pair (`37 39`) reaches expandVerseSpec; commas/dashes still trim in segments.
    const refs = expandVerseSpec(resolved.book, reading.chapter, `${reading.verse}${reading.rest}`);
    if (refs.length === 0 || !refs.every((ref) => isValidRef(ref.book, ref.chapter, ref.verse))) {
      continue;
    }

    candidates.push({ cost, refs, span: { start, end: reading.end } });
  }

  return candidates;
}

function readChapterVerse(text: string, index: number): ChapterVerseReading[] {
  CHAPTER_VERSE_PATTERN.lastIndex = index;
  const match = CHAPTER_VERSE_PATTERN.exec(text);
  if (!match) {
    return [];
  }

  const head = match[1] ?? "";
  const separator = match[2];
  const firstVerse = match[3];
  const rest = match[4] ?? "";
  const end = index + match[0].length;

  // Shards have no chapter-only reference, so the whole reading is dropped rather than kept as `Isaiah 55`.
  PRONOUN_I_AFTER_PERIOD.lastIndex = index + head.length;
  if (separator === "." && PRONOUN_I_AFTER_PERIOD.test(text)) {
    return [];
  }

  const splits: Array<{ chapter: string; verse: string; separator: string }> = [];
  if (separator && firstVerse) {
    splits.push({ chapter: head, verse: firstVerse, separator });
  } else {
    for (let position = 1; position < head.length - 1; position += 1) {
      if (head[position] === "i") {
        splits.push({ chapter: head.slice(0, position), verse: head.slice(position + 1), separator: "i" });
      }
    }
  }

  const readings: ChapterVerseReading[] = [];
  for (const split of splits) {
    const chapterDigits = toDigits(split.chapter);
    const verseDigits = toDigits(split.verse);
    if (!chapterDigits || !verseDigits) {
      continue;
    }

    const raw = split.chapter + split.verse;
    readings.push({
      chapter: Number.parseInt(chapterDigits, 10),
      verse: Number.parseInt(verseDigits, 10),
      rest,
      separator: split.separator,
      mapped: /[^0-9]/.test(raw) || split.separator !== ":",
      hasDigit: /[0-9]/.test(raw),
      end,
    });
  }

  return readings;
}

function toDigits(value: string): string | null {
  if (value.length < 1 || value.length > 3) {
    return null;
  }
  const digits = [...value].map((char) => (/[0-9]/.test(char) ? char : DIGIT_GLYPHS[char] ?? "")).join("");
  if (digits.length !== value.length || digits.startsWith("0")) {
    return null;
  }
  return digits;
}

function refKey(ref: VerseRef): string {
  return `${ref.book}.${ref.chapter}.${ref.verse}`;
}
