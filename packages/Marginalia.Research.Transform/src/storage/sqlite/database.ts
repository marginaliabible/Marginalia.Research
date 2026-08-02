import { DatabaseSync } from "node:sqlite";
import { initializeSchema } from "./schema.js";

export function openResearchDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  initializeSchema(db);
  return db;
}
