# `@dev-zetta/microprofiler`

Zero-dependency, bounded multi-lane **MicroProfiler** for real-time TypeScript, Electron, Browser, and Node.js games and engines.

## Features

- **Bounded TypedArray Ring Recorder** (`createProfiler`, `ProfileLane`): Struct-of-Arrays circular event buffer (`65,536` events default), static string interning, hashed 53-bit flow IDs, zero allocation when disabled/closed, and safe pause/clear span retirement.
- **Multi-Lane Worker & IPC Transports** (`installProfilerPortHost`, `connectProfilerWorker`, `readProfileRequest`, `bestClockAlignment`, `createSupportTraceLeaseController`): Dedicated `MessagePort` and IPC lane coordination with round-trip clock alignment and bounded support trace leases.
- **Offline HTML & Perfetto Chrome Trace Export** (`profilerSnapshotToTrace`, `createProfilerHtml`): Self-contained dark-mode HTML viewer (zero external scripts/network requests) and standard Chrome Trace JSON (`chrome://tracing` / [Perfetto](https://ui.perfetto.dev/)).
- **Canvas2D Timeline & Framework-Agnostic Overlay UI** (`@dev-zetta/microprofiler/ui`, `@dev-zetta/microprofiler/styles.css`): High-DPI Canvas2D timeline renderer (`drawProfilerTimelineCanvas`, `MicroProfilerTimeline`), multi-lane fragment capture coordinator (`MicroProfilerCaptureClient`), and drop-in DOM overlay (`mountMicroProfilerOverlay`) with `Ctrl+F6` toggle, `Ctrl+P` pause/resume, `2s`/`5s`/`10s`/`30s` timed captures, and filters.
- **Node / Electron Host & CLI Analyzer** (`@dev-zetta/microprofiler/node`, `microprofiler-analyze`): Event-loop p95 / CPU / RSS host sampler (`HostMicroProfiler`), atomic report writer (`writeProfilePair`), worker off-thread exporter (`saveDesktopProfile`, `@dev-zetta/microprofiler/export-worker`), and trace analyzer (`analyzeProfileTrace`, `npx microprofiler-analyze <capture.trace.json> [--json]`).

## Installation (GitHub Packages)

Configure `@dev-zetta` to resolve from GitHub Packages in `.npmrc`:

```ini
@dev-zetta:registry=https://npm.pkg.github.com
```

Then install:

```bash
npm install @dev-zetta/microprofiler
```

## Quick Start

### 1. Recording Spans, Counters, Flows & Logs

```ts
import { createProfiler, createProfilerLogger } from "@dev-zetta/microprofiler";

export const rendererProfiler = createProfiler({
  context: {
    id: "renderer-main",
    processName: "Game Client",
    threadName: "Renderer main",
    processId: 1,
    threadId: 1,
  },
});

export const logger = createProfilerLogger({ profiler: rendererProfiler });

const token = rendererProfiler.begin("render", "Scene update");
try {
  // frame work...
  rendererProfiler.counter("render", "Draw calls", 142, "count");
} finally {
  rendererProfiler.end(token);
}
```

### 2. Framework-Agnostic In-Game Overlay (`Ctrl+F6`)

```ts
import { ProfileLane } from "@dev-zetta/microprofiler";
import { mountMicroProfilerOverlay } from "@dev-zetta/microprofiler/ui";

const rendererLane = new ProfileLane({
  id: "renderer",
  processName: "Game",
  threadName: "Renderer",
});

const overlay = mountMicroProfilerOverlay({
  title: "Game MicroProfiler",
  getBridge: () => ({
    profileLocal: (req) => rendererLane.request(req),
  }),
});
```

### 3. CLI Trace Analysis

```bash
npx microprofiler-analyze capture.trace.json
npx microprofiler-analyze capture.trace.json --json
```

## License

MIT © Gabriel Max
