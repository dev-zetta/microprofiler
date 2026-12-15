#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { realpathSync } from "node:fs";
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

function isMainModule(entry: string | undefined): boolean {
  if (!entry) return false;
  try {
    // npm's POSIX bin is a symlink, while Node resolves the module's real path.
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule(process.argv[1])) {
  runAnalyzeCli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
