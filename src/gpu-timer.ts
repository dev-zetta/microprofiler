// SPDX-License-Identifier: MIT
import {
  GPU_COUNTER_CATEGORY,
  type InstrumentedGpuContextHandle,
  type ProfilerCounterSink,
  createGpuBandwidthTracker,
  type GpuBandwidthTracker,
  type InstrumentWebGLContextOptions,
  type InstrumentWebGPUDeviceOptions,
  instrumentWebGLContext,
  instrumentWebGPUDevice,
  instrumentWebGPUQueue,
} from "./gpu-tracker.ts";

export const GPU_TIMER_AVAILABLE_COUNTER = "Timer available";
export const GPU_DISJOINT_SAMPLE_COUNTER = "Disjoint sample";
export const GPU_DRAW_DURATION_MS_COUNTER = "Draw GPU duration";

const GPUBufferUsage_MAP_READ = 0x0001;
const GPUBufferUsage_COPY_DST = 0x0008;
const GPUBufferUsage_COPY_SRC = 0x0004;
const GPUBufferUsage_QUERY_RESOLVE = 0x0200;
const GPUMapMode_READ = 0x0001;

function isSinkRecording(sink: ProfilerCounterSink | null | undefined): boolean {
  if (!sink) return false;
  if (typeof sink.recording === "boolean") return sink.recording;
  if (typeof sink.state === "function") {
    const current = sink.state();
    return current.enabled && !current.paused;
  }
  return true;
}

export interface GpuHardwareTimerOptions {
  readonly category?: string;
  /** Sample every Nth frame on WebGL2/WebGPU to keep query readback overhead negligible. Defaults to 2. */
  readonly sampleEveryNFrames?: number;
  /** Maximum passes timed per sampled WebGPU frame. Defaults to 32 (64 timestamp slots). */
  readonly maxWebGPUPassesPerFrame?: number;
  /** Number of ring-buffered WebGPU query slots. Defaults to 4. */
  readonly webGPURingSlots?: number;
}

export interface GpuHardwareTimer {
  readonly isSupported: boolean;
  readonly backend: "none" | "webgl2" | "webgpu";
  readonly latestDurationMs: number | null;
  /** Wrap/begin a WebGL1/WebGL2 frame around main draw submission. */
  beginWebGLFrame(gl: object | null | undefined): void;
  /** Complete a WebGL1/WebGL2 frame after main draw submission. */
  endWebGLFrame(): void;
  /**
   * Injects WebGPU `timestampWrites` into a render/compute pass descriptor when `timestamp-query`
   * is supported on the attached `GPUDevice` and recording is active.
   */
  decorateWebGPUPassDescriptor<T extends Record<string, unknown>>(descriptor?: T): T | undefined;
  /** Attach a WebGPU `GPUDevice` (allocates query-set ring lazily when `timestamp-query` is enabled). */
  attachWebGPUDevice(device: object | null | undefined): boolean;
  /** Resolves and polls non-blocking WebGPU timestamp queries at end of frame. */
  flushWebGPUFrame(frameId?: number): void;
  dispose(): void;
}

interface WebGLLike {
  readonly QUERY_RESULT_AVAILABLE?: number;
  readonly QUERY_RESULT?: number;
  readonly CURRENT_QUERY?: number;
  getExtension?(name: string): { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  isContextLost?(): boolean;
  getParameter?(pname: number): unknown;
  getQuery?(target: number, pname: number): unknown;
  getQueryParameter?(query: object, pname: number): unknown;
  createQuery?(): object | null;
  deleteQuery?(query: object): void;
  beginQuery?(target: number, query: object): void;
  endQuery?(target: number): void;
}

interface WebGPURingSlot {
  readonly querySet: { destroy(): void };
  readonly resolveBuffer: { destroy(): void };
  readonly readBuffer: {
    mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
    getMappedRange(offset?: number, size?: number): ArrayBuffer;
    unmap(): void;
    destroy(): void;
  };
  passCount: number;
  inFlight: boolean;
  frameId: number | undefined;
}

interface WebGPUDeviceLike {
  readonly features?: { has?(feature: string): boolean };
  readonly queue?: { submit?(commandBuffers: readonly unknown[]): void };
  createQuerySet?(descriptor: { type: "timestamp"; count: number }): WebGPURingSlot["querySet"];
  createBuffer?(descriptor: { size: number; usage: number }): WebGPURingSlot["readBuffer"];
  createCommandEncoder?(descriptor?: Record<string, unknown>): {
    resolveQuerySet?(
      querySet: unknown,
      firstQuery: number,
      queryCount: number,
      destination: unknown,
      destinationOffset: number,
    ): void;
    copyBufferToBuffer?(
      source: unknown,
      sourceOffset: number,
      destination: unknown,
      destinationOffset: number,
      size: number,
    ): void;
    finish?(): unknown;
  };
}

/**
 * Universal non-blocking GPU hardware pass duration timer supporting both:
 *  - WebGPU `timestamp-query` (via ring-buffered `GPUQuerySet` + async `mapAsync(READ)`)
 *  - WebGL2 `EXT_disjoint_timer_query_webgl2` (via non-blocking `QUERY_RESULT_AVAILABLE` polling)
 *
 * Emits `Draw GPU duration` (`ms`) and `Timer available` (`count`) into `sink` without GPU stalls.
 */
export function createGpuHardwareTimer(
  sink?: ProfilerCounterSink | null,
  options: GpuHardwareTimerOptions = {},
): GpuHardwareTimer {
  const category = options.category ?? GPU_COUNTER_CATEGORY;
  const sampleInterval = Math.max(1, Math.floor(options.sampleEveryNFrames ?? 2));
  const maxPasses = Math.max(1, Math.min(128, Math.floor(options.maxWebGPUPassesPerFrame ?? 32)));
  const ringSlotCount = Math.max(2, Math.min(8, Math.floor(options.webGPURingSlots ?? 4)));

  let backend: "none" | "webgl2" | "webgpu" = "none";
  let supported = false;
  let latestDurationMs: number | null = null;
  let frameCounter = 0;
  let emittedAvailability = false;

  // WebGL2 state
  let glCtx: WebGLLike | null = null;
  let glExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  const glPending: object[] = [];
  let glActiveQuery: object | null = null;

  // WebGPU state
  let gpuDevice: WebGPUDeviceLike | null = null;
  const gpuRing: WebGPURingSlot[] = [];
  let activeSlotIndex = -1;

  function emitAvailabilityOnce(isAvail: boolean): void {
    if (emittedAvailability || !isSinkRecording(sink)) return;
    emittedAvailability = true;
    sink!.counter(category, GPU_TIMER_AVAILABLE_COUNTER, isAvail ? 1 : 0, "count");
  }

  function ensureWebGPURing(): boolean {
    if (!gpuDevice) return false;
    if (gpuRing.length > 0) return true;
    const hasFeature = Boolean(gpuDevice.features?.has?.("timestamp-query"));
    if (
      !hasFeature ||
      typeof gpuDevice.createQuerySet !== "function" ||
      typeof gpuDevice.createBuffer !== "function" ||
      typeof gpuDevice.createCommandEncoder !== "function"
    ) {
      supported = false;
      emitAvailabilityOnce(false);
      return false;
    }
    const queryCount = maxPasses * 2;
    const byteSize = queryCount * 8;
    try {
      for (let i = 0; i < ringSlotCount; i += 1) {
        const querySet = gpuDevice.createQuerySet({ type: "timestamp", count: queryCount });
        const resolveBuffer = gpuDevice.createBuffer({
          size: byteSize,
          usage: GPUBufferUsage_QUERY_RESOLVE | GPUBufferUsage_COPY_SRC,
        });
        const readBuffer = gpuDevice.createBuffer({
          size: byteSize,
          usage: GPUBufferUsage_MAP_READ | GPUBufferUsage_COPY_DST,
        });
        gpuRing.push({
          querySet,
          resolveBuffer,
          readBuffer,
          passCount: 0,
          inFlight: false,
          frameId: undefined,
        });
      }
      backend = "webgpu";
      supported = true;
      emitAvailabilityOnce(true);
      return true;
    } catch {
      for (const slot of gpuRing) {
        try {
          slot.querySet.destroy();
          slot.resolveBuffer.destroy();
          slot.readBuffer.destroy();
        } catch {
          // Ignore partial cleanup errors
        }
      }
      gpuRing.length = 0;
      supported = false;
      emitAvailabilityOnce(false);
      return false;
    }
  }

  return {
    get isSupported(): boolean {
      return supported;
    },
    get backend(): "none" | "webgl2" | "webgpu" {
      return backend;
    },
    get latestDurationMs(): number | null {
      return latestDurationMs;
    },

    beginWebGLFrame(rawGl: object | null | undefined): void {
      if (!rawGl || !isSinkRecording(sink)) return;
      const candidate = rawGl as WebGLLike;
      if (glCtx !== candidate) {
        glCtx = candidate;
        glExt =
          typeof candidate.beginQuery === "function" && typeof candidate.getExtension === "function"
            ? candidate.getExtension("EXT_disjoint_timer_query_webgl2")
            : null;
        backend = glExt ? "webgl2" : backend;
        supported = Boolean(glExt);
        emittedAvailability = false;
      }
      emitAvailabilityOnce(Boolean(glExt));
      if (!glExt || !glCtx || glCtx.isContextLost?.()) return;

      if (glCtx.getParameter?.(glExt.GPU_DISJOINT_EXT)) {
        for (const q of glPending) glCtx.deleteQuery?.(q);
        glPending.length = 0;
        sink!.counter(category, GPU_DISJOINT_SAMPLE_COUNTER, 1, "count");
      } else {
        while (
          glPending.length > 0 &&
          glCtx.getQueryParameter?.(glPending[0]!, glCtx.QUERY_RESULT_AVAILABLE ?? 0x8867)
        ) {
          const done = glPending.shift()!;
          const ns = Number(glCtx.getQueryParameter?.(done, glCtx.QUERY_RESULT ?? 0x8866) ?? 0);
          glCtx.deleteQuery?.(done);
          if (Number.isFinite(ns) && ns >= 0) {
            const ms = Number((ns / 1_000_000).toFixed(4));
            latestDurationMs = ms;
            sink!.counter(category, GPU_DRAW_DURATION_MS_COUNTER, ms, "ms");
          }
        }
      }

      frameCounter += 1;
      if (
        frameCounter % sampleInterval !== 0 ||
        glPending.length >= 8 ||
        glCtx.getQuery?.(glExt.TIME_ELAPSED_EXT, glCtx.CURRENT_QUERY ?? 0x8865)
      ) {
        return;
      }
      const query = glCtx.createQuery?.() ?? null;
      if (query) {
        glCtx.beginQuery?.(glExt.TIME_ELAPSED_EXT, query);
        glActiveQuery = query;
      }
    },

    endWebGLFrame(): void {
      if (glActiveQuery && glCtx && glExt) {
        glCtx.endQuery?.(glExt.TIME_ELAPSED_EXT);
        glPending.push(glActiveQuery);
        glActiveQuery = null;
      }
    },

    attachWebGPUDevice(rawDevice: object | null | undefined): boolean {
      if (!rawDevice) return false;
      const candidate = rawDevice as WebGPUDeviceLike;
      if (gpuDevice !== candidate) {
        this.dispose();
        gpuDevice = candidate;
        emittedAvailability = false;
      }
      const hasFeature = Boolean(candidate.features?.has?.("timestamp-query"));
      if (hasFeature) {
        backend = "webgpu";
        supported = true;
      }
      return hasFeature;
    },

    decorateWebGPUPassDescriptor<T extends Record<string, unknown>>(descriptor?: T): T | undefined {
      if (!gpuDevice || !isSinkRecording(sink)) return descriptor;
      if (descriptor && descriptor.timestampWrites !== undefined) return descriptor;
      if (!ensureWebGPURing()) return descriptor;

      if (activeSlotIndex < 0) {
        frameCounter += 1;
        if (frameCounter % sampleInterval !== 0) return descriptor;
        for (let i = 0; i < gpuRing.length; i += 1) {
          if (!gpuRing[i]!.inFlight) {
            activeSlotIndex = i;
            gpuRing[i]!.passCount = 0;
            break;
          }
        }
      }
      if (activeSlotIndex < 0) return descriptor;
      const slot = gpuRing[activeSlotIndex]!;
      if (slot.passCount >= maxPasses) return descriptor;

      const beginIdx = slot.passCount * 2;
      const endIdx = beginIdx + 1;
      slot.passCount += 1;
      const timestampWrites = {
        querySet: slot.querySet,
        beginningOfPassWriteIndex: beginIdx,
        endOfPassWriteIndex: endIdx,
      };
      return { ...(descriptor ?? {}), timestampWrites } as unknown as T;
    },

    flushWebGPUFrame(frameId?: number): void {
      if (!gpuDevice || activeSlotIndex < 0) return;
      const slot = gpuRing[activeSlotIndex]!;
      activeSlotIndex = -1;
      if (slot.passCount === 0 || !gpuDevice.createCommandEncoder || !gpuDevice.queue?.submit) {
        slot.passCount = 0;
        return;
      }
      const queryCount = slot.passCount * 2;
      const byteSize = queryCount * 8;
      try {
        const encoder = gpuDevice.createCommandEncoder({
          label: "microprofiler-timestamp-resolve",
        });
        encoder.resolveQuerySet?.(slot.querySet, 0, queryCount, slot.resolveBuffer, 0);
        encoder.copyBufferToBuffer?.(slot.resolveBuffer, 0, slot.readBuffer, 0, byteSize);
        const cmd = encoder.finish?.();
        if (!cmd) {
          slot.passCount = 0;
          return;
        }
        slot.inFlight = true;
        slot.frameId = frameId;
        const capturedPassCount = slot.passCount;
        gpuDevice.queue.submit([cmd]);
        void slot.readBuffer
          .mapAsync(GPUMapMode_READ, 0, byteSize)
          .then(() => {
            try {
              const buf = slot.readBuffer.getMappedRange(0, byteSize);
              const stamps = new BigInt64Array(buf);
              let totalNs = 0n;
              for (let p = 0; p < capturedPassCount; p += 1) {
                const start = stamps[p * 2] ?? 0n;
                const end = stamps[p * 2 + 1] ?? 0n;
                if (end > start) totalNs += end - start;
              }
              slot.readBuffer.unmap();
              const ms = Number((Number(totalNs) / 1_000_000).toFixed(4));
              if (Number.isFinite(ms) && ms >= 0) {
                latestDurationMs = ms;
                if (isSinkRecording(sink)) {
                  sink!.counter(
                    category,
                    GPU_DRAW_DURATION_MS_COUNTER,
                    ms,
                    "ms",
                    undefined,
                    slot.frameId,
                  );
                }
              }
            } catch {
              try {
                slot.readBuffer.unmap();
              } catch {
                // Ignore
              }
            } finally {
              slot.inFlight = false;
              slot.passCount = 0;
            }
          })
          .catch(() => {
            slot.inFlight = false;
            slot.passCount = 0;
          });
      } catch {
        slot.inFlight = false;
        slot.passCount = 0;
      }
    },

    dispose(): void {
      this.endWebGLFrame();
      if (glCtx) {
        for (const q of glPending) glCtx.deleteQuery?.(q);
      }
      glPending.length = 0;
      glActiveQuery = null;
      glCtx = null;
      glExt = null;

      for (const slot of gpuRing) {
        if (!slot.inFlight) {
          try {
            slot.querySet.destroy();
            slot.resolveBuffer.destroy();
            slot.readBuffer.destroy();
          } catch {
            // Ignore device-lost cleanup
          }
        }
      }
      gpuRing.length = 0;
      activeSlotIndex = -1;
      gpuDevice = null;
      backend = "none";
      supported = false;
      emittedAvailability = false;
    },
  };
}

export interface AttachUniversalGpuDiagnosticsOptions {
  readonly sink: ProfilerCounterSink;
  readonly tracker?: GpuBandwidthTracker;
  readonly gl?: object | null;
  readonly gpuDevice?: object | null;
  readonly gpuQueue?: object | null;
  readonly enableHardwareTimer?: boolean;
  readonly webglOptions?: InstrumentWebGLContextOptions;
  readonly webgpuOptions?: InstrumentWebGPUDeviceOptions;
  readonly timerOptions?: GpuHardwareTimerOptions;
}

export interface UniversalGpuDiagnosticsHandle {
  readonly tracker: GpuBandwidthTracker;
  readonly timer: GpuHardwareTimer;
  /** Call around WebGL main scene render if WebGL2 GPU timer queries are desired. */
  beginFrame(): void;
  /** Call once at the end of every rendered frame to flush counters and resolve GPU timestamps. */
  endFrame(frameId?: number): number;
  restore(): void;
}

/**
 * One-call universal GPU pipeline, bandwidth, draw-call, render-pass, texture-fragmentation,
 * and non-blocking hardware GPU timer attachment for Electron / WebGL1 / WebGL2 / WebGPU games.
 */
export function attachUniversalGpuDiagnostics(
  options: AttachUniversalGpuDiagnosticsOptions,
): UniversalGpuDiagnosticsHandle {
  const tracker = options.tracker ?? createGpuBandwidthTracker(options.sink);
  const timer = createGpuHardwareTimer(options.sink, options.timerOptions);
  const handles: InstrumentedGpuContextHandle[] = [];
  const enableTimer = options.enableHardwareTimer ?? true;

  if (options.gl) {
    handles.push(instrumentWebGLContext(options.gl, tracker, options.webglOptions));
  }
  if (options.gpuDevice) {
    if (enableTimer) timer.attachWebGPUDevice(options.gpuDevice);
    handles.push(
      instrumentWebGPUDevice(options.gpuDevice, tracker, {
        ...options.webgpuOptions,
        transformRenderPassDescriptor: enableTimer
          ? (desc) => timer.decorateWebGPUPassDescriptor(desc)
          : options.webgpuOptions?.transformRenderPassDescriptor,
      }),
    );
  } else if (options.gpuQueue) {
    handles.push(instrumentWebGPUQueue(options.gpuQueue, tracker));
  }

  return {
    tracker,
    timer,
    beginFrame(): void {
      if (enableTimer && options.gl) {
        timer.beginWebGLFrame(options.gl);
      }
    },
    endFrame(frameId?: number): number {
      if (enableTimer) {
        if (options.gl) timer.endWebGLFrame();
        if (options.gpuDevice) timer.flushWebGPUFrame(frameId);
      }
      return tracker.flushFrame(frameId);
    },
    restore(): void {
      for (const h of handles) h.restore();
      handles.length = 0;
      timer.dispose();
    },
  };
}
