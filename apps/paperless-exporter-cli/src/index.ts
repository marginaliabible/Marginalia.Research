#!/usr/bin/env node

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ora from "ora";
import { PAPERLESS_SOURCE_TYPE, PaperlessClient } from "@marginalia/research-load-paperless";
import { PaperlessExtractOrchestrator } from "@marginalia/research-extract-paperless";
import { PaperlessTransformOrchestrator } from "@marginalia/research-transform-paperless";
import {
	exportAdaptiveShards,
	SqliteCheckpointStore,
	SqliteResearchRepository,
	openResearchDatabase,
} from "@marginalia/research-transform";

interface CliOptions {
	paperlessUrl: string;
	paperlessPublicUrl: string;
	apiToken: string;
	dbPath: string;
	outputDir: string;
	stage: "load" | "extract" | "transform" | "export" | "all";
	resume: boolean;
	searchQuery: string | undefined;
	searchTags: string[];
	searchExcludeTags: string[];
	extractTags: string[];
	bookThresholdBytes: number;
	chapterThresholdBytes: number;
	includeChapters: boolean;
	prettyPrint: boolean;
}

async function main(): Promise<void> {
	const options = parseCliOptions(process.argv.slice(2));
	const db = openResearchDatabase(options.dbPath);
	const repository = new SqliteResearchRepository(db);
	const checkpoints = new SqliteCheckpointStore(db);
	const client = new PaperlessClient({
		baseUrl: options.paperlessUrl,
		apiToken: options.apiToken,
	});

	const shouldRunExtract =
		options.stage === "load" || options.stage === "extract" || options.stage === "all";
	const shouldRunTransform = options.stage === "transform" || options.stage === "all";
	const shouldRunExport = options.stage === "export" || options.stage === "all";

	if (!options.resume) {
		db.exec("DELETE FROM checkpoints;");
	}

	if (shouldRunExtract) {
		const extract = new PaperlessExtractOrchestrator();
		const spinner = ora("Extract: connecting to Paperless...").start();
		let extractedPages = 0;
		let processedDocs = 0;
		let skipCurrent = false;
		let currentDocTitle = "";

		const cleanupStdin = setupSkipKeyListener(() => {
			skipCurrent = true;
			spinner.text = `Extract: skipping '${currentDocTitle}'...`;
		});

		try {
			const extractResult = await extract.run(
				client,
				{
					async upsertPage(record, document): Promise<void> {
						repository.upsertPage(record, document);
						extractedPages += 1;
						spinner.text = `Extract: '${document.title}' — ${processedDocs} docs, ${extractedPages} pages`;
					},
				},
				checkpoints,
				{
					searchQuery: options.searchQuery,
					searchTags: options.searchTags,
					searchExcludeTags: options.searchExcludeTags,
					extractTags: options.extractTags,
					onDocumentStart(document) {
						skipCurrent = false;
						currentDocTitle = document.title;
						spinner.text = `Extract: '${document.title}'... [s = skip]`;
					},
					onDocumentComplete(_document, _pageCount) {
						processedDocs += 1;
					},
					shouldSkipCurrentDocument: () => skipCurrent,
				},
			);

			spinner.stop();
			console.log(
				`Extracted ${extractResult.extractedPages} pages from ${extractResult.processedDocuments} documents (${extractResult.skippedDocuments} skipped).`,
			);
		} finally {
			cleanupStdin();
		}
	}

	if (shouldRunTransform) {
		const transform = new PaperlessTransformOrchestrator();
		const spinner = ora("Transform: loading pages...").start();

		const transformResult = await transform.run(repository, {
			includeChapters: options.includeChapters,
			onPhase(phase, processed, total) {
				if (phase === "toc") {
					spinner.text = `Transform TOC: ${processed}/${total} documents`;
					return;
				}

				spinner.text = `Transform: ${processed}/${total} pages`;
			},
			onPage(processed, total) {
				spinner.text = `Transform: ${processed}/${total} pages`;
			},
		});

		spinner.stop();
		console.log(`Transformed ${transformResult.transformedPages} pages into verse hits.`);
	}

	if (shouldRunExport) {
		const spinner = ora("Export: writing shards...").start();

		const hits = repository.listVerseHits(PAPERLESS_SOURCE_TYPE);
		const documents = repository.listDocuments(PAPERLESS_SOURCE_TYPE);
		const paperlessPublicUrl = stripTrailingSlash(options.paperlessPublicUrl);
		const resources = await exportAdaptiveShards(hits, documents, {
			outputDir: options.outputDir,
			sourceMetadata: {
				name: PAPERLESS_SOURCE_TYPE,
				documentStoreAddress: `${paperlessPublicUrl}/api/documents/{documentId}/preview/#page={pageNumber}`,
			},
			bookThresholdBytes: options.bookThresholdBytes,
			chapterThresholdBytes: options.chapterThresholdBytes,
			prettyPrint: options.prettyPrint,
		}, options.includeChapters ? repository : undefined, options.includeChapters ? PAPERLESS_SOURCE_TYPE : undefined);

		spinner.stop();
		console.log(`Exported ${resources.shards.length} shard files.`);
	}

	db.close();
}

function parseCliOptions(args: string[]): CliOptions {
	const map = new Map<string, string>();
	const flags = new Set<string>();
	const lists = new Map<string, string[]>();

	const valueKeys = new Set([
		"--paperless-url",
		"--paperless-public-url",
		"--api-token",
		"--db-path",
		"--output-dir",
		"--stage",
		"--book-threshold",
		"--chapter-threshold",
		"--search-query",
	]);
	const multiValueKeys = new Set(["--search-tags", "--search-exclude-tags", "--extract-tags"]);
	const booleanKeys = new Set(["--restart", "--no-chapters"]);
	const allKnownKeys = new Set([...valueKeys, ...multiValueKeys, ...booleanKeys]);

	for (let index = 0; index < args.length; index += 1) {
		const token = args[index];
		if (!token.startsWith("--")) {
			continue;
		}

		if (!allKnownKeys.has(token)) {
			throw new Error(`Unknown option: ${token}`);
		}

		const next = args[index + 1];
		if (booleanKeys.has(token)) {
			flags.add(token);
			continue;
		}

		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for option: ${token}`);
		}

		if (multiValueKeys.has(token)) {
			const values = token === "--extract-tags" ? splitCsvValues(next) : [next];
			const existing = lists.get(token) ?? [];
			existing.push(...values);
			lists.set(token, existing);
		} else {
			map.set(token, next);
		}
		index += 1;
	}

	if (flags.size > 0) {
		for (const key of flags) {
			if (!booleanKeys.has(key)) {
				throw new Error(`Unsupported flag: ${key}`);
			}
		}
	}

	const paperlessUrl =
		map.get("--paperless-url") ?? process.env.PAPERLESS_URL ?? "http://127.0.0.1:8000/";
	const apiToken = map.get("--api-token") ?? process.env.PAPERLESS_TOKEN;
	if (!apiToken) {
		throw new Error("API token is required. Provide --api-token or PAPERLESS_TOKEN.");
	}

	const stageRaw = (map.get("--stage") ?? "all") as CliOptions["stage"];
	if (!["load", "extract", "transform", "export", "all"].includes(stageRaw)) {
		throw new Error(`Unsupported stage value: ${stageRaw}`);
	}

	const restartFlag = flags.has("--restart");
	const resume = restartFlag ? false : true;
	const includeChapters = !flags.has("--no-chapters");

	return {
		paperlessUrl,
		paperlessPublicUrl: map.get("--paperless-public-url") ?? paperlessUrl,
		apiToken,
		dbPath: map.get("--db-path") ?? join(resolveCliAppDir(import.meta.url), "research.db"),
		outputDir: map.get("--output-dir") ?? join(resolveCliAppDir(import.meta.url), "output"),
		stage: stageRaw,
		resume,
		searchQuery: map.get("--search-query"),
		searchTags: lists.get("--search-tags") ?? [],
		searchExcludeTags: lists.get("--search-exclude-tags") ?? [],
		extractTags: lists.get("--extract-tags") ?? [],
		bookThresholdBytes: toPositiveInt(map.get("--book-threshold"), 500_000),
		chapterThresholdBytes: toPositiveInt(map.get("--chapter-threshold"), 500_000),
		includeChapters,
		prettyPrint: process.env.PRETTY_PRINT_JSON === "true",
	};
}

function splitCsvValues(value: string): string[] {
	return value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
}

function resolveCliAppDir(moduleUrl: string): string {
	const modulePath = fileURLToPath(moduleUrl);
	return dirname(dirname(modulePath));
}

function stripTrailingSlash(value: string): string {
	return value.replace(/\/+$/, "");
}

function toPositiveInt(value: string | undefined, fallback: number): number {
	if (!value) {
		return fallback;
	}

	const parsed = Number.parseInt(value, 10);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new Error(`Invalid positive integer value: ${value}`);
	}

	return parsed;
}

function setupSkipKeyListener(onSkip: () => void): () => void {
	const stdin = process.stdin;
	if (!stdin.isTTY) {
		return () => {};
	}

	stdin.setRawMode(true);
	stdin.resume();

	const listener = (key: Buffer): void => {
		const char = key.toString();
		if (char === "s" || char === "S") {
			onSkip();
		} else if (char === "\u0003") {
			// Ctrl+C — restore terminal and exit
			stdin.setRawMode(false);
			stdin.pause();
			process.exit(1);
		}
	};

	stdin.on("data", listener);

	return () => {
		stdin.off("data", listener);
		stdin.setRawMode(false);
		stdin.pause();
	};
}

main().catch((error: unknown) => {
	const message = error instanceof Error ? error.message : String(error);
	console.error(message);
	if (error instanceof Error && error.cause != null) {
		console.error("Caused by:", error.cause);
	}
	process.exitCode = 1;
});
