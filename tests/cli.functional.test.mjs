import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  SqliteCheckpointStore,
  SqliteResearchRepository,
  openResearchDatabase,
} from "../packages/Marginalia.Research.Transform/dist/index.js";
import { PAPERLESS_SOURCE_TYPE } from "../packages/Marginalia.Research.Load.Paperless/dist/index.js";

const currentFilePath = fileURLToPath(import.meta.url);
const testsDir = dirname(currentFilePath);
const repoRoot = resolve(testsDir, "..");
const cliPath = join(repoRoot, "apps", "paperless-exporter-cli", "dist", "index.js");

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      PAPERLESS_URL: "http://127.0.0.1:9999",
    },
  });
}

async function fileExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

test("CLI transform stage processes pages and --restart clears checkpoints", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-cli-transform-"));
  const dbPath = join(dir, "research.db");
  const outputDir = join(dir, "output");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);
    const checkpoints = new SqliteCheckpointStore(db);

    repository.upsertPage(
      { documentId: "doc-1", pageNumber: 1, text: "Romans 10:9" },
      { id: "doc-1", sourceType: PAPERLESS_SOURCE_TYPE, title: "Doc 1" },
    );
    await checkpoints.markCompleted(PAPERLESS_SOURCE_TYPE, "doc-1", "extract");
    db.close();

    const run = runCli([
      "--api-token",
      "token",
      "--db-path",
      dbPath,
      "--output-dir",
      outputDir,
      "--stage",
      "transform",
      "--restart",
    ]);

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Transformed 1 pages into verse hits\./);

    const resourcesPath = join(outputDir, "resources.json");
    assert.equal(await fileExists(resourcesPath), false);

    const verifyDb = openResearchDatabase(dbPath);
    const row = verifyDb
      .prepare("SELECT COUNT(1) AS count FROM checkpoints;")
      .get();
    assert.equal(Number(row.count), 0);
    verifyDb.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI export stage uses threshold flags to escalate shard scope", async () => {
  const dir = await mkdtemp(join(tmpdir(), "marginalia-cli-export-"));
  const dbPath = join(dir, "research.db");
  const outputDir = join(dir, "output");

  try {
    const db = openResearchDatabase(dbPath);
    const repository = new SqliteResearchRepository(db);

    repository.upsertPage(
      { documentId: "doc-2", pageNumber: 1, text: "Romans 10:8,9" },
      { id: "doc-2", sourceType: PAPERLESS_SOURCE_TYPE, title: "Doc 2" },
    );
    db.close();

    const transformRun = runCli([
      "--api-token",
      "token",
      "--db-path",
      dbPath,
      "--output-dir",
      outputDir,
      "--stage",
      "transform",
    ]);

    assert.equal(transformRun.status, 0, transformRun.stderr);

    const exportRun = runCli([
      "--api-token",
      "token",
      "--db-path",
      dbPath,
      "--output-dir",
      outputDir,
      "--stage",
      "export",
      "--book-threshold",
      "1",
      "--chapter-threshold",
      "1",
      "--paperless-public-url",
      "https://paperless.example.com",
    ]);

    assert.equal(exportRun.status, 0, exportRun.stderr);
    assert.match(exportRun.stdout, /Exported 2 shard files\./);

    const resourcesPath = join(outputDir, "resources.json");
    const resources = JSON.parse(await readFile(resourcesPath, "utf8"));

    assert.equal(Array.isArray(resources.shards), true);
    assert.equal(resources.shards.length, 2);
    assert.equal(resources.shards.every((shard) => shard.scope === "verse"), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI treats old search flags as unknown options", () => {
  const run = runCli([
    "--api-token",
    "token",
    "--query",
    "Romans",
  ]);

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Unknown option: --query/);
});

test("CLI fails fast for unknown options", () => {
  const run = runCli([
    "--api-token",
    "token",
    "--totally-unknown",
    "x",
  ]);

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Unknown option: --totally-unknown/);
});
