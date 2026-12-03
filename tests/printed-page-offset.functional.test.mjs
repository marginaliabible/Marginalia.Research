import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  detectPrintedPageOffset,
  detectPrintedPageOffsetFromDir,
  extractBoundaryFolios,
} from "../packages/Marginalia.Research.Transform/dist/index.js";

function pageText(printed, body = "Chapter content about faith and works.") {
  return `${printed}\n${body}\n`;
}

function footerPageText(printed, body = "Chapter content about faith and works.") {
  return `${body}\n\n${printed}\n`;
}

function buildPages(startPdf, count, offset, { holeEvery } = {}) {
  const pages = new Map();
  for (let i = 0; i < count; i += 1) {
    const pdfPage = startPdf + i;
    if (holeEvery && i > 0 && i % holeEvery === 0) {
      pages.set(pdfPage, "No folio on this page.\nJust body text.\n");
      continue;
    }
    const printed = pdfPage - offset;
    pages.set(pdfPage, pageText(printed));
  }
  return pages;
}

test("extractBoundaryFolios reads header and footer folio forms", () => {
  assert.deepEqual(extractBoundaryFolios("12\nBody text here.\n", 20), [12]);
  assert.deepEqual(extractBoundaryFolios("Body text here.\n\np. 18\n", 20), [18]);
  assert.deepEqual(extractBoundaryFolios("Title / 22\nBody.\n", 25), [22]);
  assert.deepEqual(
    extractBoundaryFolios("Body.\n\nThe Way Magazine/ May-June 1994 17\n", 17),
    [17],
  );
  // Verso/recto running headers (folio alternates left ↔ right)
  assert.deepEqual(extractBoundaryFolios("58              LIVING THE WORD\nbody\n", 61), [58]);
  assert.deepEqual(extractBoundaryFolios("                 LIVING THE WORD              61\nbody\n", 64), [61]);
  // Outside ±20 of pdf page → ignored (including years in magazine footers)
  assert.deepEqual(extractBoundaryFolios("1\nBody.\n", 50), []);
  assert.deepEqual(
    extractBoundaryFolios("The Way Magazine/ May-June 1994 17\n", 17).includes(1994),
    false,
  );
});

test("detects offset when folios appear only on every other page", () => {
  const pages = new Map();
  for (let pdfPage = 20; pdfPage <= 40; pdfPage += 1) {
    const printed = pdfPage - 13;
    if (pdfPage % 2 === 0) {
      // Verso: folio on the left of the running header
      pages.set(pdfPage, `${printed}                 CHAPTER TITLE\nBody on verso.\n`);
    } else {
      // Recto header missing from OCR — allowed gap of 1
      pages.set(pdfPage, "Body on recto with no folio captured.\n");
    }
  }
  const result = detectPrintedPageOffset(pages, { minSupport: 5, maxGap: 2 });
  assert.ok(result);
  assert.equal(result.offset, 13);
});

test("detects Way Magazine odd-page footers with even-page gaps", () => {
  const pages = new Map();
  for (let pdfPage = 10; pdfPage <= 25; pdfPage += 1) {
    if (pdfPage % 2 === 0) {
      pages.set(pdfPage, "Even page body with no folio line.\n");
      continue;
    }
    pages.set(
      pdfPage,
      `Article body on printed page ${pdfPage}.\n\nThe Way Magazine/ May-June 1994 ${pdfPage}\n`,
    );
  }
  const result = detectPrintedPageOffset(pages, { minSupport: 5, maxGap: 2 });
  assert.ok(result);
  assert.equal(result.offset, 0);
});

test("detects constant offset seeded from the middle of the book", () => {
  // PDF pages 1..40, printed = pdf - 8 (front matter). Middle ~20 → printed 12.
  const pages = buildPages(1, 40, 8);
  const result = detectPrintedPageOffset(pages);

  assert.ok(result);
  assert.equal(result.offset, 8);
  assert.ok(result.support >= 5);
  assert.ok(result.confidence > 0);
});

test("allows one or two missing folio pages inside a consistent run", () => {
  // Every 4th page has no folio; offset still 12.
  const pages = buildPages(10, 24, 12, { holeEvery: 4 });
  const result = detectPrintedPageOffset(pages, { minSupport: 5, maxGap: 2 });

  assert.ok(result);
  assert.equal(result.offset, 12);
  assert.ok(result.support >= 5);
});

test("returns null when folios are inconsistent", () => {
  const pages = new Map([
    [10, pageText(3)],
    [11, pageText(90)],
    [12, pageText(7)],
    [13, pageText(1)],
    [14, pageText(50)],
    [15, pageText(2)],
  ]);
  assert.equal(detectPrintedPageOffset(pages, { minSupport: 5 }), null);
});

test("returns null when too few pages agree", () => {
  const pages = new Map([
    [20, pageText(10)],
    [21, pageText(11)],
    [22, "no number\n"],
    [23, "no number\n"],
    [24, "no number\n"],
  ]);
  assert.equal(detectPrintedPageOffset(pages, { minSupport: 5, maxGap: 2 }), null);
});

test("prefers footer folios the same as headers", () => {
  const pages = new Map();
  for (let pdfPage = 30; pdfPage <= 45; pdfPage += 1) {
    pages.set(pdfPage, footerPageText(pdfPage - 5));
  }
  const result = detectPrintedPageOffset(pages);
  assert.ok(result);
  assert.equal(result.offset, 5);
});

test("detectPrintedPageOffsetFromDir reads page*.txt files", async () => {
  const root = await mkdtemp(join(tmpdir(), "printed-offset-"));
  const dir = join(root, "pages");
  await mkdir(dir);

  try {
    for (let pdfPage = 15; pdfPage <= 30; pdfPage += 1) {
      await writeFile(join(dir, `page${pdfPage}.txt`), pageText(pdfPage - 3), "utf8");
    }
    const result = await detectPrintedPageOffsetFromDir(dir);
    assert.ok(result);
    assert.equal(result.offset, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
