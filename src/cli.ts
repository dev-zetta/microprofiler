#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeProfileTrace,
  formatTraceAnalysisText,
  type TraceAnalysisOptions,
} from "./analyze.ts";
import type { ChromeTraceDocument } from "./trace.ts";

function parseNumericFlag(argv: readonly string[], prefix: string): number | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith(`${prefix}=`)) {
      const parsed = Number(arg.slice(prefix.length + 1));
      if (Number.isFinite(parsed)) return parsed;
    } else if (arg === prefix && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

const FLAGS_WITH_VALUE = new Set([
  "--max-gpu-upload-mbps",
  "--max-gpu-upload-kb-per-frame",
  "--max-disabled-nodes",
  "--frame-budget-ms",
]);

export async function runAnalyzeCli(argv = process.argv.slice(2)): Promise<void> {
  const json = argv.includes("--json");
  const failOnFindings = argv.includes("--fail-on-findings");
  const failOnCritical = argv.includes("--fail-on-critical");

  let filename: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (FLAGS_WITH_VALUE.has(arg)) {
      i += 1;
      continue;
    }
    if (!arg.startsWith("--")) {
      filename = arg;
      break;
    }
  }

  if (!filename) {
    throw new Error(
      "usage: microprofiler-analyze <trace.json> [--json] [--fail-on-findings|--fail-on-critical] [--max-gpu-upload-mbps=<n>] [--max-gpu-upload-kb-per-frame=<n>] [--max-disabled-nodes=<n>] [--frame-budget-ms=<n>]",
    );
  }

  const maxUploadMbps = parseNumericFlag(argv, "--max-gpu-upload-mbps");
  const maxUploadKbPerFrame = parseNumericFlag(argv, "--max-gpu-upload-kb-per-frame");
  const maxDisabledNodes = parseNumericFlag(argv, "--max-disabled-nodes");
  const frameBudgetMs = parseNumericFlag(argv, "--frame-budget-ms");

  const options: TraceAnalysisOptions = {
    ...(maxUploadMbps !== undefined
      ? { warnGpuUploadMbps: maxUploadMbps, criticalGpuUploadMbps: maxUploadMbps * 2 }
      : {}),
    ...(maxUploadKbPerFrame !== undefined
      ? {
          warnGpuUploadBytesPerFrame: maxUploadKbPerFrame * 1024,
          criticalGpuUploadBytesPerFrame: maxUploadKbPerFrame * 2048,
        }
      : {}),
    ...(maxDisabledNodes !== undefined ? { warnDisabledNodeCount: maxDisabledNodes } : {}),
    ...(frameBudgetMs !== undefined ? { frameBudgetMs } : {}),
  };

  const trace = JSON.parse(await readFile(path.resolve(filename), "utf8")) as ChromeTraceDocument;
  const report = analyzeProfileTrace(trace, options);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTraceAnalysisText(report));
  }

  if (failOnCritical && report.bottleneckFindings.some((f) => f.severity === "critical")) {
    process.exitCode = 2;
  } else if (
    failOnFindings &&
    report.bottleneckFindings.some((f) => f.severity === "warn" || f.severity === "critical")
  ) {
    process.exitCode = 2;
  }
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
