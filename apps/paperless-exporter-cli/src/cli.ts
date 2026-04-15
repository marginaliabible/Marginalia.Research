#!/usr/bin/env node

// Re-exec with a 4 GB heap limit. Large PDFs require more than Node's default ~1.5 GB heap.
if (!process.execArgv.includes("--max-old-space-size=4096")) {
	const { spawnSync } = await import("node:child_process");
	const result = spawnSync(
		process.execPath,
		["--max-old-space-size=4096", ...process.argv.slice(1)],
		{ stdio: "inherit" },
	);
	process.exit(result.status ?? 1);
}

// Suppress the ExperimentalWarning emitted by node:sqlite before the module loads.
// We use a dynamic import so this override is in place before node:sqlite is evaluated.
const original = process.emitWarning.bind(process);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(process as any).emitWarning = (warning: unknown, ...args: unknown[]): void => {
	if (typeof warning === "string" && warning.startsWith("SQLite")) return;
	(original as (w: unknown, ...a: unknown[]) => void)(warning, ...args);
};

await import("./index.js");
