import { DatabaseSync } from "node:sqlite";
import type { DocumentMeta } from "@marginalia/research-load";
import type { ExtractionRecord } from "@marginalia/research-extract";
import type { VerseHit } from "../../types.js";
import { hashPageText } from "./hash.js";

export interface StoredPage {
  id: number;
  documentId: string;
  pageNumber: number;
  text: string;
}

export interface StoredVerseHit {
  book: string;
  chapter: number;
  verse: number;
  rawRef: string;
  documentId: string;
  pageNumber: number;
  title: string;
}

export interface StoredDocument {
  documentId: string;
  title: string;
  tags: string[];
  hash?: string;
}

export interface StoredChapter {
  id: number;
  documentId: string;
  title: string;
  printedPage: number;
  resolvedPdfPage: number | null;
  confidence: number;
  extractionSource: string;
  createdAt: string;
}

export class SqliteResearchRepository {
  private readonly upsertDocumentStmt;
  private readonly upsertPageStmt;
  private readonly selectPageStmt;
  private readonly insertVerseHitStmt;
  private readonly clearPageVerseHitsStmt;
  private readonly insertChapterStmt;
  private readonly selectChaptersStmt;

  public constructor(private readonly db: DatabaseSync) {
    this.upsertDocumentStmt = this.db.prepare(`
      INSERT INTO source_documents (source_type, doc_id, title, tags, hash, added_date, status)
      VALUES (?, ?, ?, ?, ?, ?, 'loaded')
      ON CONFLICT(source_type, doc_id)
      DO UPDATE SET title=excluded.title, tags=excluded.tags, hash=excluded.hash, added_date=excluded.added_date;
    `);

    this.upsertPageStmt = this.db.prepare(`
      INSERT INTO pages (document_id, page_num, text_hash, text)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(document_id, page_num)
      DO UPDATE SET text_hash=excluded.text_hash, text=excluded.text;
    `);

    this.selectPageStmt = this.db.prepare(`
      SELECT id, document_id, page_num, text
      FROM pages
      WHERE document_id = ? AND page_num = ?;
    `);

    this.clearPageVerseHitsStmt = this.db.prepare("DELETE FROM verse_hits WHERE page_id = ?;");

    this.insertVerseHitStmt = this.db.prepare(`
      INSERT INTO verse_hits (page_id, book, chapter, verse, raw_ref)
      VALUES (?, ?, ?, ?, ?);
    `);

    this.insertChapterStmt = this.db.prepare(`
      INSERT INTO chapters (
        document_id, title, printed_page, resolved_pdf_page,
        confidence, extraction_source, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?);
    `);

    this.selectChaptersStmt = this.db.prepare(`
      SELECT
        c.id,
        d.doc_id AS documentId,
        c.title,
        c.printed_page AS printedPage,
        c.resolved_pdf_page AS resolvedPdfPage,
        c.confidence,
        c.extraction_source AS extractionSource,
        c.created_at AS createdAt
      FROM chapters c
      INNER JOIN source_documents d ON d.id = c.document_id
      WHERE d.source_type = ? AND d.doc_id = ?
      ORDER BY c.printed_page ASC;
    `);
  }

  public ensureDocument(meta: DocumentMeta): number {
    this.upsertDocumentStmt.run(
      meta.sourceType,
      meta.id,
      meta.title,
      serializeDocumentTags(meta.tags),
      meta.hash ?? null,
      meta.createdAt ?? null,
    );
    return this.getDocumentRowId(meta.sourceType, meta.id);
  }

  public upsertPage(record: ExtractionRecord, document: DocumentMeta): number {
    const documentRowId = this.ensureDocument(document);
    this.upsertPageStmt.run(
      documentRowId,
      record.pageNumber,
      hashPageText(record.text),
      record.text,
    );

    const page = this.selectPageStmt.get(documentRowId, record.pageNumber) as
      | { id: number }
      | undefined;

    if (!page) {
      throw new Error(`Page row missing after upsert for doc ${document.id} page ${record.pageNumber}`);
    }

    return page.id;
  }

  public replaceVerseHitsForPage(pageId: number, hits: VerseHit[]): void {
    this.db.exec("BEGIN IMMEDIATE TRANSACTION;");
    try {
      this.clearPageVerseHitsStmt.run(pageId);
      for (const hit of hits) {
        this.insertVerseHitStmt.run(pageId, hit.book, hit.chapter, hit.verse, hit.rawRef);
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  public appendVerseHit(pageId: number, hit: VerseHit): void {
    this.insertVerseHitStmt.run(pageId, hit.book, hit.chapter, hit.verse, hit.rawRef);
  }

  public listPages(sourceType?: string): StoredPage[] {
    const query = sourceType
      ? `
      SELECT p.id, d.doc_id AS doc_id, p.page_num, p.text
      FROM pages p
      INNER JOIN source_documents d ON d.id = p.document_id
      WHERE d.source_type = ?
      ORDER BY d.doc_id, p.page_num;
    `
      : `
      SELECT p.id, d.doc_id AS doc_id, p.page_num, p.text
      FROM pages p
      INNER JOIN source_documents d ON d.id = p.document_id
      ORDER BY d.doc_id, p.page_num;
    `;

    const stmt = this.db.prepare(query);

    const rows = (sourceType ? stmt.all(sourceType) : stmt.all()) as unknown as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      id: Number(row.id),
      documentId: String(row.doc_id ?? ""),
      pageNumber: Number(row.page_num),
      text: String(row.text ?? ""),
    }));
  }

  public listVerseHits(sourceType?: string): StoredVerseHit[] {
    const query = sourceType
      ? `
      SELECT
        vh.book,
        vh.chapter,
        vh.verse,
        vh.raw_ref AS rawRef,
        d.doc_id AS documentId,
        p.page_num AS pageNumber,
        d.title AS title
      FROM verse_hits vh
      INNER JOIN pages p ON p.id = vh.page_id
      INNER JOIN source_documents d ON d.id = p.document_id
      WHERE d.source_type = ?
      ORDER BY vh.book, vh.chapter, vh.verse, d.doc_id, p.page_num;
    `
      : `
      SELECT
        vh.book,
        vh.chapter,
        vh.verse,
        vh.raw_ref AS rawRef,
        d.doc_id AS documentId,
        p.page_num AS pageNumber,
        d.title AS title
      FROM verse_hits vh
      INNER JOIN pages p ON p.id = vh.page_id
      INNER JOIN source_documents d ON d.id = p.document_id
      ORDER BY vh.book, vh.chapter, vh.verse, d.doc_id, p.page_num;
    `;

    const stmt = this.db.prepare(query);

    const rows = (sourceType ? stmt.all(sourceType) : stmt.all()) as unknown as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      book: String(row.book ?? ""),
      chapter: Number(row.chapter),
      verse: Number(row.verse),
      rawRef: String(row.rawRef ?? ""),
      documentId: String(row.documentId ?? ""),
      pageNumber: Number(row.pageNumber),
      title: String(row.title ?? ""),
    }));
  }

  public listDocuments(sourceType?: string): StoredDocument[] {
    const query = sourceType
      ? `
      SELECT d.doc_id AS documentId, d.title, d.tags, d.hash
      FROM source_documents d
      WHERE d.source_type = ?
      ORDER BY d.doc_id;
    `
      : `
      SELECT d.doc_id AS documentId, d.title, d.tags, d.hash
      FROM source_documents d
      ORDER BY d.doc_id;
    `;

    const stmt = this.db.prepare(query);
    const rows = (sourceType ? stmt.all(sourceType) : stmt.all()) as unknown as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      documentId: String(row.documentId ?? ""),
      title: String(row.title ?? ""),
      tags: deserializeDocumentTags(row.tags),
      ...(row.hash ? { hash: String(row.hash) } : {}),
    }));
  }

  private getDocumentRowId(sourceType: string, docId: string): number {
    const stmt = this.db.prepare(
      "SELECT id FROM source_documents WHERE source_type = ? AND doc_id = ?;",
    );
    const row = stmt.get(sourceType, docId) as { id: number } | undefined;
    if (!row) {
      throw new Error(
        `Could not locate source document row for source_type ${sourceType} and doc_id ${docId}`,
      );
    }
    return row.id;
  }

  public saveChapters(
    sourceType: string,
    docId: string,
    chapters: Array<{
      title: string;
      printedPage: number;
      resolvedPdfPage: number | null;
      confidence: number;
      extractionSource: string;
    }>,
  ): void {
    const documentRowId = this.getDocumentRowId(sourceType, docId);
    const createdAt = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE TRANSACTION;");
    try {
      // Clear existing chapters for this document
      this.db.prepare("DELETE FROM chapters WHERE document_id = ?;").run(documentRowId);

      // Insert new chapters
      for (const chapter of chapters) {
        this.insertChapterStmt.run(
          documentRowId,
          chapter.title,
          chapter.printedPage,
          chapter.resolvedPdfPage ?? null,
          chapter.confidence,
          chapter.extractionSource,
          createdAt,
        );
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  public getChapters(sourceType: string, docId: string): StoredChapter[] {
    const rows = this.selectChaptersStmt.all(sourceType, docId) as unknown as Array<
      Record<string, unknown>
    >;

    return rows.map((row) => ({
      id: Number(row.id),
      documentId: String(row.documentId ?? ""),
      title: String(row.title ?? ""),
      printedPage: Number(row.printedPage),
      resolvedPdfPage: row.resolvedPdfPage ? Number(row.resolvedPdfPage) : null,
      confidence: Number(row.confidence),
      extractionSource: String(row.extractionSource ?? ""),
      createdAt: String(row.createdAt ?? ""),
    }));
  }
}

function serializeDocumentTags(tags?: string[]): string {
  return JSON.stringify(normalizeDocumentTags(tags));
}

function deserializeDocumentTags(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return normalizeDocumentTags(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return [];
  }
}

function normalizeDocumentTags(tags?: string[]): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const tag of tags ?? []) {
    const trimmed = tag.trim();
    if (!trimmed) {
      continue;
    }

    const key = trimmed.toLocaleLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    normalized.push(trimmed);
  }

  normalized.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }) || left.localeCompare(right));
  return normalized;
}
