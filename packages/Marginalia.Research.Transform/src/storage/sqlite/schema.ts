import { DatabaseSync } from "node:sqlite";

export const CURRENT_SCHEMA_VERSION = "5";

export function initializeSchema(db: DatabaseSync): void {
  db.exec("PRAGMA journal_mode=WAL;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_documents (
      id INTEGER PRIMARY KEY,
      source_type TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      title TEXT NOT NULL,
      tags TEXT,
      hash TEXT,
      added_date TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      UNIQUE(source_type, doc_id)
    );

    CREATE TABLE IF NOT EXISTS pages (
      id INTEGER PRIMARY KEY,
      document_id INTEGER NOT NULL,
      page_num INTEGER NOT NULL,
      text_hash TEXT NOT NULL,
      text TEXT NOT NULL,
      UNIQUE(document_id, page_num),
      FOREIGN KEY(document_id) REFERENCES source_documents(id)
    );

    CREATE INDEX IF NOT EXISTS idx_pages_text_hash ON pages(text_hash);

    CREATE TABLE IF NOT EXISTS verse_hits (
      id INTEGER PRIMARY KEY,
      page_id INTEGER NOT NULL,
      book TEXT NOT NULL,
      chapter INTEGER NOT NULL,
      verse INTEGER NOT NULL,
      raw_ref TEXT NOT NULL,
      FOREIGN KEY(page_id) REFERENCES pages(id)
    );

    CREATE TABLE IF NOT EXISTS checkpoints (
      source_type TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      PRIMARY KEY(source_type, doc_id, stage)
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id INTEGER PRIMARY KEY,
      document_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      printed_page INTEGER NOT NULL,
      resolved_pdf_page INTEGER,
      confidence REAL NOT NULL,
      extraction_source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(document_id) REFERENCES source_documents(id)
    );

    CREATE INDEX IF NOT EXISTS idx_chapters_document_id ON chapters(document_id);
  `);

  ensureSourceDocumentsTagsColumn(db);
  ensureSourceDocumentsHashColumn(db);

  const upsertSchemaVersion = db.prepare(`
    INSERT INTO schema_meta (key, value)
    VALUES ('schema_version', ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value;
  `);
  upsertSchemaVersion.run(CURRENT_SCHEMA_VERSION);
}

function ensureSourceDocumentsTagsColumn(db: DatabaseSync): void {
  const rows = db.prepare("PRAGMA table_info(source_documents);").all() as Array<{
    name?: string;
  }>;

  const hasTagsColumn = rows.some((row) => row.name === "tags");
  if (!hasTagsColumn) {
    db.exec("ALTER TABLE source_documents ADD COLUMN tags TEXT;");
  }
}

function ensureSourceDocumentsHashColumn(db: DatabaseSync): void {
  const rows = db.prepare("PRAGMA table_info(source_documents);").all() as Array<{
    name?: string;
  }>;

  const hasHashColumn = rows.some((row) => row.name === "hash");
  if (!hasHashColumn) {
    db.exec("ALTER TABLE source_documents ADD COLUMN hash TEXT;");
  }
}
