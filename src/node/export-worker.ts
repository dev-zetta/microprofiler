// SPDX-License-Identifier: MIT
import { parentPort } from "node:worker_threads";
import type { ProfilerSnapshot } from "../types.ts";
import { type WriteProfilePairOptions, writeProfilePair } from "./write-report.ts";

parentPort?.once(
  "message",
  async (request: {
    readonly directory: string;
    readonly snapshot: ProfilerSnapshot;
    readonly options?: WriteProfilePairOptions;
  }) => {
    try {
      const files = await writeProfilePair(request.directory, request.snapshot, request.options);
      parentPort?.postMessage({ ok: true, files });
    } catch {
      parentPort?.postMessage({
        ok: false,
        message: "Could not save the capture to the selected directory.",
      });
    }
  },
);
