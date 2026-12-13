// SPDX-License-Identifier: MIT
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createProfilerHtml } from "../html.ts";
import { profilerSnapshotToTrace } from "../trace.ts";
import type { ProfilerSnapshot } from "../types.ts";

export interface WriteProfilePairOptions {
  readonly prefix?: string;
  readonly title?: string;
}

export async function writeProfilePair(
  directory: string,
  snapshot: ProfilerSnapshot,
  options: WriteProfilePairOptions = {},
): Promise<{ readonly html: string; readonly trace: string }> {
  const root = path.resolve(directory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const prefix = options.prefix ?? "microprofile";
  const title =
    options.title ??
    (typeof snapshot.metadata.application === "string" && snapshot.metadata.application
      ? `${snapshot.metadata.application} MicroProfiler`
      : "MicroProfiler");
  const folder = await mkdtemp(path.join(root, `${prefix}-${stamp}-`));
  const html = path.join(folder, "capture.html");
  const trace = path.join(folder, "capture.trace.json");
  try {
    const document = profilerSnapshotToTrace(snapshot);
    await writeFile(trace, `${JSON.stringify(document)}\n`, { flag: "wx", mode: 0o600 });
    await writeFile(html, createProfilerHtml(document, { title }), { flag: "wx", mode: 0o600 });
    return { html, trace };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}
