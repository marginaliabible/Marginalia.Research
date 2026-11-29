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
 * Expand a verse list (`1-3`, `9, 10`, en/em dashes, or a lost-dash pair `37 39`) into refs.
 */
export function expandVerseSpec(book: string, chapter: number, verseSpec: string): VerseRef[] {
  const output: VerseRef[] = [];
  const coerced = coerceVerseSpec(verseSpec).verseSpec.replace(/[–—]/g, "-");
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
