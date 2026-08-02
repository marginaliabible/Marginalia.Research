import { DatabaseSync } from "node:sqlite";

export class SqliteCheckpointStore {
  private readonly hasCompletedStmt;
  private readonly markCompletedStmt;

  public constructor(private readonly db: DatabaseSync) {
    this.hasCompletedStmt = this.db.prepare(
      "SELECT COUNT(1) AS count FROM checkpoints WHERE source_type = ? AND doc_id = ? AND stage = ?",
    );

    this.markCompletedStmt = this.db.prepare(`
      INSERT INTO checkpoints (source_type, doc_id, stage, completed_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(source_type, doc_id, stage)
      DO UPDATE SET completed_at = excluded.completed_at;
    `);
  }

  public async hasCompleted(sourceType: string, docId: string, stage: string): Promise<boolean> {
    const row = this.hasCompletedStmt.get(sourceType, docId, stage) as
      | { count: number }
      | undefined;
    return (row?.count ?? 0) > 0;
  }

  public async markCompleted(sourceType: string, docId: string, stage: string): Promise<void> {
    this.markCompletedStmt.run(sourceType, docId, stage, new Date().toISOString());
  }
}
