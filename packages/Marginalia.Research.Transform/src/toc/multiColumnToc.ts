/**
 * Detect TOC pages where OCR/text extraction flattened two side-by-side
 * columns into single lines ("title page title page"). Those layouts produce
 * unusable merged titles; skipping is safer than exporting garbage chapters.
 */

const DUAL_COLUMN_HEADER =
  /(?:\bbook\b.+\bpage\b.+\bbook\b.+\bpage\b)|(?:^page\s+page$)|(?:^book\s+book$)/i;

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

/** Strip punctuated enumeration only ("1." / "II.") — not bare "II Chronicles". */
function stripEnumeratedPrefix(line: string): string {
  return line.replace(/^(?:\d{1,3}|[ivxlcdm]{1,6})[.)]\s+/i, "");
}

/**
 * Remove date/year/figure noise that otherwise looks like a second page number
 * (e.g. "August 12, 3 B.C. 45", "Fig. 1 ... 43").
 */
function neutralizeNonPageNumbers(line: string): string {
  return line
    .replace(/\bFig\.?\s*\d+\b/gi, " ")
    .replace(/\b\d{1,4}\s*B\.?\s*C\.?\b/gi, " ")
    .replace(/\b\d{1,4}\s*A\.?\s*D\.?\b/gi, " ")
    .replace(new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:,\\s*\\d{1,4})?\\b`, "gi"), " ");
}

/**
 * A line that looks like two TOC entries merged, e.g.:
 * "II Chronicles 91 Nahum 274" or OCR-collapsed "Genesis 1 170".
 */
export function isMultiColumnTocLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  if (DUAL_COLUMN_HEADER.test(trimmed)) {
    return true;
  }

  const body = neutralizeNonPageNumbers(stripEnumeratedPrefix(trimmed));
  const pageNumbers = body.match(/\b\d{1,4}\b/g) ?? [];
  if (pageNumbers.length < 2) {
    return false;
  }

  // title + page + title + page/marker
  if (/[a-z].*?\b\d{1,4}\b\s+[a-z*].*?\b(?:\d{1,4}|\*)\b/i.test(body)) {
    return true;
  }

  // Second title dropped by OCR: "Genesis 1 170"
  if (/[a-z].*?\b\d{1,4}\b\s+\d{1,4}\b\s*$/i.test(body)) {
    return true;
  }

  return false;
}

/**
 * True when a TOC candidate page is predominantly a two-column contents layout.
 */
export function isMultiColumnTocPage(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 4) {
    return false;
  }

  const headerHits = lines.filter((line) => DUAL_COLUMN_HEADER.test(line)).length;
  const multiLines = lines.filter(
    (line) => isMultiColumnTocLine(line) && !DUAL_COLUMN_HEADER.test(line),
  );

  if (headerHits >= 1 && multiLines.length >= 3) {
    return true;
  }
  if (multiLines.length >= 6) {
    return true;
  }
  if (multiLines.length >= 4 && multiLines.length / lines.length >= 0.25) {
    return true;
  }
  return false;
}

/**
 * Titles that still look like merged columns after extraction
 * (e.g. "Chronicles 91 Nahum"). Allows trailing numbers like "Psalm 23".
 */
export function titleLooksLikeMergedColumns(title: string): boolean {
  const value = title.trim();
  if (!value) {
    return false;
  }
  if (/^[a-z][a-z\s.'’-]*\b\d{1,4}$/i.test(value)) {
    return false;
  }
  return /\b\d{1,4}\b\s+[a-z]{2,}/i.test(value);
}
