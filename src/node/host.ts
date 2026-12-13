// SPDX-License-Identifier: MIT
import { readFile } from "node:fs/promises";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Worker } from "node:worker_threads";
import {
  analyzeProfileTrace,
  type TraceAnalysisOptions,
  type TraceAnalysisReport,
} from "../analyze.ts";
import {
  ProfileLane,
  type ProfileLaneContext,
  type ProfileRequest,
  type ProfileResponse,
} from "../lane.ts";
import type { ChromeTraceDocument } from "../trace.ts";
import type { ProfilerSnapshot } from "../types.ts";
import type { WriteProfilePairOptions } from "./write-report.ts";

export interface HostMicroProfilerOptions {
  readonly context?: Partial<ProfileLaneContext>;
  readonly capacity?: number;
  readonly sampleIntervalMs?: number;
  readonly counterPrefix?: string;
}

export class HostMicroProfiler {
  readonly #lane: ProfileLane;
  readonly #sampleIntervalMs: number;
  readonly #counterPrefix: string;
  #interval?: ReturnType<typeof setInterval>;
  #stopSampling?: () => void;

  constructor(options: HostMicroProfilerOptions = {}) {
    this.#lane = new ProfileLane(
      {
        id: options.context?.id ?? "host",
        processName: options.context?.processName ?? "Electron Host",
        threadName: options.context?.threadName ?? "Electron host",
        processId: options.context?.processId ?? 3,
        threadId: options.context?.threadId ?? 1,
      },
      options.capacity ?? 2048,
    );
    this.#sampleIntervalMs = options.sampleIntervalMs ?? 1_000;
    this.#counterPrefix = options.counterPrefix ?? "Electron";
  }

  request(request: ProfileRequest): ProfileResponse {
    const reply = this.#lane.request(request);
    if (this.#lane.recording && !this.#interval) this.#sample();
    if (!this.#lane.recording) this.#stopSampling?.();
    return reply;
  }

  stop(): void {
    const session = this.#lane.session;
    if (session) this.request({ version: 1, session, requestId: 1, action: "stop" });
  }

  fault(message = "Desktop runtime fault"): void {
    this.#lane.log("error", message);
  }

  #sample(): void {
    const delay = monitorEventLoopDelay({ resolution: 20 });
    const lane = this.#lane;
    const prefix = this.#counterPrefix;
    let cpu = process.cpuUsage();
    let time = performance.now();
    delay.enable();
    this.#interval = setInterval(() => {
      const nextCpu = process.cpuUsage();
      const now = performance.now();
      const memory = process.memoryUsage();
      const cpuMs = (nextCpu.user + nextCpu.system - cpu.user - cpu.system) / 1_000;
      lane.counter("host", `${prefix} CPU`, (100 * cpuMs) / Math.max(1, now - time), "%");
      lane.counter("host", `${prefix} RSS`, memory.rss, "bytes");
      lane.counter("host", `${prefix} heap used`, memory.heapUsed, "bytes");
      if (delay.count > 0) {
        lane.counter("host", "Event loop delay p95", delay.percentile(95) / 1_000_000, "ms");
      }
      cpu = nextCpu;
      time = now;
      delay.reset();
    }, this.#sampleIntervalMs);
    this.#interval.unref();
    this.#stopSampling = () => {
      clearInterval(this.#interval);
      this.#interval = undefined;
      this.#stopSampling = undefined;
      delay.disable();
    };
  }
}

export type ProfileExportReply =
  | { readonly ok: true; readonly files: { readonly html: string; readonly trace: string } }
  | { readonly ok: false; readonly message: string };

export function saveDesktopProfile(
  entry: string | URL,
  directory: string,
  snapshot: ProfilerSnapshot,
  options: WriteProfilePairOptions & { readonly timeoutMs?: number } = {},
): Promise<ProfileExportReply> {
  const { timeoutMs = 15_000, ...writeOptions } = options;
  return new Promise((resolve) => {
    const worker = new Worker(entry, {
      resourceLimits: {
        codeRangeSizeMb: 32,
        maxOldGenerationSizeMb: 192,
        maxYoungGenerationSizeMb: 8,
      },
    });
    const finish = (result: ProfileExportReply) => {
      clearTimeout(timer);
      resolve(result);
      void worker.terminate().catch(() => {});
    };
    const unavailable = () =>
      finish({ ok: false, message: "The profile export worker could not complete." });
    const timer = setTimeout(unavailable, timeoutMs);
    worker.once("message", finish);
    worker.once("error", unavailable);
    worker.once("exit", unavailable);
    try {
      worker.postMessage({ directory, snapshot, options: writeOptions });
    } catch {
      unavailable();
    }
  });
}

export async function analyzeProfileTraceFile(
  filePath: string,
  options: TraceAnalysisOptions = {},
): Promise<TraceAnalysisReport> {
  const document = JSON.parse(
    await readFile(path.resolve(filePath), "utf8"),
  ) as ChromeTraceDocument;
  return analyzeProfileTrace(document, options);
}
