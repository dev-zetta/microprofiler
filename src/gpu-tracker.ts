// SPDX-License-Identifier: MIT

export const GPU_COUNTER_CATEGORY = "gpu";
export const SCENE_COUNTER_CATEGORY = "scene";

export const GPU_UPLOAD_BYTES_COUNTER = "GPU upload bytes";
export const GPU_TEXTURE_UPLOAD_BYTES_COUNTER = "GPU texture upload bytes";
export const GPU_BUFFER_UPLOAD_BYTES_COUNTER = "GPU buffer upload bytes";
export const GPU_UPLOAD_CALLS_COUNTER = "GPU upload calls";
export const GPU_DRAW_CALLS_COUNTER = "GPU draw calls";
export const GPU_RENDER_PASSES_COUNTER = "GPU render passes";
export const GPU_BIND_GROUPS_COUNTER = "GPU bind groups";
export const GPU_PIPELINE_SWITCHES_COUNTER = "GPU pipeline switches";
export const GPU_STATE_RESETS_COUNTER = "GPU state resets";
export const GPU_LIVE_TEXTURES_COUNTER = "GPU live textures";
export const GPU_SMALL_TEXTURES_COUNTER = "GPU small textures";

export const SCENE_TOTAL_NODES_COUNTER = "Scene total nodes";
export const SCENE_ACTIVE_NODES_COUNTER = "Scene active nodes";
export const SCENE_DISABLED_NODES_COUNTER = "Scene disabled nodes";
export const SCENE_TOTAL_VERTICES_COUNTER = "Scene total vertices";
export const SCENE_TEXTURES_COUNTER = "Scene textures";
export const SCENE_ESTIMATED_VRAM_BYTES_COUNTER = "Scene estimated VRAM";
export const SCENE_DUPLICATE_ASSET_LOADS_COUNTER = "Duplicate asset loads";

/** Structural subset shared by `ProfileLane` and `Profiler`. */
export interface ProfilerCounterSink {
  readonly recording?: boolean;
  state?(): { readonly enabled: boolean; readonly paused: boolean };
  counter(
    category: string,
    name: string,
    value: number,
    unit?: string,
    fields?: Readonly<Record<string, number | boolean | string>>,
    frameId?: number,
  ): void;
}

export interface SceneResourceInventory {
  readonly totalNodes?: number;
  readonly activeNodes?: number;
  readonly disabledNodes?: number;
  readonly totalVertices?: number;
  readonly totalTextures?: number;
  readonly estimatedVramBytes?: number;
  readonly duplicateAssetLoads?: number;
}

export interface GpuLiveTextureSnapshot {
  readonly liveTextures: number;
  readonly smallTextures: number;
  readonly estimatedTextureVramBytes: number;
}

export interface GpuFrameBandwidthSample {
  readonly textureUploadBytes: number;
  readonly textureUploadCalls: number;
  readonly bufferUploadBytes: number;
  readonly bufferUploadCalls: number;
  readonly totalUploadBytes: number;
  readonly totalUploadCalls: number;
  readonly drawCalls: number;
  readonly renderPasses: number;
  readonly bindGroupSwitches: number;
  readonly pipelineSwitches: number;
  readonly stateResets: number;
}

export interface GpuBandwidthTotals extends GpuFrameBandwidthSample {
  readonly framesFlushed: number;
}

export interface GpuBandwidthTrackerOptions {
  readonly category?: string;
  readonly sceneCategory?: string;
  readonly emitDrawCalls?: boolean;
  readonly emitPipelineCounters?: boolean;
}

export interface GpuBandwidthTracker {
  recordTextureUpload(bytes: number, calls?: number): void;
  recordBufferUpload(bytes: number, calls?: number): void;
  recordDrawCall(calls?: number): void;
  recordRenderPass(passes?: number): void;
  recordBindGroupSwitch(calls?: number): void;
  recordPipelineSwitch(calls?: number): void;
  recordStateReset(calls?: number): void;
  recordTextureAllocated(estimatedBytes?: number, isSmallTexture?: boolean): void;
  recordTextureFreed(estimatedBytes?: number, isSmallTexture?: boolean): void;
  recordDuplicateAssetLoad(count?: number, frameId?: number): void;
  recordSceneInventory(inventory: SceneResourceInventory, frameId?: number): void;
  /**
   * Emits per-frame GPU counters when the target sink is actively recording and resets per-frame accumulators.
   * Returns total bytes uploaded during the flushed frame without allocating an object on the hot path.
   */
  flushFrame(frameId?: number): number;
  resetTotals(): void;
  frameSnapshot(): GpuFrameBandwidthSample;
  totalsSnapshot(): GpuBandwidthTotals;
  liveTextureSnapshot(): GpuLiveTextureSnapshot;
}

function isSinkRecording(sink: ProfilerCounterSink | null | undefined): boolean {
  if (!sink) return false;
  if (typeof sink.recording === "boolean") return sink.recording;
  if (typeof sink.state === "function") {
    const current = sink.state();
    return current.enabled && !current.paused;
  }
  return true;
}

export function createGpuBandwidthTracker(
  sink?: ProfilerCounterSink | null,
  options: GpuBandwidthTrackerOptions = {},
): GpuBandwidthTracker {
  const gpuCategory = options.category ?? GPU_COUNTER_CATEGORY;
  const sceneCategory = options.sceneCategory ?? SCENE_COUNTER_CATEGORY;
  const emitDrawCalls = options.emitDrawCalls ?? true;
  const emitPipelineCounters = options.emitPipelineCounters ?? true;

  let frameTexBytes = 0;
  let frameTexCalls = 0;
  let frameBufBytes = 0;
  let frameBufCalls = 0;
  let frameDraws = 0;
  let frameRenderPasses = 0;
  let frameBindGroups = 0;
  let framePipelineSwitches = 0;
  let frameStateResets = 0;

  let totalTexBytes = 0;
  let totalTexCalls = 0;
  let totalBufBytes = 0;
  let totalBufCalls = 0;
  let totalDraws = 0;
  let totalRenderPasses = 0;
  let totalBindGroups = 0;
  let totalPipelineSwitches = 0;
  let totalStateResets = 0;
  let framesFlushed = 0;
  let duplicateAssetLoads = 0;

  let liveTextures = 0;
  let smallTextures = 0;
  let liveTextureBytes = 0;

  return {
    recordTextureUpload(bytes: number, calls = 1): void {
      const safeBytes = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameTexBytes += safeBytes;
      frameTexCalls += safeCalls;
      totalTexBytes += safeBytes;
      totalTexCalls += safeCalls;
    },
    recordBufferUpload(bytes: number, calls = 1): void {
      const safeBytes = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameBufBytes += safeBytes;
      frameBufCalls += safeCalls;
      totalBufBytes += safeBytes;
      totalBufCalls += safeCalls;
    },
    recordDrawCall(calls = 1): void {
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameDraws += safeCalls;
      totalDraws += safeCalls;
    },
    recordRenderPass(passes = 1): void {
      const safePasses = Number.isFinite(passes) && passes > 0 ? Math.floor(passes) : 0;
      frameRenderPasses += safePasses;
      totalRenderPasses += safePasses;
    },
    recordBindGroupSwitch(calls = 1): void {
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameBindGroups += safeCalls;
      totalBindGroups += safeCalls;
    },
    recordPipelineSwitch(calls = 1): void {
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      framePipelineSwitches += safeCalls;
      totalPipelineSwitches += safeCalls;
    },
    recordStateReset(calls = 1): void {
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameStateResets += safeCalls;
      totalStateResets += safeCalls;
    },
    recordTextureAllocated(estimatedBytes = 0, isSmallTexture = false): void {
      liveTextures += 1;
      if (isSmallTexture) smallTextures += 1;
      if (Number.isFinite(estimatedBytes) && estimatedBytes > 0) {
        liveTextureBytes += Math.floor(estimatedBytes);
      }
    },
    recordTextureFreed(estimatedBytes = 0, isSmallTexture = false): void {
      liveTextures = Math.max(0, liveTextures - 1);
      if (isSmallTexture) smallTextures = Math.max(0, smallTextures - 1);
      if (Number.isFinite(estimatedBytes) && estimatedBytes > 0) {
        liveTextureBytes = Math.max(0, liveTextureBytes - Math.floor(estimatedBytes));
      }
    },
    recordDuplicateAssetLoad(count = 1, frameId?: number): void {
      const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
      if (safeCount <= 0) return;
      duplicateAssetLoads += safeCount;
      if (isSinkRecording(sink)) {
        sink!.counter(
          sceneCategory,
          SCENE_DUPLICATE_ASSET_LOADS_COUNTER,
          duplicateAssetLoads,
          "count",
          undefined,
          frameId,
        );
      }
    },
    recordSceneInventory(inventory: SceneResourceInventory, frameId?: number): void {
      if (
        inventory.duplicateAssetLoads !== undefined &&
        Number.isFinite(inventory.duplicateAssetLoads)
      ) {
        duplicateAssetLoads = Math.max(0, Math.floor(inventory.duplicateAssetLoads));
      }
      if (!isSinkRecording(sink)) return;
      const target = sink!;
      if (inventory.totalNodes !== undefined && Number.isFinite(inventory.totalNodes)) {
        target.counter(
          sceneCategory,
          SCENE_TOTAL_NODES_COUNTER,
          Math.max(0, Math.floor(inventory.totalNodes)),
          "count",
          undefined,
          frameId,
        );
      }
      if (inventory.activeNodes !== undefined && Number.isFinite(inventory.activeNodes)) {
        target.counter(
          sceneCategory,
          SCENE_ACTIVE_NODES_COUNTER,
          Math.max(0, Math.floor(inventory.activeNodes)),
          "count",
          undefined,
          frameId,
        );
      }
      const computedDisabled =
        inventory.disabledNodes ??
        (inventory.totalNodes !== undefined && inventory.activeNodes !== undefined
          ? Math.max(0, inventory.totalNodes - inventory.activeNodes)
          : undefined);
      if (computedDisabled !== undefined && Number.isFinite(computedDisabled)) {
        target.counter(
          sceneCategory,
          SCENE_DISABLED_NODES_COUNTER,
          Math.max(0, Math.floor(computedDisabled)),
          "count",
          undefined,
          frameId,
        );
      }
      if (inventory.totalVertices !== undefined && Number.isFinite(inventory.totalVertices)) {
        target.counter(
          sceneCategory,
          SCENE_TOTAL_VERTICES_COUNTER,
          Math.max(0, Math.floor(inventory.totalVertices)),
          "count",
          undefined,
          frameId,
        );
      }
      const resolvedTextures =
        inventory.totalTextures !== undefined && Number.isFinite(inventory.totalTextures)
          ? Math.max(0, Math.floor(inventory.totalTextures))
          : liveTextures > 0
            ? liveTextures
            : undefined;
      if (resolvedTextures !== undefined) {
        target.counter(
          sceneCategory,
          SCENE_TEXTURES_COUNTER,
          resolvedTextures,
          "count",
          undefined,
          frameId,
        );
      }
      const resolvedVram =
        inventory.estimatedVramBytes !== undefined && Number.isFinite(inventory.estimatedVramBytes)
          ? Math.max(0, Math.floor(inventory.estimatedVramBytes))
          : liveTextureBytes > 0
            ? liveTextureBytes
            : undefined;
      if (resolvedVram !== undefined) {
        target.counter(
          sceneCategory,
          SCENE_ESTIMATED_VRAM_BYTES_COUNTER,
          resolvedVram,
          "bytes",
          undefined,
          frameId,
        );
      }
      if (duplicateAssetLoads > 0 || inventory.duplicateAssetLoads !== undefined) {
        target.counter(
          sceneCategory,
          SCENE_DUPLICATE_ASSET_LOADS_COUNTER,
          duplicateAssetLoads,
          "count",
          undefined,
          frameId,
        );
      }
    },
    flushFrame(frameId?: number): number {
      const totalBytes = frameTexBytes + frameBufBytes;
      const totalCalls = frameTexCalls + frameBufCalls;
      if (isSinkRecording(sink)) {
        const target = sink!;
        target.counter(gpuCategory, GPU_UPLOAD_BYTES_COUNTER, totalBytes, "bytes", undefined, frameId);
        target.counter(
          gpuCategory,
          GPU_TEXTURE_UPLOAD_BYTES_COUNTER,
          frameTexBytes,
          "bytes",
          undefined,
          frameId,
        );
        target.counter(
          gpuCategory,
          GPU_BUFFER_UPLOAD_BYTES_COUNTER,
          frameBufBytes,
          "bytes",
          undefined,
          frameId,
        );
        target.counter(gpuCategory, GPU_UPLOAD_CALLS_COUNTER, totalCalls, "count", undefined, frameId);
        if (emitDrawCalls) {
          target.counter(gpuCategory, GPU_DRAW_CALLS_COUNTER, frameDraws, "count", undefined, frameId);
        }
        if (emitPipelineCounters) {
          if (frameRenderPasses > 0) {
            target.counter(
              gpuCategory,
              GPU_RENDER_PASSES_COUNTER,
              frameRenderPasses,
              "count",
              undefined,
              frameId,
            );
          }
          if (frameBindGroups > 0) {
            target.counter(
              gpuCategory,
              GPU_BIND_GROUPS_COUNTER,
              frameBindGroups,
              "count",
              undefined,
              frameId,
            );
          }
          if (framePipelineSwitches > 0) {
            target.counter(
              gpuCategory,
              GPU_PIPELINE_SWITCHES_COUNTER,
              framePipelineSwitches,
              "count",
              undefined,
              frameId,
            );
          }
          if (liveTextures > 0) {
            target.counter(
              gpuCategory,
              GPU_LIVE_TEXTURES_COUNTER,
              liveTextures,
              "count",
              undefined,
              frameId,
            );
            target.counter(
              gpuCategory,
              GPU_SMALL_TEXTURES_COUNTER,
              smallTextures,
              "count",
              undefined,
              frameId,
            );
          }
        }
        if (frameStateResets > 0) {
          target.counter(
            gpuCategory,
            GPU_STATE_RESETS_COUNTER,
            frameStateResets,
            "count",
            undefined,
            frameId,
          );
        }
      }
      frameTexBytes = 0;
      frameTexCalls = 0;
      frameBufBytes = 0;
      frameBufCalls = 0;
      frameDraws = 0;
      frameRenderPasses = 0;
      frameBindGroups = 0;
      framePipelineSwitches = 0;
      frameStateResets = 0;
      framesFlushed += 1;
      return totalBytes;
    },
    resetTotals(): void {
      frameTexBytes = 0;
      frameTexCalls = 0;
      frameBufBytes = 0;
      frameBufCalls = 0;
      frameDraws = 0;
      frameRenderPasses = 0;
      frameBindGroups = 0;
      framePipelineSwitches = 0;
      frameStateResets = 0;
      totalTexBytes = 0;
      totalTexCalls = 0;
      totalBufBytes = 0;
      totalBufCalls = 0;
      totalDraws = 0;
      totalRenderPasses = 0;
      totalBindGroups = 0;
      totalPipelineSwitches = 0;
      totalStateResets = 0;
      framesFlushed = 0;
      duplicateAssetLoads = 0;
    },
    frameSnapshot(): GpuFrameBandwidthSample {
      return {
        textureUploadBytes: frameTexBytes,
        textureUploadCalls: frameTexCalls,
        bufferUploadBytes: frameBufBytes,
        bufferUploadCalls: frameBufCalls,
        totalUploadBytes: frameTexBytes + frameBufBytes,
        totalUploadCalls: frameTexCalls + frameBufCalls,
        drawCalls: frameDraws,
        renderPasses: frameRenderPasses,
        bindGroupSwitches: frameBindGroups,
        pipelineSwitches: framePipelineSwitches,
        stateResets: frameStateResets,
      };
    },
    totalsSnapshot(): GpuBandwidthTotals {
      return {
        textureUploadBytes: totalTexBytes,
        textureUploadCalls: totalTexCalls,
        bufferUploadBytes: totalBufBytes,
        bufferUploadCalls: totalBufCalls,
        totalUploadBytes: totalTexBytes + totalBufBytes,
        totalUploadCalls: totalTexCalls + totalBufCalls,
        drawCalls: totalDraws,
        renderPasses: totalRenderPasses,
        bindGroupSwitches: totalBindGroups,
        pipelineSwitches: totalPipelineSwitches,
        stateResets: totalStateResets,
        framesFlushed,
      };
    },
    liveTextureSnapshot(): GpuLiveTextureSnapshot {
      return {
        liveTextures,
        smallTextures,
        estimatedTextureVramBytes: liveTextureBytes,
      };
    },
  };
}

// Standard WebGL1 / WebGL2 numeric enum constants (avoids DOM global assumptions in Node/Worker contexts).
const GL_DEPTH_COMPONENT = 0x1902;
const GL_RED = 0x1903;
const GL_ALPHA = 0x1906;
const GL_RGB = 0x1907;
const GL_RGBA = 0x1908;
const GL_LUMINANCE = 0x1909;
const GL_LUMINANCE_ALPHA = 0x190a;
const GL_DEPTH_STENCIL = 0x84f9;
const GL_RG = 0x8227;
const GL_RG_INTEGER = 0x8228;
const GL_RED_INTEGER = 0x8d94;
const GL_RGB_INTEGER = 0x8d98;
const GL_RGBA_INTEGER = 0x8d99;

const GL_BYTE = 0x1400;
const GL_UNSIGNED_BYTE = 0x1401;
const GL_SHORT = 0x1402;
const GL_UNSIGNED_SHORT = 0x1403;
const GL_INT = 0x1404;
const GL_UNSIGNED_INT = 0x1405;
const GL_FLOAT = 0x1406;
const GL_HALF_FLOAT = 0x140b;
const GL_HALF_FLOAT_OES = 0x8d61;
const GL_UNSIGNED_SHORT_4_4_4_4 = 0x8033;
const GL_UNSIGNED_SHORT_5_5_5_1 = 0x8034;
const GL_UNSIGNED_SHORT_5_6_5 = 0x8363;
const GL_UNSIGNED_INT_2_10_10_10_REV = 0x8368;
const GL_UNSIGNED_INT_24_8 = 0x84fa;
const GL_UNSIGNED_INT_10F_11F_11F_REV = 0x8c3b;
const GL_UNSIGNED_INT_5_9_9_9_REV = 0x8c3e;
const GL_FLOAT_32_UNSIGNED_INT_24_8_REV = 0x8dad;
const GL_READ_FRAMEBUFFER = 0x8ca8;
const GL_TEXTURE_2D = 0x0de1;

function webglFormatChannels(format: number): number {
  switch (format) {
    case GL_RED:
    case GL_RED_INTEGER:
    case GL_ALPHA:
    case GL_LUMINANCE:
    case GL_DEPTH_COMPONENT:
      return 1;
    case GL_RG:
    case GL_RG_INTEGER:
    case GL_LUMINANCE_ALPHA:
    case GL_DEPTH_STENCIL:
      return 2;
    case GL_RGB:
    case GL_RGB_INTEGER:
      return 3;
    case GL_RGBA:
    case GL_RGBA_INTEGER:
    default:
      return 4;
  }
}

export function estimateWebGLBytesPerPixel(format: number, type: number): number {
  switch (type) {
    case GL_UNSIGNED_SHORT_5_6_5:
    case GL_UNSIGNED_SHORT_4_4_4_4:
    case GL_UNSIGNED_SHORT_5_5_5_1:
      return 2;
    case GL_UNSIGNED_INT_2_10_10_10_REV:
    case GL_UNSIGNED_INT_24_8:
    case GL_UNSIGNED_INT_10F_11F_11F_REV:
    case GL_UNSIGNED_INT_5_9_9_9_REV:
      return 4;
    case GL_FLOAT_32_UNSIGNED_INT_24_8_REV:
      return 8;
    case GL_SHORT:
    case GL_UNSIGNED_SHORT:
    case GL_HALF_FLOAT:
    case GL_HALF_FLOAT_OES:
      return webglFormatChannels(format) * 2;
    case GL_INT:
    case GL_UNSIGNED_INT:
    case GL_FLOAT:
      return webglFormatChannels(format) * 4;
    case GL_BYTE:
    case GL_UNSIGNED_BYTE:
    default:
      return webglFormatChannels(format);
  }
}

function estimateWebGLPixelBytes(
  format: number,
  type: number,
  width: number,
  height: number,
  depth = 1,
): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(depth)) return 0;
  if (width <= 0 || height <= 0 || depth <= 0) return 0;
  return Math.floor(width) * Math.floor(height) * Math.floor(depth) * estimateWebGLBytesPerPixel(format, type);
}

export function estimateWebGPUTextureFormatBytes(format: string | undefined): number {
  if (!format) return 4;
  const f = format.toLowerCase();
  if (f.startsWith("bc1") || f.startsWith("eac-r11") || f.startsWith("etc2-rgb8")) return 0.5;
  if (f.startsWith("bc") || f.startsWith("etc2") || f.startsWith("eac") || f.startsWith("astc")) return 1;
  if (f === "r8unorm" || f === "r8snorm" || f === "r8uint" || f === "r8sint" || f === "stencil8") return 1;
  if (
    f === "r16uint" ||
    f === "r16sint" ||
    f === "r16float" ||
    f === "rg8unorm" ||
    f === "rg8snorm" ||
    f === "rg8uint" ||
    f === "rg8sint" ||
    f === "depth16unorm"
  ) {
    return 2;
  }
  if (
    f.startsWith("rgba16") ||
    f.startsWith("rg32") ||
    f === "depth32float-stencil8"
  ) {
    return 8;
  }
  if (f.startsWith("rgba32")) return 16;
  return 4;
}

function byteLengthOfBufferSource(
  source: unknown,
  elementOffset?: number,
  elementLength?: number,
): number | null {
  if (!source || typeof source !== "object") return null;
  if (ArrayBuffer.isView(source)) {
    const bpe =
      "BYTES_PER_ELEMENT" in source && typeof source.BYTES_PER_ELEMENT === "number"
        ? source.BYTES_PER_ELEMENT
        : 1;
    const totalElements = Math.floor(source.byteLength / bpe);
    const start =
      elementOffset !== undefined && elementOffset > 0
        ? Math.min(totalElements, Math.floor(elementOffset))
        : 0;
    const remaining = Math.max(0, totalElements - start);
    const count =
      elementLength !== undefined && elementLength > 0
        ? Math.min(remaining, Math.floor(elementLength))
        : remaining;
    return count * bpe;
  }
  if (
    source instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)
  ) {
    const start =
      elementOffset !== undefined && elementOffset > 0
        ? Math.min(source.byteLength, Math.floor(elementOffset))
        : 0;
    const remaining = Math.max(0, source.byteLength - start);
    return elementLength !== undefined && elementLength > 0
      ? Math.min(remaining, Math.floor(elementLength))
      : remaining;
  }
  return null;
}

function extractDomImageDimensions(source: unknown): { width: number; height: number } | null {
  if (!source || typeof source !== "object") return null;
  const candidate = source as Record<string, unknown>;
  if (
    typeof candidate.videoWidth === "number" &&
    typeof candidate.videoHeight === "number" &&
    candidate.videoWidth > 0
  ) {
    return { width: candidate.videoWidth, height: candidate.videoHeight };
  }
  if (
    typeof candidate.naturalWidth === "number" &&
    typeof candidate.naturalHeight === "number" &&
    candidate.naturalWidth > 0
  ) {
    return { width: candidate.naturalWidth, height: candidate.naturalHeight };
  }
  if (
    typeof candidate.codedWidth === "number" &&
    typeof candidate.codedHeight === "number" &&
    candidate.codedWidth > 0
  ) {
    return { width: candidate.codedWidth, height: candidate.codedHeight };
  }
  if (typeof candidate.width === "number" && typeof candidate.height === "number") {
    return { width: candidate.width, height: candidate.height };
  }
  return null;
}

export interface InstrumentedGpuContextHandle {
  readonly tracker: GpuBandwidthTracker;
  restore(): void;
}

export interface InstrumentWebGLContextOptions {
  readonly trackDraws?: boolean;
  readonly trackPipelineState?: boolean;
  readonly trackLiveTextures?: boolean;
  readonly smallTextureThresholdPx?: number;
}

const INSTRUMENTED_CONTEXTS = new WeakMap<object, InstrumentedGpuContextHandle>();

/**
 * Non-invasively wraps a WebGL1 or WebGL2 rendering context so every texture upload,
 * buffer upload, draw call, render pass (FBO switch), bind/program state switch, and
 * live texture allocation is accounted for in `tracker` with zero per-call heap allocations.
 * Safe to call repeatedly on the same context (returns the existing handle).
 */
export function instrumentWebGLContext(
  gl: object,
  tracker: GpuBandwidthTracker,
  options: InstrumentWebGLContextOptions = {},
): InstrumentedGpuContextHandle {
  const existing = INSTRUMENTED_CONTEXTS.get(gl);
  if (existing) return existing;

  const target = gl as Record<string, unknown>;
  const originals = new Map<string, Function>();
  const trackDraws = options.trackDraws ?? true;
  const trackPipelineState = options.trackPipelineState ?? true;
  const trackLiveTextures = options.trackLiveTextures ?? true;
  const smallThreshold = options.smallTextureThresholdPx ?? 128;

  let currentBoundTexture2D: object | null = null;
  let currentFbo: unknown = null;
  let passOpenForCurrentFbo = false;
  const glTextureRecords = new WeakMap<object, { bytes: number; isSmall: boolean; sized: boolean }>();

  const patch = (method: string, wrap: (original: Function) => Function) => {
    const fn = target[method];
    if (typeof fn !== "function") return;
    originals.set(method, fn);
    target[method] = wrap(fn);
  };

  function updateBoundWebGLTextureSize(width: number, height: number, depth: number, bytes: number): void {
    if (!trackLiveTextures || !currentBoundTexture2D) return;
    const rec = glTextureRecords.get(currentBoundTexture2D);
    if (!rec) return;
    const isSmall = Math.max(width, height) > 0 && Math.max(width, height) <= smallThreshold && depth <= 1;
    if (rec.sized) {
      tracker.recordTextureFreed(rec.bytes, rec.isSmall);
      tracker.recordTextureAllocated(bytes, isSmall);
    } else if (isSmall !== rec.isSmall || bytes !== rec.bytes) {
      tracker.recordTextureFreed(rec.bytes, rec.isSmall);
      tracker.recordTextureAllocated(bytes, isSmall);
    }
    rec.bytes = bytes;
    rec.isSmall = isSmall;
    rec.sized = true;
  }

  if (trackLiveTextures) {
    patch("createTexture", (orig) =>
      function patchedCreateTexture(this: unknown, ...args: unknown[]) {
        const tex = orig.apply(this, args) as object | null;
        if (tex && typeof tex === "object") {
          glTextureRecords.set(tex, { bytes: 0, isSmall: false, sized: false });
          tracker.recordTextureAllocated(0, false);
        }
        return tex;
      },
    );

    patch("deleteTexture", (orig) =>
      function patchedDeleteTexture(this: unknown, ...args: unknown[]) {
        const tex = args[0] as object | null | undefined;
        if (tex && typeof tex === "object") {
          const rec = glTextureRecords.get(tex);
          if (rec) {
            tracker.recordTextureFreed(rec.bytes, rec.isSmall);
            glTextureRecords.delete(tex);
          }
          if (currentBoundTexture2D === tex) currentBoundTexture2D = null;
        }
        return orig.apply(this, args);
      },
    );
  }

  if (trackPipelineState) {
    patch("bindTexture", (orig) =>
      function patchedBindTexture(this: unknown, ...args: unknown[]) {
        if (Number(args[0]) === GL_TEXTURE_2D) {
          currentBoundTexture2D = (args[1] as object | null | undefined) ?? null;
        }
        tracker.recordBindGroupSwitch(1);
        return orig.apply(this, args);
      },
    );

    patch("bindVertexArray", (orig) =>
      function patchedBindVao(this: unknown, ...args: unknown[]) {
        tracker.recordBindGroupSwitch(1);
        return orig.apply(this, args);
      },
    );

    patch("useProgram", (orig) =>
      function patchedUseProgram(this: unknown, ...args: unknown[]) {
        tracker.recordPipelineSwitch(1);
        return orig.apply(this, args);
      },
    );

    patch("bindFramebuffer", (orig) =>
      function patchedBindFramebuffer(this: unknown, ...args: unknown[]) {
        const fbTarget = Number(args[0]);
        if (fbTarget !== GL_READ_FRAMEBUFFER) {
          const nextFbo = args[1] ?? null;
          if (nextFbo !== currentFbo) {
            currentFbo = nextFbo;
            passOpenForCurrentFbo = false;
          }
        }
        return orig.apply(this, args);
      },
    );
  }

  // texStorage2D(target, levels, internalformat, width, height)
  patch("texStorage2D", (orig) =>
    function patchedTexStorage2D(this: unknown, ...args: unknown[]) {
      const width = Number(args[3] ?? 0);
      const height = Number(args[4] ?? 0);
      if (width > 0 && height > 0) {
        updateBoundWebGLTextureSize(width, height, 1, width * height * 4);
      }
      return orig.apply(this, args);
    },
  );

  // texImage2D(target, level, internalformat, width, height, border, format, type, pixels?, srcOffset?)
  // texImage2D(target, level, internalformat, format, type, source)
  patch("texImage2D", (orig) =>
    function patchedTexImage2D(this: unknown, ...args: unknown[]) {
      const level = Number(args[1] ?? 0);
      if (args.length >= 9) {
        const width = Number(args[3]);
        const height = Number(args[4]);
        const format = Number(args[6]);
        const type = Number(args[7]);
        const expected = estimateWebGLPixelBytes(format, type, width, height, 1);
        if (level === 0 && width > 0 && height > 0) {
          updateBoundWebGLTextureSize(width, height, 1, expected);
        }
        const pixels = args[8];
        if (pixels !== null && pixels !== undefined) {
          if (typeof pixels === "number") {
            tracker.recordTextureUpload(expected, 1);
          } else {
            const viewBytes = byteLengthOfBufferSource(
              pixels,
              typeof args[9] === "number" ? args[9] : undefined,
            );
            tracker.recordTextureUpload(
              viewBytes !== null ? (expected > 0 ? Math.min(viewBytes, expected) : viewBytes) : expected,
              1,
            );
          }
        }
      } else if (args.length >= 6) {
        const format = Number(args[3]);
        const type = Number(args[4]);
        const source = args[5];
        const dims = extractDomImageDimensions(source);
        if (dims) {
          const expected = estimateWebGLPixelBytes(format, type, dims.width, dims.height, 1);
          if (level === 0) updateBoundWebGLTextureSize(dims.width, dims.height, 1, expected);
          tracker.recordTextureUpload(expected, 1);
        }
      }
      return orig.apply(this, args);
    },
  );

  // texSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixels, srcOffset?)
  // texSubImage2D(target, level, xoffset, yoffset, format, type, source)
  patch("texSubImage2D", (orig) =>
    function patchedTexSubImage2D(this: unknown, ...args: unknown[]) {
      if (args.length >= 9) {
        const width = Number(args[4]);
        const height = Number(args[5]);
        const format = Number(args[6]);
        const type = Number(args[7]);
        const pixels = args[8];
        if (pixels !== null && pixels !== undefined) {
          const expected = estimateWebGLPixelBytes(format, type, width, height, 1);
          if (typeof pixels === "number") {
            tracker.recordTextureUpload(expected, 1);
          } else {
            const viewBytes = byteLengthOfBufferSource(
              pixels,
              typeof args[9] === "number" ? args[9] : undefined,
            );
            tracker.recordTextureUpload(
              viewBytes !== null ? (expected > 0 ? Math.min(viewBytes, expected) : viewBytes) : expected,
              1,
            );
          }
        }
      } else if (args.length >= 7) {
        const format = Number(args[4]);
        const type = Number(args[5]);
        const source = args[6];
        const dims = extractDomImageDimensions(source);
        if (dims) {
          tracker.recordTextureUpload(
            estimateWebGLPixelBytes(format, type, dims.width, dims.height, 1),
            1,
          );
        }
      }
      return orig.apply(this, args);
    },
  );

  // texImage3D(target, level, internalformat, width, height, depth, border, format, type, source, srcOffset?)
  patch("texImage3D", (orig) =>
    function patchedTexImage3D(this: unknown, ...args: unknown[]) {
      if (args.length >= 10 && args[9] !== null && args[9] !== undefined) {
        const expected = estimateWebGLPixelBytes(
          Number(args[7]),
          Number(args[8]),
          Number(args[3]),
          Number(args[4]),
          Number(args[5]),
        );
        const src = args[9];
        if (typeof src === "number") {
          tracker.recordTextureUpload(expected, 1);
        } else {
          const viewBytes = byteLengthOfBufferSource(
            src,
            typeof args[10] === "number" ? args[10] : undefined,
          );
          tracker.recordTextureUpload(
            viewBytes !== null ? (expected > 0 ? Math.min(viewBytes, expected) : viewBytes) : expected,
            1,
          );
        }
      }
      return orig.apply(this, args);
    },
  );

  // texSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, source, srcOffset?)
  patch("texSubImage3D", (orig) =>
    function patchedTexSubImage3D(this: unknown, ...args: unknown[]) {
      if (args.length >= 11 && args[10] !== null && args[10] !== undefined) {
        const expected = estimateWebGLPixelBytes(
          Number(args[8]),
          Number(args[9]),
          Number(args[5]),
          Number(args[6]),
          Number(args[7]),
        );
        const src = args[10];
        if (typeof src === "number") {
          tracker.recordTextureUpload(expected, 1);
        } else {
          const viewBytes = byteLengthOfBufferSource(
            src,
            typeof args[11] === "number" ? args[11] : undefined,
          );
          tracker.recordTextureUpload(
            viewBytes !== null ? (expected > 0 ? Math.min(viewBytes, expected) : viewBytes) : expected,
            1,
          );
        }
      }
      return orig.apply(this, args);
    },
  );

  for (const compressedMethod of [
    "compressedTexImage2D",
    "compressedTexSubImage2D",
    "compressedTexImage3D",
    "compressedTexSubImage3D",
  ]) {
    patch(compressedMethod, (orig) =>
      function patchedCompressedTex(this: unknown, ...args: unknown[]) {
        for (let i = args.length - 1; i >= 4; i -= 1) {
          const bytes = byteLengthOfBufferSource(
            args[i],
            typeof args[i + 1] === "number" ? (args[i + 1] as number) : undefined,
            typeof args[i + 2] === "number" ? (args[i + 2] as number) : undefined,
          );
          if (bytes !== null) {
            tracker.recordTextureUpload(bytes, 1);
            break;
          }
        }
        return orig.apply(this, args);
      },
    );
  }

  // bufferData(target, sizeOrData, usage, srcOffset?, length?)
  patch("bufferData", (orig) =>
    function patchedBufferData(this: unknown, ...args: unknown[]) {
      const second = args[1];
      if (typeof second === "number") {
        // Numeric size allocates VRAM without uploading CPU bytes.
      } else if (second !== null && second !== undefined) {
        const bytes = byteLengthOfBufferSource(
          second,
          typeof args[3] === "number" ? args[3] : undefined,
          typeof args[4] === "number" ? args[4] : undefined,
        );
        if (bytes !== null && bytes > 0) tracker.recordBufferUpload(bytes, 1);
      }
      return orig.apply(this, args);
    },
  );

  // bufferSubData(target, dstByteOffset, srcData, srcOffset?, length?)
  patch("bufferSubData", (orig) =>
    function patchedBufferSubData(this: unknown, ...args: unknown[]) {
      const bytes = byteLengthOfBufferSource(
        args[2],
        typeof args[3] === "number" ? args[3] : undefined,
        typeof args[4] === "number" ? args[4] : undefined,
      );
      if (bytes !== null && bytes > 0) tracker.recordBufferUpload(bytes, 1);
      return orig.apply(this, args);
    },
  );

  if (trackDraws) {
    for (const drawMethod of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
      "drawRangeElements",
    ]) {
      patch(drawMethod, (orig) =>
        function patchedDraw(this: unknown, ...args: unknown[]) {
          if (trackPipelineState && !passOpenForCurrentFbo) {
            passOpenForCurrentFbo = true;
            tracker.recordRenderPass(1);
          }
          tracker.recordDrawCall(1);
          return orig.apply(this, args);
        },
      );
    }
  }

  const handle: InstrumentedGpuContextHandle = {
    tracker,
    restore(): void {
      for (const [method, fn] of originals) {
        target[method] = fn;
      }
      originals.clear();
      INSTRUMENTED_CONTEXTS.delete(gl);
    },
  };
  INSTRUMENTED_CONTEXTS.set(gl, handle);
  return handle;
}

function parseWebGPUExtent3D(size: unknown): { width: number; height: number; depth: number } | null {
  if (!size) return null;
  if (Array.isArray(size)) {
    return {
      width: Number(size[0] ?? 0),
      height: Number(size[1] ?? 1),
      depth: Number(size[2] ?? 1),
    };
  }
  if (typeof size === "object") {
    const record = size as Record<string, unknown>;
    if (typeof record.width === "number") {
      return {
        width: record.width,
        height: typeof record.height === "number" ? record.height : 1,
        depth: typeof record.depthOrArrayLayers === "number" ? record.depthOrArrayLayers : 1,
      };
    }
  }
  return null;
}

/**
 * Non-invasively wraps a WebGPU `GPUQueue` (`writeTexture`, `writeBuffer`, `copyExternalImageToTexture`)
 * so all CPU->GPU staging uploads (including `ImageBitmap` / `<canvas>` / `VideoFrame` uploads in PixiJS,
 * Babylon.js, and Three.js) are recorded into `tracker`. Safe to call repeatedly on the same queue.
 */
export function instrumentWebGPUQueue(
  queue: object,
  tracker: GpuBandwidthTracker,
): InstrumentedGpuContextHandle {
  const existing = INSTRUMENTED_CONTEXTS.get(queue);
  if (existing) return existing;

  const target = queue as Record<string, unknown>;
  const originals = new Map<string, Function>();

  const patch = (method: string, wrap: (original: Function) => Function) => {
    const fn = target[method];
    if (typeof fn !== "function") return;
    originals.set(method, fn);
    target[method] = wrap(fn);
  };

  // writeTexture(destination, data, dataLayout, size)
  patch("writeTexture", (orig) =>
    function patchedWriteTexture(this: unknown, ...args: unknown[]) {
      const data = args[1];
      const layout = (args[2] ?? {}) as Record<string, unknown>;
      const extent = parseWebGPUExtent3D(args[3]);
      const rawBytes = byteLengthOfBufferSource(data) ?? 0;
      const offset =
        typeof layout.offset === "number" && layout.offset > 0 ? Math.floor(layout.offset) : 0;
      const available = Math.max(0, rawBytes - offset);
      let uploaded = available;
      if (extent && extent.width > 0 && extent.height > 0 && extent.depth > 0) {
        const bytesPerRow = typeof layout.bytesPerRow === "number" ? layout.bytesPerRow : 0;
        const rowsPerImage =
          typeof layout.rowsPerImage === "number" ? layout.rowsPerImage : extent.height;
        if (bytesPerRow > 0) {
          const layoutBytes =
            extent.depth > 1
              ? bytesPerRow * rowsPerImage * (extent.depth - 1) + bytesPerRow * extent.height
              : bytesPerRow * extent.height;
          uploaded = available > 0 ? Math.min(available, layoutBytes) : layoutBytes;
        } else if (uploaded === 0) {
          const destTex = (args[0] as { texture?: { format?: string } } | undefined)?.texture;
          uploaded = Math.floor(
            extent.width *
              extent.height *
              extent.depth *
              estimateWebGPUTextureFormatBytes(destTex?.format),
          );
        }
      }
      if (uploaded > 0) tracker.recordTextureUpload(uploaded, 1);
      return orig.apply(this, args);
    },
  );

  // copyExternalImageToTexture(source, destination, copySize)
  patch("copyExternalImageToTexture", (orig) =>
    function patchedCopyExternalImageToTexture(this: unknown, ...args: unknown[]) {
      const srcInfo = (args[0] ?? {}) as { source?: unknown };
      const dstInfo = (args[1] ?? {}) as { texture?: { format?: string } };
      const extent = parseWebGPUExtent3D(args[2]);
      const dims =
        extent && extent.width > 0 && extent.height > 0
          ? extent
          : (() => {
              const dom = extractDomImageDimensions(srcInfo.source);
              return dom ? { width: dom.width, height: dom.height, depth: 1 } : null;
            })();
      if (dims && dims.width > 0 && dims.height > 0) {
        const bpp = estimateWebGPUTextureFormatBytes(dstInfo.texture?.format);
        const bytes = Math.floor(dims.width * dims.height * Math.max(1, dims.depth) * bpp);
        if (bytes > 0) tracker.recordTextureUpload(bytes, 1);
      }
      return orig.apply(this, args);
    },
  );

  // writeBuffer(buffer, bufferOffset, data, dataOffset?, size?)
  patch("writeBuffer", (orig) =>
    function patchedWriteBuffer(this: unknown, ...args: unknown[]) {
      const data = args[2];
      const dataOffset = typeof args[3] === "number" ? args[3] : undefined;
      const size = typeof args[4] === "number" ? args[4] : undefined;
      const bytes = byteLengthOfBufferSource(data, dataOffset, size);
      if (bytes !== null && bytes > 0) tracker.recordBufferUpload(bytes, 1);
      return orig.apply(this, args);
    },
  );

  const handle: InstrumentedGpuContextHandle = {
    tracker,
    restore(): void {
      for (const [method, fn] of originals) {
        target[method] = fn;
      }
      originals.clear();
      INSTRUMENTED_CONTEXTS.delete(queue);
    },
  };
  INSTRUMENTED_CONTEXTS.set(queue, handle);
  return handle;
}

export interface InstrumentWebGPUDeviceOptions {
  readonly trackDraws?: boolean;
  readonly trackPasses?: boolean;
  readonly trackPipelineState?: boolean;
  readonly trackLiveTextures?: boolean;
  readonly smallTextureThresholdPx?: number;
  readonly transformRenderPassDescriptor?: <T extends Record<string, unknown>>(
    descriptor?: T,
  ) => T | undefined;
}

interface RecordedBundleCounts {
  readonly draws: number;
  readonly bindGroups: number;
  readonly pipelines: number;
}

const GPUTextureUsage_RENDER_ATTACHMENT = 0x10;
const RECORDED_BUNDLES = new WeakMap<object, RecordedBundleCounts>();

function wrapWebGPUPassEncoder(
  pass: Record<string, unknown> | null | undefined,
  tracker: GpuBandwidthTracker,
  trackDraws: boolean,
  trackPipelineState: boolean,
): void {
  if (!pass || typeof pass !== "object") return;
  if (trackDraws) {
    for (const drawMethod of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) {
      const orig = pass[drawMethod];
      if (typeof orig === "function") {
        pass[drawMethod] = function patchedWebGPUDraw(this: unknown, ...args: unknown[]) {
          tracker.recordDrawCall(1);
          return (orig as Function).apply(this, args);
        };
      }
    }
    for (const dispatchMethod of ["dispatchWorkgroups", "dispatchWorkgroupsIndirect"]) {
      const orig = pass[dispatchMethod];
      if (typeof orig === "function") {
        pass[dispatchMethod] = function patchedWebGPUDispatch(this: unknown, ...args: unknown[]) {
          tracker.recordDrawCall(1);
          return (orig as Function).apply(this, args);
        };
      }
    }
    const origExecuteBundles = pass.executeBundles;
    if (typeof origExecuteBundles === "function") {
      pass.executeBundles = function patchedExecuteBundles(this: unknown, ...args: unknown[]) {
        const bundles = args[0];
        if (bundles && typeof (bundles as Iterable<unknown>)[Symbol.iterator] === "function") {
          for (const b of bundles as Iterable<unknown>) {
            if (b && typeof b === "object") {
              const counts = RECORDED_BUNDLES.get(b);
              if (counts) {
                if (counts.draws > 0) tracker.recordDrawCall(counts.draws);
                if (trackPipelineState && counts.bindGroups > 0) {
                  tracker.recordBindGroupSwitch(counts.bindGroups);
                }
                if (trackPipelineState && counts.pipelines > 0) {
                  tracker.recordPipelineSwitch(counts.pipelines);
                }
              } else {
                tracker.recordDrawCall(1);
              }
            }
          }
        }
        return (origExecuteBundles as Function).apply(this, args);
      };
    }
  }
  if (trackPipelineState) {
    const origSetBindGroup = pass.setBindGroup;
    if (typeof origSetBindGroup === "function") {
      pass.setBindGroup = function patchedSetBindGroup(this: unknown, ...args: unknown[]) {
        tracker.recordBindGroupSwitch(1);
        return (origSetBindGroup as Function).apply(this, args);
      };
    }
    const origSetPipeline = pass.setPipeline;
    if (typeof origSetPipeline === "function") {
      pass.setPipeline = function patchedSetPipeline(this: unknown, ...args: unknown[]) {
        tracker.recordPipelineSwitch(1);
        return (origSetPipeline as Function).apply(this, args);
      };
    }
  }
}

/**
 * Non-invasively wraps a WebGPU `GPUDevice` (and its `device.queue`) to track:
 *  - All `GPUQueue` uploads (`writeTexture`, `writeBuffer`, `copyExternalImageToTexture`),
 *  - Render & compute pass counts (`beginRenderPass`, `beginComputePass` — catches offscreen filter RTT cascades),
 *  - Draw calls (`draw`, `drawIndexed`, `drawIndirect`, `drawIndexedIndirect`, `executeBundles`),
 *  - Bind-group & pipeline switches (`setBindGroup`, `setPipeline`), and
 *  - Live allocated `GPUTexture` count, small un-atlased texture count (`<= 128px`), and estimated VRAM bytes.
 */
export function instrumentWebGPUDevice(
  device: object,
  tracker: GpuBandwidthTracker,
  options: InstrumentWebGPUDeviceOptions = {},
): InstrumentedGpuContextHandle {
  const existing = INSTRUMENTED_CONTEXTS.get(device);
  if (existing) return existing;

  const target = device as Record<string, unknown>;
  const originals = new Map<string, Function>();
  const trackDraws = options.trackDraws ?? true;
  const trackPasses = options.trackPasses ?? true;
  const trackPipelineState = options.trackPipelineState ?? true;
  const trackLiveTextures = options.trackLiveTextures ?? true;
  const smallThreshold = options.smallTextureThresholdPx ?? 128;

  const queueHandle =
    target.queue && typeof target.queue === "object"
      ? instrumentWebGPUQueue(target.queue, tracker)
      : null;

  const patch = (method: string, wrap: (original: Function) => Function) => {
    const fn = target[method];
    if (typeof fn !== "function") return;
    originals.set(method, fn);
    target[method] = wrap(fn);
  };

  if (trackLiveTextures) {
    patch("createTexture", (orig) =>
      function patchedCreateTexture(this: unknown, ...args: unknown[]) {
        const desc = (args[0] ?? {}) as Record<string, unknown>;
        const tex = orig.apply(this, args) as Record<string, unknown> | null;
        if (tex && typeof tex === "object") {
          const extent = parseWebGPUExtent3D(desc.size) ?? { width: 0, height: 0, depth: 1 };
          const format = typeof desc.format === "string" ? desc.format : "rgba8unorm";
          const mipCount = typeof desc.mipLevelCount === "number" ? Math.max(1, desc.mipLevelCount) : 1;
          const sampleCount = typeof desc.sampleCount === "number" ? Math.max(1, desc.sampleCount) : 1;
          const usage = typeof desc.usage === "number" ? desc.usage : 0;
          const mipFactor = mipCount > 1 ? 1.333333 : 1;
          const bytes = Math.floor(
            extent.width *
              extent.height *
              Math.max(1, extent.depth) *
              estimateWebGPUTextureFormatBytes(format) *
              mipFactor *
              sampleCount,
          );
          const isRenderTarget = (usage & GPUTextureUsage_RENDER_ATTACHMENT) !== 0;
          const isSmall =
            !isRenderTarget &&
            Math.max(extent.width, extent.height) > 0 &&
            Math.max(extent.width, extent.height) <= smallThreshold &&
            extent.depth <= 1;
          tracker.recordTextureAllocated(bytes, isSmall);
          let destroyed = false;
          const origDestroy = tex.destroy;
          if (typeof origDestroy === "function") {
            tex.destroy = function patchedTextureDestroy(this: unknown, ...dArgs: unknown[]) {
              if (!destroyed) {
                destroyed = true;
                tracker.recordTextureFreed(bytes, isSmall);
              }
              return (origDestroy as Function).apply(this, dArgs);
            };
          }
        }
        return tex;
      },
    );
  }

  patch("createRenderBundleEncoder", (orig) =>
    function patchedCreateRenderBundleEncoder(this: unknown, ...args: unknown[]) {
      const bundleEncoder = orig.apply(this, args) as Record<string, unknown> | null;
      if (bundleEncoder && typeof bundleEncoder === "object") {
        let draws = 0;
        let bindGroups = 0;
        let pipelines = 0;
        for (const drawMethod of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) {
          const fn = bundleEncoder[drawMethod];
          if (typeof fn === "function") {
            bundleEncoder[drawMethod] = function patchedBundleDraw(this: unknown, ...bArgs: unknown[]) {
              draws += 1;
              return (fn as Function).apply(this, bArgs);
            };
          }
        }
        const origBind = bundleEncoder.setBindGroup;
        if (typeof origBind === "function") {
          bundleEncoder.setBindGroup = function patchedBundleBind(this: unknown, ...bArgs: unknown[]) {
            bindGroups += 1;
            return (origBind as Function).apply(this, bArgs);
          };
        }
        const origPipe = bundleEncoder.setPipeline;
        if (typeof origPipe === "function") {
          bundleEncoder.setPipeline = function patchedBundlePipe(this: unknown, ...bArgs: unknown[]) {
            pipelines += 1;
            return (origPipe as Function).apply(this, bArgs);
          };
        }
        const origFinish = bundleEncoder.finish;
        if (typeof origFinish === "function") {
          bundleEncoder.finish = function patchedBundleFinish(this: unknown, ...bArgs: unknown[]) {
            const bundle = (origFinish as Function).apply(this, bArgs) as object | null;
            if (bundle && typeof bundle === "object") {
              RECORDED_BUNDLES.set(bundle, { draws, bindGroups, pipelines });
            }
            return bundle;
          };
        }
      }
      return bundleEncoder;
    },
  );

  patch("createCommandEncoder", (orig) =>
    function patchedCreateCommandEncoder(this: unknown, ...args: unknown[]) {
      const encoder = orig.apply(this, args) as Record<string, unknown> | null;
      if (encoder && typeof encoder === "object") {
        const origBeginRenderPass = encoder.beginRenderPass;
        if (typeof origBeginRenderPass === "function") {
          encoder.beginRenderPass = function patchedBeginRenderPass(
            this: unknown,
            ...pArgs: unknown[]
          ) {
            if (trackPasses) tracker.recordRenderPass(1);
            const rawDesc = pArgs[0] as Record<string, unknown> | undefined;
            const nextDesc = options.transformRenderPassDescriptor
              ? options.transformRenderPassDescriptor(rawDesc)
              : rawDesc;
            const callArgs = nextDesc !== rawDesc ? [nextDesc, ...pArgs.slice(1)] : pArgs;
            const pass = (origBeginRenderPass as Function).apply(
              this,
              callArgs,
            ) as Record<string, unknown> | null;
            wrapWebGPUPassEncoder(pass, tracker, trackDraws, trackPipelineState);
            return pass;
          };
        }

        const origBeginComputePass = encoder.beginComputePass;
        if (typeof origBeginComputePass === "function") {
          encoder.beginComputePass = function patchedBeginComputePass(
            this: unknown,
            ...pArgs: unknown[]
          ) {
            if (trackPasses) tracker.recordRenderPass(1);
            const rawDesc = pArgs[0] as Record<string, unknown> | undefined;
            const nextDesc = options.transformRenderPassDescriptor
              ? options.transformRenderPassDescriptor(rawDesc)
              : rawDesc;
            const callArgs = nextDesc !== rawDesc ? [nextDesc, ...pArgs.slice(1)] : pArgs;
            const pass = (origBeginComputePass as Function).apply(
              this,
              callArgs,
            ) as Record<string, unknown> | null;
            wrapWebGPUPassEncoder(pass, tracker, trackDraws, trackPipelineState);
            return pass;
          };
        }
      }
      return encoder;
    },
  );

  const handle: InstrumentedGpuContextHandle = {
    tracker,
    restore(): void {
      for (const [method, fn] of originals) {
        target[method] = fn;
      }
      originals.clear();
      queueHandle?.restore();
      INSTRUMENTED_CONTEXTS.delete(device);
    },
  };
  INSTRUMENTED_CONTEXTS.set(device, handle);
  return handle;
}
