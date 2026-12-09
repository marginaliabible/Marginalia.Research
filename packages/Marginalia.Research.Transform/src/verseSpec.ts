import type { VerseRef } from "./types.js";

const SPACE_PAIR = /^(\d{1,3})\s+(\d{1,3})$/;

function pushRange(output: VerseRef[], book: string, chapter: number, start: number, end: number): void {
  for (let verse = start; verse <= end; verse += 1) {
    output.push({ book, chapter, verse });
  }
}

function pushVerse(output: VerseRef[], book: string, chapter: number, verse: number): void {
  if (Number.isInteger(verse) && verse > 0) {
    output.push({ book, chapter, verse });
  }
}

/**
 * Lost-dash pairs are only ranges when the second number is greater (`37 39`).
 * Otherwise the trailing number is page/prose noise (`John 13:1 1`) and must be dropped
 * from both the verse spec and the matched raw text.
 */
export function coerceVerseSpec(verseSpec: string): { verseSpec: string; dropTrailingSpaceVerse: boolean } {
  const trimmed = verseSpec.trim();
  const pair = SPACE_PAIR.exec(trimmed.replace(/[–—]/g, "-"));
  if (!pair) {
    return { verseSpec: trimmed, dropTrailingSpaceVerse: false };
  }
  const start = Number.parseInt(pair[1] ?? "", 10);
  const end = Number.parseInt(pair[2] ?? "", 10);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end <= 0) {
    return { verseSpec: trimmed, dropTrailingSpaceVerse: false };
  }
  // Valid lost-dash range (`37 39`).
  if (end > start) {
    return { verseSpec: trimmed, dropTrailingSpaceVerse: false };
  }
  // Page/prose noise after a single verse (`John 13:1 1`) — keep only the first number.
  return { verseSpec: String(start), dropTrailingSpaceVerse: true };
}

export function dropTrailingSpaceVerse(matched: string): string {
  return matched.replace(/\s+\d{1,3}\s*$/u, "").trimEnd();
}

/**
 * Prose style: `Genesis 1:1 and 2` / `Isaiah 5:20 and 21` / `Genesis 1:1 and 1:2`.
 * Same-chapter `and` continuations become comma list items; cross-chapter `and C:V` is dropped.
 */
export function normalizeAndContinuations(verseSpec: string, chapter: number): string {
  return verseSpec
    .replace(/\s+and\s+(\d{1,3}):(\d{1,3})\b/gi, (_match, chapterRaw: string, verseRaw: string) => {
      const andChapter = Number.parseInt(chapterRaw, 10);
      return andChapter === chapter ? `, ${verseRaw}` : "";
    })
    .replace(/\s+and\s+(\d{1,3})\b/gi, ", $1");
}

/**
 * Expand a verse list (`1-3`, `9, 10`, en/em dashes, `1 and 2`, or a lost-dash pair `37 39`) into refs.
 */
export function expandVerseSpec(book: string, chapter: number, verseSpec: string): VerseRef[] {
  const output: VerseRef[] = [];
  const coerced = normalizeAndContinuations(
    coerceVerseSpec(verseSpec).verseSpec.replace(/[–—]/g, "-"),
    chapter,
  );
  const segments = coerced.split(",").map((part) => part.trim()).filter(Boolean);

  for (const segment of segments) {
    const spacePair = SPACE_PAIR.exec(segment);
    if (spacePair) {
      const start = Number.parseInt(spacePair[1] ?? "", 10);
      const end = Number.parseInt(spacePair[2] ?? "", 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end <= start) {
        continue;
      }
      pushRange(output, book, chapter, start, end);
      continue;
    }

    if (segment.includes("-")) {
      const [startRaw, endRaw] = segment.split("-").map((part) => part.trim());
      const start = Number.parseInt(startRaw ?? "", 10);
      const end = Number.parseInt(endRaw ?? "", 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end < start) {
        continue;
      }
      pushRange(output, book, chapter, start, end);
      continue;
    }

    pushVerse(output, book, chapter, Number.parseInt(segment, 10));
  }

  return output;
}
