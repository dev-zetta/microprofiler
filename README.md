# `@dev-zetta/microprofiler`

Zero-dependency, bounded multi-lane **MicroProfiler** for real-time TypeScript, Electron, Browser, and Node.js games and engines.

## Features

- **Bounded TypedArray Ring Recorder** (`createProfiler`, `ProfileLane`): Struct-of-Arrays circular event buffer (`65,536` events default), static string interning, hashed 53-bit flow IDs, zero allocation when disabled/closed, and safe pause/clear span retirement.
- **Universal WebGL / WebGPU Pipeline, Bandwidth, Texture-Fragmentation & Hardware GPU Timer Auditor** (`attachUniversalGpuDiagnostics`, `createGpuBandwidthTracker`, `instrumentWebGLContext`, `instrumentWebGPUDevice`, `instrumentWebGPUQueue`, `createGpuHardwareTimer`):
  - Engine-agnostic interception across PixiJS, Babylon.js, Three.js, PlayCanvas, or raw WebGL1/WebGL2/WebGPU.
  - WebGL1/WebGL2: `texImage2D/3D`, `texSubImage2D/3D`, `texStorage2D`, `compressedTex*`, `bufferData`, `bufferSubData`, `drawArrays*`, `drawElements*`, `bindFramebuffer` render-pass boundaries, `bindTexture` / `bindVertexArray` / `useProgram` state switches, and `createTexture` / `deleteTexture` live & small (`<= 128px`) texture tracking.
  - WebGPU: `GPUQueue.writeTexture`, `writeBuffer`, and `copyExternalImageToTexture` (`ImageBitmap` / `<canvas>` / `VideoFrame` uploads), plus `GPUDevice.createCommandEncoder` (`beginRenderPass`, `beginComputePass`), `GPURenderBundle` draw/bind accounting (`createRenderBundleEncoder` + `executeBundles`), `setBindGroup`, `setPipeline`, and `createTexture` / `destroy` live & small (`<= 128px`) texture fragmentation tracking.
  - Non-blocking hardware GPU pass duration timer (`createGpuHardwareTimer`) supporting both **WebGPU `timestamp-query`** (ring-buffered `GPUQuerySet` + async `mapAsync`) and **WebGL2 `EXT_disjoint_timer_query_webgl2`** without pipeline stalls.
  - Scene inventory auditing via `recordSceneInventory` (`totalNodes`, `activeNodes`, `disabledNodes`, `totalTextures`, `estimatedVramBytes`, `duplicateAssetLoads`).
- **Automated Bottleneck Findings & CI Gates** (`analyzeProfileTrace`, `microprofiler-analyze --fail-on-findings`): Automatically flags 12 architectural & bandwidth anti-patterns in CLI output, JSON reports, live `Ctrl+F6` `Diagnostics` view, and offline HTML exports:
  - `sustained-gpu-upload-bandwidth` (dynamic PCIe/staging churn)
  - `excessive-render-passes` (offscreen filter / RenderTexture / shadow RTT cascades)
  - `high-bind-group-churn` (bind-group / texture-unit thrashing)
  - `texture-atlas-fragmentation` (hundreds of un-atlased `<= 128px` GPU textures breaking batchers)
  - `excessive-active-scene-nodes` (tens of thousands of JS Sprite/Mesh nodes instead of GPU hardware instancing)
  - `shadowed-scene-resources` & `duplicate-asset-pipeline` (built-then-hidden worlds/layers)
  - `gpu-state-reset-churn`, `high-draw-call-rate`, `vsync-masked-headroom` (60/75/120 Hz VSync hiding multi-ms CPU/GPU waste when not run uncapped), `frame-budget-exceeded`, and `heavy-lifecycle-stall`.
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
npm install git+https://github.com/dev-zetta/microprofiler.git#v0.3.0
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

### 2. One-Call Universal WebGL / WebGPU Pipeline, Bandwidth & Hardware Timer Diagnostics

Works with PixiJS v8, Babylon.js, Three.js, PlayCanvas, or raw WebGL1/WebGL2/WebGPU:

```ts
import {
  ProfileLane,
  attachUniversalGpuDiagnostics,
} from "@dev-zetta/microprofiler";

const rendererLane = new ProfileLane({
  id: "renderer",
  processName: "Game",
  threadName: "Renderer",
});

// Pass either WebGPU `gpuDevice` (request optional `"timestamp-query"` feature when creating device)
// or WebGL1/WebGL2 `gl` context:
const gpuDiag = attachUniversalGpuDiagnostics({
  sink: rendererLane,
  gpuDevice: device, // or gl: glContext
});

// Record cold scene/map load spans and post-load resource inventory:
const loadSpan = rendererLane.begin("lifecycle", "Load map");
try {
  await loadScene();
  gpuDiag.tracker.recordSceneInventory({
    totalNodes: scene.totalNodes,
    activeNodes: scene.activeNodes,
    disabledNodes: scene.disabledNodes,
    totalTextures: gpuDiag.tracker.liveTextureSnapshot().liveTextures,
  });
} finally {
  rendererLane.end(loadSpan);
}

// Around each rendered frame (zero-allocation scalar flush + non-blocking GPU timestamp resolve):
function renderFrame(frameId: number) {
  gpuDiag.beginFrame();
  engine.render();
  gpuDiag.endFrame(frameId);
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

### 4. CLI Trace Analysis & Uncapped Bottleneck Quality Gates

Always benchmark renderer performance **uncapped** (in Electron/Chromium pass `--disable-frame-rate-limit --disable-gpu-vsync`) so display VSync does not mask multi-millisecond draw/RTT waste:

```bash
npx microprofiler-analyze capture.trace.json
npx microprofiler-analyze capture.trace.json --json

# Fail CI when architectural, RTT, fragmentation, VSync-masking, or upload bottlenecks are detected:
npx microprofiler-analyze capture.trace.json \
  --fail-on-findings \
  --require-uncapped \
  --max-gpu-upload-mbps=8 \
  --max-gpu-upload-kb-per-frame=256 \
  --max-render-passes=8 \
  --max-bind-groups=250 \
  --max-small-textures=64 \
  --max-active-nodes=4000 \
  --max-disabled-nodes=16
```

## License

MIT © Gabriel Max
