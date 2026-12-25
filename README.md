# `@dev-zetta/microprofiler`

Zero-dependency, bounded multi-lane **MicroProfiler** for real-time TypeScript, Electron, Browser, and Node.js games and engines.

## Features

- **Bounded TypedArray Ring Recorder** (`createProfiler`, `ProfileLane`): Struct-of-Arrays circular event buffer (`65,536` events default), static string interning, hashed 53-bit flow IDs, zero allocation when disabled/closed, and safe pause/clear span retirement.
- **Universal WebGL / WebGPU Upload Bandwidth & Scene-Resource Auditor** (`createGpuBandwidthTracker`, `instrumentWebGLContext`, `instrumentWebGPUQueue`): Engine-agnostic interception of `texImage2D`, `texSubImage2D`, `texImage3D`, `texSubImage3D`, `compressedTexImage*`, `bufferData`, `bufferSubData`, `drawArrays*`, `drawElements*`, and WebGPU `GPUQueue.writeTexture` / `writeBuffer`, plus `recordSceneInventory` (`totalNodes`, `disabledNodes`, `totalTextures`, `estimatedVramBytes`, `duplicateAssetLoads`) to expose PCIe staging bottlenecks and built-then-hidden / shadowed pipelines that JS CPU flamegraphs miss.
- **Automated Bottleneck Findings & CI Gates** (`analyzeProfileTrace`, `microprofiler-analyze --fail-on-findings`): Flags `sustained-gpu-upload-bandwidth`, `shadowed-scene-resources`, `duplicate-asset-pipeline`, `gpu-state-reset-churn`, `high-draw-call-rate`, `frame-budget-exceeded`, and `heavy-lifecycle-stall` in CLI output, JSON reports, live `Ctrl+F6` `Diagnostics` view, and offline HTML exports.
- **Multi-Lane Worker & IPC Transports** (`installProfilerPortHost`, `connectProfilerWorker`, `readProfileRequest`, `bestClockAlignment`, `createSupportTraceLeaseController`): Dedicated `MessagePort` and IPC lane coordination with round-trip clock alignment and bounded support trace leases.
- **Offline HTML & Perfetto Chrome Trace Export** (`profilerSnapshotToTrace`, `createProfilerHtml`): Self-contained dark-mode HTML viewer (zero external scripts/network requests) with `Timeline`, `Timers`, `Counters`, `Diagnostics`, and `Logs` tabs, plus standard Chrome Trace JSON (`chrome://tracing` / [Perfetto](https://ui.perfetto.dev/)).
- **Canvas2D Timeline & Framework-Agnostic Overlay UI** (`@dev-zetta/microprofiler/ui`, `@dev-zetta/microprofiler/styles.css`): High-DPI Canvas2D timeline renderer (`drawProfilerTimelineCanvas`, `MicroProfilerTimeline`), multi-lane fragment capture coordinator (`MicroProfilerCaptureClient`), and drop-in DOM overlay (`mountMicroProfilerOverlay`) with `Ctrl+F6` toggle, `Ctrl+P` pause/resume, `2s`/`5s`/`10s`/`30s` timed captures, and filters.
- **Node / Electron Host & CLI Analyzer** (`@dev-zetta/microprofiler/node`, `microprofiler-analyze`): Event-loop p95 / CPU / RSS host sampler (`HostMicroProfiler`), atomic report writer (`writeProfilePair`), worker off-thread exporter (`saveDesktopProfile`, `@dev-zetta/microprofiler/export-worker`), and trace analyzer.

## Installation

### Option A: GitHub Packages

Configure `@dev-zetta` to resolve from GitHub Packages in `.npmrc`:

```ini
@dev-zetta:registry=https://npm.pkg.github.com
```

Then install:

```bash
npm install @dev-zetta/microprofiler
```

### Option B: Direct GitHub Tag (Works Without Registry Auth)

```bash
npm install git+https://github.com/dev-zetta/microprofiler.git#v0.2.0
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

### 2. Universal WebGL / WebGPU Upload Bandwidth & Scene Resource Auditing

Works with PixiJS, Babylon.js, Three.js, PlayCanvas, or raw WebGL1/WebGL2/WebGPU:

```ts
import {
  ProfileLane,
  createGpuBandwidthTracker,
  instrumentWebGLContext,
  instrumentWebGPUQueue,
} from "@dev-zetta/microprofiler";

const rendererLane = new ProfileLane({
  id: "renderer",
  processName: "Game",
  threadName: "Renderer",
});

const gpuTracker = createGpuBandwidthTracker(rendererLane);

// Attach once when the WebGL context or WebGPU device.queue is created:
instrumentWebGLContext(gl, gpuTracker);
// Or for WebGPU:
// instrumentWebGPUQueue(device.queue, gpuTracker);

// Record cold scene/map load spans and post-load resource inventory:
const loadSpan = rendererLane.begin("lifecycle", "Load map");
try {
  await loadScene();
  gpuTracker.recordSceneInventory({
    totalNodes: scene.meshes.length,
    activeNodes: scene.meshes.filter((m) => m.isEnabled()).length,
    totalTextures: scene.textures.length,
  });
} finally {
  rendererLane.end(loadSpan);
}

// Call once at the end of every render frame (zero-allocation scalar flush):
function onEndFrame(frameId: number) {
  gpuTracker.flushFrame(frameId);
}
```

### 3. Framework-Agnostic In-Game Overlay (`Ctrl+F6`)

```ts
import { mountMicroProfilerOverlay } from "@dev-zetta/microprofiler/ui";

const overlay = mountMicroProfilerOverlay({
  title: "Game MicroProfiler",
  getBridge: () => ({
    profileLocal: (req) => rendererLane.request(req),
  }),
});
```

### 4. CLI Trace Analysis & Automated Bottleneck Quality Gates

```bash
npx microprofiler-analyze capture.trace.json
npx microprofiler-analyze capture.trace.json --json

# Fail CI when architectural/GPU bandwidth bottlenecks are detected:
npx microprofiler-analyze capture.trace.json \
  --fail-on-findings \
  --max-gpu-upload-mbps=8 \
  --max-gpu-upload-kb-per-frame=256 \
  --max-disabled-nodes=16
```

## License

MIT © Gabriel Max
