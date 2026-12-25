// SPDX-License-Identifier: MIT

export const GPU_COUNTER_CATEGORY = "gpu";
export const SCENE_COUNTER_CATEGORY = "scene";

export const GPU_UPLOAD_BYTES_COUNTER = "GPU upload bytes";
export const GPU_TEXTURE_UPLOAD_BYTES_COUNTER = "GPU texture upload bytes";
export const GPU_BUFFER_UPLOAD_BYTES_COUNTER = "GPU buffer upload bytes";
export const GPU_UPLOAD_CALLS_COUNTER = "GPU upload calls";
export const GPU_DRAW_CALLS_COUNTER = "GPU draw calls";
export const GPU_STATE_RESETS_COUNTER = "GPU state resets";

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

export interface GpuFrameBandwidthSample {
  readonly textureUploadBytes: number;
  readonly textureUploadCalls: number;
  readonly bufferUploadBytes: number;
  readonly bufferUploadCalls: number;
  readonly totalUploadBytes: number;
  readonly totalUploadCalls: number;
  readonly drawCalls: number;
  readonly stateResets: number;
}

export interface GpuBandwidthTotals extends GpuFrameBandwidthSample {
  readonly framesFlushed: number;
}

export interface GpuBandwidthTrackerOptions {
  readonly category?: string;
  readonly sceneCategory?: string;
  readonly emitDrawCalls?: boolean;
}

export interface GpuBandwidthTracker {
  recordTextureUpload(bytes: number, calls?: number): void;
  recordBufferUpload(bytes: number, calls?: number): void;
  recordDrawCall(calls?: number): void;
  recordStateReset(calls?: number): void;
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

  let frameTexBytes = 0;
  let frameTexCalls = 0;
  let frameBufBytes = 0;
  let frameBufCalls = 0;
  let frameDraws = 0;
  let frameStateResets = 0;

  let totalTexBytes = 0;
  let totalTexCalls = 0;
  let totalBufBytes = 0;
  let totalBufCalls = 0;
  let totalDraws = 0;
  let totalStateResets = 0;
  let framesFlushed = 0;
  let duplicateAssetLoads = 0;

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
    recordStateReset(calls = 1): void {
      const safeCalls = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 0;
      frameStateResets += safeCalls;
      totalStateResets += safeCalls;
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
      if (inventory.totalTextures !== undefined && Number.isFinite(inventory.totalTextures)) {
        target.counter(
          sceneCategory,
          SCENE_TEXTURES_COUNTER,
          Math.max(0, Math.floor(inventory.totalTextures)),
          "count",
          undefined,
          frameId,
        );
      }
      if (
        inventory.estimatedVramBytes !== undefined &&
        Number.isFinite(inventory.estimatedVramBytes)
      ) {
        target.counter(
          sceneCategory,
          SCENE_ESTIMATED_VRAM_BYTES_COUNTER,
          Math.max(0, Math.floor(inventory.estimatedVramBytes)),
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
      frameStateResets = 0;
      totalTexBytes = 0;
      totalTexCalls = 0;
      totalBufBytes = 0;
      totalBufCalls = 0;
      totalDraws = 0;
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
        stateResets: totalStateResets,
        framesFlushed,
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
    default:
      break;
  }
  const channels = webglFormatChannels(format);
  switch (type) {
    case GL_BYTE:
    case GL_UNSIGNED_BYTE:
      return channels;
    case GL_SHORT:
    case GL_UNSIGNED_SHORT:
    case GL_HALF_FLOAT:
    case GL_HALF_FLOAT_OES:
      return channels * 2;
    case GL_INT:
    case GL_UNSIGNED_INT:
    case GL_FLOAT:
      return channels * 4;
    default:
      return channels;
  }
}

export function estimateWebGLPixelBytes(
  format: number,
  type: number,
  width: number,
  height: number,
  depth = 1,
): number {
  if (!(width > 0) || !(height > 0) || !(depth > 0)) return 0;
  return Math.floor(width) * Math.floor(height) * Math.floor(depth) * estimateWebGLBytesPerPixel(format, type);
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
    const start = elementOffset !== undefined && elementOffset > 0 ? Math.min(totalElements, Math.floor(elementOffset)) : 0;
    const remaining = Math.max(0, totalElements - start);
    const count =
      elementLength !== undefined && elementLength > 0
        ? Math.min(remaining, Math.floor(elementLength))
        : remaining;
    return count * bpe;
  }
  if (source instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)) {
    const start = elementOffset !== undefined && elementOffset > 0 ? Math.min(source.byteLength, Math.floor(elementOffset)) : 0;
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
  if (typeof candidate.videoWidth === "number" && typeof candidate.videoHeight === "number" && candidate.videoWidth > 0) {
    return { width: candidate.videoWidth, height: candidate.videoHeight };
  }
  if (
    typeof candidate.naturalWidth === "number" &&
    typeof candidate.naturalHeight === "number" &&
    candidate.naturalWidth > 0
  ) {
    return { width: candidate.naturalWidth, height: candidate.naturalHeight };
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
}

const INSTRUMENTED_CONTEXTS = new WeakMap<object, InstrumentedGpuContextHandle>();

/**
 * Non-invasively wraps a WebGL1 or WebGL2 rendering context so every texture upload,
 * buffer upload, and draw call is accounted for in `tracker` with zero per-call heap allocations.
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

  const patch = (method: string, wrap: (original: Function) => Function) => {
    const fn = target[method];
    if (typeof fn !== "function") return;
    originals.set(method, fn);
    target[method] = wrap(fn);
  };

  // texImage2D(target, level, internalformat, width, height, border, format, type, pixels?, srcOffset?)
  // texImage2D(target, level, internalformat, format, type, source)
  patch("texImage2D", (orig) =>
    function patchedTexImage2D(this: unknown, ...args: unknown[]) {
      if (args.length >= 9) {
        const width = Number(args[3]);
        const height = Number(args[4]);
        const format = Number(args[6]);
        const type = Number(args[7]);
        const pixels = args[8];
        if (pixels !== null && pixels !== undefined) {
          const expected = estimateWebGLPixelBytes(format, type, width, height, 1);
          if (typeof pixels === "number") {
            // WebGL2 PIXEL_UNPACK_BUFFER byte offset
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
          tracker.recordTextureUpload(
            estimateWebGLPixelBytes(format, type, dims.width, dims.height, 1),
            1,
          );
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
        // Numeric size allocates VRAM without uploading CPU bytes; do not count empty allocation as CPU->GPU upload.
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
 * Non-invasively wraps a WebGPU `GPUQueue` (`writeTexture`, `writeBuffer`) so all CPU->GPU
 * staging uploads are recorded into `tracker`. Safe to call repeatedly on the same queue.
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
      const offset = typeof layout.offset === "number" && layout.offset > 0 ? Math.floor(layout.offset) : 0;
      const available = Math.max(0, rawBytes - offset);
      let uploaded = available;
      if (extent && extent.width > 0 && extent.height > 0 && extent.depth > 0) {
        const bytesPerRow = typeof layout.bytesPerRow === "number" ? layout.bytesPerRow : 0;
        const rowsPerImage = typeof layout.rowsPerImage === "number" ? layout.rowsPerImage : extent.height;
        if (bytesPerRow > 0) {
          const layoutBytes =
            extent.depth > 1
              ? bytesPerRow * rowsPerImage * (extent.depth - 1) + bytesPerRow * extent.height
              : bytesPerRow * extent.height;
          uploaded = available > 0 ? Math.min(available, layoutBytes) : layoutBytes;
        }
      }
      if (uploaded > 0) tracker.recordTextureUpload(uploaded, 1);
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
