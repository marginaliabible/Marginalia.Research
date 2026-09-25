import type { VerseRef } from "./types.js";

export function expandVerseSpec(book: string, chapter: number, verseSpec: string): VerseRef[] {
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
