#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeProfileTrace, formatTraceAnalysisText } from "./analyze.ts";
import type { ChromeTraceDocument } from "./trace.ts";

export async function runAnalyzeCli(argv = process.argv.slice(2)): Promise<void> {
  const json = argv.includes("--json");
  const filename = argv.find((argument) => !argument.startsWith("--"));
  if (!filename) {
    throw new Error("usage: microprofiler-analyze <trace.json> [--json]");
  }
  const trace = JSON.parse(await readFile(path.resolve(filename), "utf8")) as ChromeTraceDocument;
  const report = analyzeProfileTrace(trace);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(formatTraceAnalysisText(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runAnalyzeCli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
