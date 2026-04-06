#!/usr/bin/env node

// Suppress the ExperimentalWarning emitted by node:sqlite before the module loads.
// We use a dynamic import so this override is in place before node:sqlite is evaluated.
const original = process.emitWarning.bind(process);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(process as any).emitWarning = (warning: unknown, ...args: unknown[]): void => {
	if (typeof warning === "string" && warning.startsWith("SQLite")) return;
	(original as (w: unknown, ...a: unknown[]) => void)(warning, ...args);
};

await import("./index.js");
