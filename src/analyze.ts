// SPDX-License-Identifier: MIT
import { GPU_DRAW_DURATION_MS_COUNTER } from "./gpu-timer.ts";
import {
  GPU_BIND_GROUPS_COUNTER,
  GPU_BUFFER_UPLOAD_BYTES_COUNTER,
  GPU_DRAW_CALLS_COUNTER,
  GPU_LIVE_TEXTURES_COUNTER,
  GPU_PIPELINE_SWITCHES_COUNTER,
  GPU_RENDER_PASSES_COUNTER,
  GPU_SMALL_TEXTURES_COUNTER,
  GPU_STATE_RESETS_COUNTER,
  GPU_TEXTURE_UPLOAD_BYTES_COUNTER,
  GPU_UPLOAD_BYTES_COUNTER,
  GPU_UPLOAD_CALLS_COUNTER,
  SCENE_ACTIVE_NODES_COUNTER,
  SCENE_DISABLED_NODES_COUNTER,
  SCENE_DUPLICATE_ASSET_LOADS_COUNTER,
  SCENE_ESTIMATED_VRAM_BYTES_COUNTER,
  SCENE_TEXTURES_COUNTER,
  SCENE_TOTAL_NODES_COUNTER,
  SCENE_TOTAL_VERTICES_COUNTER,
} from "./gpu-tracker.ts";
import type { ChromeTraceDocument, ChromeTraceEvent } from "./trace.ts";
import type {
  ProfilerContextSnapshot,
  ProfilerCounterEvent,
  ProfilerEvent,
  ProfilerSnapshot,
  ProfilerSpanEvent,
} from "./types.ts";

export interface LocatedProfilerEvent<T extends ProfilerEvent = ProfilerEvent> {
  readonly context: ProfilerContextSnapshot;
  readonly event: T;
}

export interface ProfilerTimerSummary {
  readonly key: string;
  readonly name: string;
  readonly category: string;
  readonly thread: string;
  readonly contextId: string;
  readonly calls: number;
  readonly inclusiveMs: number;
  readonly exclusiveMs: number;
  readonly p95Ms: number;
  readonly maximumMs: number;
}

export interface ProfilerCounterGroup {
  readonly key: string;
  readonly name: string;
  readonly category: string;
  readonly thread: string;
  readonly contextId: string;
  readonly unit: string;
  readonly entries: readonly LocatedProfilerEvent<ProfilerCounterEvent>[];
  readonly latest: number | null;
  readonly peak: number;
}

export interface TraceFrameSample {
  readonly name: string;
  readonly thread: string;
  readonly frameId: unknown;
  readonly durationMs: number;
  readonly timestampUs: number;
}

export interface TraceCounterSummary {
  readonly name: string;
  readonly category: string;
  readonly thread: string;
  readonly unit: unknown;
  readonly samples: number;
  readonly latest: number | undefined;
  readonly peak: number;
}

export interface TraceLogWarningOrError {
  readonly level: unknown;
  readonly event: string;
  readonly thread: string;
  readonly fields: Readonly<Record<string, unknown>> | undefined;
}

export type TraceFindingSeverity = "info" | "warn" | "critical";

export type TraceFindingKind =
  | "sustained-gpu-upload-bandwidth"
  | "shadowed-scene-resources"
  | "duplicate-asset-pipeline"
  | "gpu-state-reset-churn"
  | "high-draw-call-rate"
  | "excessive-render-passes"
  | "high-bind-group-churn"
  | "texture-atlas-fragmentation"
  | "excessive-active-scene-nodes"
  | "vsync-masked-headroom"
  | "frame-budget-exceeded"
  | "heavy-lifecycle-stall";

export interface TraceBottleneckFinding {
  readonly kind: TraceFindingKind;
  readonly severity: TraceFindingSeverity;
  readonly title: string;
  readonly summary: string;
  readonly recommendation: string;
  readonly metrics: Readonly<Record<string, number | string>>;
}

export interface TraceGpuBandwidthSummary {
  readonly frameSamples: number;
  readonly totalUploadBytes: number;
  readonly totalTextureUploadBytes: number;
  readonly totalBufferUploadBytes: number;
  readonly uploadMegabytesPerSecond: number;
  readonly meanUploadBytesPerFrame: number;
  readonly p95UploadBytesPerFrame: number;
  readonly peakUploadBytesPerFrame: number;
  readonly peakUploadCallsPerFrame: number;
  readonly p95DrawCallsPerFrame: number;
  readonly peakDrawCallsPerFrame: number;
  readonly p95RenderPassesPerFrame: number;
  readonly peakRenderPassesPerFrame: number;
  readonly p95BindGroupsPerFrame: number;
  readonly peakBindGroupsPerFrame: number;
  readonly p95PipelineSwitchesPerFrame: number;
  readonly peakPipelineSwitchesPerFrame: number;
  readonly liveTextures: number | null;
  readonly smallTextures: number | null;
  readonly p95GpuDrawDurationMs: number | null;
  readonly maxGpuDrawDurationMs: number | null;
  readonly totalStateResets: number;
}

export interface TraceSceneResourceSummary {
  readonly totalNodes: number | null;
  readonly activeNodes: number | null;
  readonly disabledNodes: number | null;
  readonly disabledNodeRatio: number | null;
  readonly totalVertices: number | null;
  readonly totalTextures: number | null;
  readonly estimatedVramBytes: number | null;
  readonly duplicateAssetLoads: number;
}

export interface TraceAnalysisOptions {
  /** Counter event names treated as frame/tick intervals (ms). */
  readonly frameCounterNames?: readonly string[];
  /** Span event names treated as frame/tick steps when no counter match overrides them. */
  readonly frameSpanNames?: readonly string[];
  /** Maximum worst frames returned. Defaults to 10. */
  readonly maxWorstFrames?: number;
  /** Maximum dominant timers returned. Defaults to 20. */
  readonly maxDominantTimers?: number;
  /** Maximum counter peaks returned. Defaults to 20. */
  readonly maxCounterPeaks?: number;
  /** Warn threshold for sustained CPU->GPU uploads in MB/s. Defaults to 8. */
  readonly warnGpuUploadMbps?: number;
  /** Critical threshold for sustained CPU->GPU uploads in MB/s. Defaults to 32. */
  readonly criticalGpuUploadMbps?: number;
  /** Warn threshold for p95 CPU->GPU upload bytes per frame. Defaults to 262,144 (256 KiB). */
  readonly warnGpuUploadBytesPerFrame?: number;
  /** Critical threshold for p95 CPU->GPU upload bytes per frame. Defaults to 1,048,576 (1 MiB). */
  readonly criticalGpuUploadBytesPerFrame?: number;
  /** Warn threshold for disabled/hidden scene nodes. Defaults to 16. */
  readonly warnDisabledNodeCount?: number;
  /** Warn threshold for disabled/total scene node ratio (0..1). Defaults to 0.25. */
  readonly warnDisabledNodeRatio?: number;
  /** Warn threshold for p95 draw calls per frame. Defaults to 1000. */
  readonly warnDrawCallsPerFrame?: number;
  /** Critical threshold for p95 draw calls per frame. Defaults to 3000. */
  readonly criticalDrawCallsPerFrame?: number;
  /** Frame/tick p95 budget in ms when no explicit budget counter is present. Defaults to 16.67. */
  readonly frameBudgetMs?: number;
  /** Warn threshold for single-shot lifecycle/load spans in ms. Defaults to 50. */
  readonly warnLifecycleSpanMs?: number;
  /** Warn threshold for p95 render/compute passes (offscreen filter RTTs) per frame. Defaults to 8. */
  readonly warnRenderPassesPerFrame?: number;
  /** Critical threshold for p95 render/compute passes per frame. Defaults to 20. */
  readonly criticalRenderPassesPerFrame?: number;
  /** Warn threshold for p95 bind-group / texture-unit switches per frame. Defaults to 250. */
  readonly warnBindGroupsPerFrame?: number;
  /** Critical threshold for p95 bind-group / texture-unit switches per frame. Defaults to 800. */
  readonly criticalBindGroupsPerFrame?: number;
  /** Warn threshold for live un-atlased small textures (<= 128px). Defaults to 64. */
  readonly warnSmallTextureCount?: number;
  /** Critical threshold for live un-atlased small textures (<= 128px). Defaults to 256. */
  readonly criticalSmallTextureCount?: number;
  /** Warn threshold for total live GPU/scene textures. Defaults to 192. */
  readonly warnTotalTextureCount?: number;
  /** Warn threshold for active scene-graph nodes (sprites/meshes) before recommending instancing. Defaults to 4000. */
  readonly warnActiveNodeCount?: number;
  /** Critical threshold for active scene-graph nodes. Defaults to 15000. */
  readonly criticalActiveNodeCount?: number;
  /** Escalates VSync-masked capture detection from info to warn (for --require-uncapped benchmarks). */
  readonly requireUncapped?: boolean;
}

export interface TraceAnalysisReport {
  readonly fileVersion: unknown;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly captureDurationSeconds: number;
  readonly eventCount: number;
  readonly contexts: readonly string[];
  readonly missingLanes: readonly unknown[];
  readonly droppedEvents: number;
  readonly worstFrames: readonly TraceFrameSample[];
  readonly dominantTimers: readonly Omit<ProfilerTimerSummary, "key" | "contextId">[];
  readonly counterPeaks: readonly TraceCounterSummary[];
  readonly warningsAndErrors: readonly TraceLogWarningOrError[];
  readonly gpuBandwidth: TraceGpuBandwidthSummary;
  readonly sceneResources: TraceSceneResourceSummary;
  readonly bottleneckFindings: readonly TraceBottleneckFinding[];
  readonly profilerOverhead: {
    readonly samples: number;
    readonly p95Ms: number;
    readonly maximumMs: number;
    readonly totalMs: number;
  };
  readonly profilerCoordination: {
    readonly samples: number;
    readonly p95Ms: number;
    readonly maximumMs: number;
  };
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

export function locatedProfilerEvents<T extends ProfilerEvent["kind"]>(
  snapshot: ProfilerSnapshot | null | undefined,
  kind: T,
): LocatedProfilerEvent<Extract<ProfilerEvent, { kind: T }>>[] {
  if (!snapshot) return [];
  return snapshot.contexts.flatMap((context) =>
    context.events
      .filter((event): event is Extract<ProfilerEvent, { kind: T }> => event.kind === kind)
      .map((event) => ({ context, event })),
  );
}

export function locatedEventMatches(
  located: LocatedProfilerEvent,
  search: string,
  contextId: string,
  category: string,
  logLevel = "",
): boolean {
  if (contextId && located.context.context.id !== contextId) return false;
  if (category && located.event.category !== category) return false;
  if (logLevel && (located.event.kind !== "log" || located.event.level !== logLevel)) return false;
  const trimmed = search.trim();
  if (!trimmed) return true;
  const levelText = located.event.kind === "log" ? ` ${located.event.level}` : "";
  const haystack = `${located.context.context.id} ${located.event.name} ${located.event.category} ${located.context.context.threadName}${levelText}`;
  return haystack.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase());
}

/**
 * Compute inclusive, exclusive, p95, and max durations per `(contextId, category, name)`
 * in O(N log N) time using per-thread nesting stacks.
 * Pass `allContextSpans` when filtering so filtered child spans are still subtracted from parent exclusive time.
 */
export function summarizeProfilerTimers(
  spans: readonly LocatedProfilerEvent<ProfilerSpanEvent>[],
  options: {
    readonly allSpans?: readonly LocatedProfilerEvent<ProfilerSpanEvent>[];
    readonly excludeInterrupted?: boolean;
  } = {},
): ProfilerTimerSummary[] {
  const sourceSpans = options.allSpans ?? spans;
  const includedSequences =
    options.allSpans && options.allSpans !== spans
      ? new Set(spans.map((item) => `${item.context.context.id}:${item.event.sequence}`))
      : null;
  const excludeInterrupted = options.excludeInterrupted ?? true;

  const grouped = new Map<
    string,
    {
      name: string;
      category: string;
      thread: string;
      contextId: string;
      inclusive: number[];
      exclusive: number[];
    }
  >();
  const byContext = new Map<string, LocatedProfilerEvent<ProfilerSpanEvent>[]>();
  for (const span of sourceSpans) {
    const id = span.context.context.id;
    const list = byContext.get(id);
    if (list) list.push(span);
    else byContext.set(id, [span]);
  }

  for (const [contextId, contextSpans] of byContext) {
    contextSpans.sort(
      (left, right) =>
        left.event.timestampUs - right.event.timestampUs || left.event.depth - right.event.depth,
    );
    const directChildUs = new Map<number, number>();
    const stack: LocatedProfilerEvent<ProfilerSpanEvent>[] = [];
    for (const located of contextSpans) {
      const span = located.event;
      const end = span.timestampUs + span.durationUs;
      while (stack.length > 0) {
        const top = stack.at(-1)!;
        if (
          top.event.depth < span.depth &&
          top.event.timestampUs + top.event.durationUs >= end
        ) {
          break;
        }
        stack.pop();
      }
      const parent = stack.at(-1);
      if (parent) {
        directChildUs.set(
          parent.event.sequence,
          (directChildUs.get(parent.event.sequence) ?? 0) + span.durationUs,
        );
      }
      stack.push(located);
    }

    for (const located of contextSpans) {
      const span = located.event;
      if (excludeInterrupted && span.fields?.interrupted) continue;
      if (includedSequences && !includedSequences.has(`${contextId}:${span.sequence}`)) continue;
      const key = `${contextId}|${span.category}|${span.name}`;
      const row = grouped.get(key) ?? {
        name: span.name,
        category: span.category,
        thread: located.context.context.threadName,
        contextId,
        inclusive: [],
        exclusive: [],
      };
      row.inclusive.push(span.durationUs / 1_000);
      row.exclusive.push(
        Math.max(0, span.durationUs - (directChildUs.get(span.sequence) ?? 0)) / 1_000,
      );
      grouped.set(key, row);
    }
  }

  return [...grouped.entries()]
    .map(([key, row]) => ({
      key,
      name: row.name,
      category: row.category,
      thread: row.thread,
      contextId: row.contextId,
      calls: row.inclusive.length,
      inclusiveMs: row.inclusive.reduce((sum, value) => sum + value, 0),
      exclusiveMs: row.exclusive.reduce((sum, value) => sum + value, 0),
      p95Ms: percentile(row.inclusive, 0.95),
      maximumMs: Math.max(...row.inclusive, 0),
    }))
    .sort((left, right) => right.inclusiveMs - left.inclusiveMs);
}

export function groupProfilerCounters(
  counters: readonly LocatedProfilerEvent<ProfilerCounterEvent>[],
): ProfilerCounterGroup[] {
  const groups = new Map<string, LocatedProfilerEvent<ProfilerCounterEvent>[]>();
  for (const counter of counters) {
    const key = `${counter.context.context.id}|${counter.event.category}|${counter.event.name}`;
    const entries = groups.get(key);
    if (entries) entries.push(counter);
    else groups.set(key, [counter]);
  }
  return [...groups.entries()].map(([key, entries]) => {
    const first = entries[0]!;
    const last = entries.at(-1)!;
    return {
      key,
      name: last.event.name,
      category: last.event.category,
      thread: first.context.context.threadName,
      contextId: first.context.context.id,
      unit: last.event.unit,
      entries,
      latest: last.event.value,
      peak: Math.max(...entries.map((entry) => entry.event.value)),
    };
  });
}

type TimedTraceSpan = ChromeTraceEvent & { readonly ts: number; readonly dur: number };

function traceIdentity(event: { readonly pid: number; readonly tid: number }): string {
  return `${event.pid}:${event.tid}`;
}

export function analyzeProfileTrace(
  trace: ChromeTraceDocument,
  options: TraceAnalysisOptions = {},
): TraceAnalysisReport {
  if (!trace || !Array.isArray(trace.traceEvents)) {
    throw new Error("traceEvents is missing");
  }
  const frameCounterNames = options.frameCounterNames ?? ["Frame interval", "Tick wall time"];
  const frameSpanNames = options.frameSpanNames ?? [
    "Renderer frame",
    "Authoritative simulation step",
  ];
  const maxWorstFrames = options.maxWorstFrames ?? 10;
  const maxDominantTimers = options.maxDominantTimers ?? 20;
  const maxCounterPeaks = options.maxCounterPeaks ?? 20;

  const events = trace.traceEvents;
  const threadNames = new Map<string, string>();
  for (const event of events) {
    if (event.ph === "M" && event.name === "thread_name") {
      threadNames.set(traceIdentity(event), String(event.args?.name ?? traceIdentity(event)));
    }
  }
  const spans = events.filter(
    (event): event is TimedTraceSpan =>
      event.ph === "X" && Number.isFinite(event.ts) && Number.isFinite(event.dur),
  );
  const spansByThread = new Map<string, TimedTraceSpan[]>();
  for (const span of spans) {
    const key = traceIdentity(span);
    const entries = spansByThread.get(key);
    if (entries) entries.push(span);
    else spansByThread.set(key, [span]);
  }

  const timers = new Map<
    string,
    {
      name: string;
      category: string;
      thread: string;
      inclusiveUs: number[];
      exclusiveUs: number[];
    }
  >();
  for (const [threadId, entries] of spansByThread) {
    const depthOf = (event: TimedTraceSpan) => Number(event.args?.depth ?? 0);
    entries.sort((left, right) => left.ts - right.ts || depthOf(left) - depthOf(right));
    const children = new Map<TimedTraceSpan, number>();
    const stack: TimedTraceSpan[] = [];
    for (const span of entries) {
      while (stack.length > 0) {
        const parent = stack.at(-1)!;
        if (depthOf(parent) < depthOf(span) && parent.ts + parent.dur >= span.ts + span.dur) {
          break;
        }
        stack.pop();
      }
      const parent = stack.at(-1);
      if (parent) children.set(parent, (children.get(parent) ?? 0) + span.dur);
      stack.push(span);
    }
    for (const span of entries) {
      if (span.args?.interrupted) continue;
      const childDuration = children.get(span) ?? 0;
      const key = `${threadId}|${span.cat ?? ""}|${span.name}`;
      const row = timers.get(key) ?? {
        name: span.name,
        category: span.cat ?? "",
        thread: threadNames.get(threadId) ?? threadId,
        inclusiveUs: [],
        exclusiveUs: [],
      };
      row.inclusiveUs.push(span.dur);
      row.exclusiveUs.push(Math.max(0, span.dur - childDuration));
      timers.set(key, row);
    }
  }

  const timerRows = [...timers.values()]
    .map((row) => ({
      name: row.name,
      category: row.category,
      thread: row.thread,
      calls: row.inclusiveUs.length,
      inclusiveMs: row.inclusiveUs.reduce((sum, value) => sum + value, 0) / 1_000,
      exclusiveMs: row.exclusiveUs.reduce((sum, value) => sum + value, 0) / 1_000,
      p95Ms: percentile(row.inclusiveUs, 0.95) / 1_000,
      maximumMs: Math.max(...row.inclusiveUs, 0) / 1_000,
    }))
    .sort((left, right) => right.inclusiveMs - left.inclusiveMs);

  const counterFrameRows: TraceFrameSample[] = events
    .filter(
      (event) =>
        event.ph === "C" &&
        Number.isFinite(event.ts) &&
        frameCounterNames.includes(event.name),
    )
    .map((event) => ({
      name: event.name,
      thread: threadNames.get(traceIdentity(event)) ?? traceIdentity(event),
      frameId: event.args?.frameId ?? null,
      durationMs: Number(event.args?.value),
      timestampUs: event.ts!,
    }))
    .filter((row) => Number.isFinite(row.durationMs));

  const spanFrameRows: TraceFrameSample[] = spans
    .filter((span) => frameSpanNames.includes(span.name))
    .map((span) => ({
      name: span.name,
      thread: threadNames.get(traceIdentity(span)) ?? traceIdentity(span),
      frameId: span.args?.frameId ?? null,
      durationMs: span.dur / 1_000,
      timestampUs: span.ts,
    }));

  const allFrameSamples = counterFrameRows.length > 0 ? counterFrameRows : spanFrameRows;
  const frameRows = [...allFrameSamples]
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, maxWorstFrames);

  const counterGroups = new Map<
    string,
    { name: string; category: string; thread: string; unit: unknown; values: number[] }
  >();
  for (const counter of events.filter((event) => event.ph === "C")) {
    const value = Number(counter.args?.value);
    if (!Number.isFinite(value)) continue;
    const key = `${traceIdentity(counter)}|${counter.cat ?? ""}|${counter.name}`;
    const row = counterGroups.get(key) ?? {
      name: counter.name,
      category: counter.cat ?? "",
      thread: threadNames.get(traceIdentity(counter)) ?? traceIdentity(counter),
      unit: counter.args?.unit ?? "value",
      values: [] as number[],
    };
    row.values.push(value);
    counterGroups.set(key, row);
  }

  const counters = [...counterGroups.values()]
    .map((row) => ({
      name: row.name,
      category: row.category,
      thread: row.thread,
      unit: row.unit,
      samples: row.values.length,
      latest: row.values.at(-1),
      peak: Math.max(...row.values),
    }))
    .sort((left, right) => Math.abs(right.peak) - Math.abs(left.peak));

  const logs = events
    .filter(
      (event) =>
        event.ph === "i" &&
        event.cat === "log" &&
        (event.args?.level === "warn" || event.args?.level === "error"),
    )
    .map((event) => ({
      level: event.args?.level,
      event: event.name,
      thread: threadNames.get(traceIdentity(event)) ?? traceIdentity(event),
      fields: event.args,
    }));

  const profilerSpans = spans.filter(
    (event) => event.cat === "profiler" || event.cat === "profiler.ui",
  );
  const profilerCoordinationDurations = spans
    .filter((event) => event.cat === "profiler.coordination")
    .map((event) => event.dur / 1_000);
  const profilerDurations = [
    ...profilerSpans.map((event) => event.dur / 1_000),
    ...events
      .filter((event) => event.ph === "C" && event.cat === "profiler.ui")
      .map((event) => Number(event.args?.value))
      .filter(Number.isFinite),
  ];

  const otherData = trace.otherData ?? {};
  const rawContexts = Array.isArray(otherData.contexts) ? otherData.contexts : [];
  const rawDurationSeconds =
    (Number(otherData.captureEndUs ?? 0) - Number(otherData.captureStartUs ?? 0)) / 1_000_000;
  const eventTimestamps = events
    .map((event) => (Number.isFinite(event.ts) ? Number(event.ts) : NaN))
    .filter(Number.isFinite);
  const fallbackDurationSeconds =
    eventTimestamps.length >= 2
      ? Math.max(0, (Math.max(...eventTimestamps) - Math.min(...eventTimestamps)) / 1_000_000)
      : 0;
  const captureDurationSeconds =
    rawDurationSeconds > 0 ? rawDurationSeconds : fallbackDurationSeconds;

  const counterValuesByName = (targetName: string): number[] => {
    const out: number[] = [];
    for (const row of counterGroups.values()) {
      if (row.name === targetName) out.push(...row.values);
    }
    return out;
  };

  const texUploadSamples = counterValuesByName(GPU_TEXTURE_UPLOAD_BYTES_COUNTER);
  const bufUploadSamples = counterValuesByName(GPU_BUFFER_UPLOAD_BYTES_COUNTER);
  const explicitTotalSamples = counterValuesByName(GPU_UPLOAD_BYTES_COUNTER);
  const uploadCallSamples = counterValuesByName(GPU_UPLOAD_CALLS_COUNTER);
  const drawCallSamples = counterValuesByName(GPU_DRAW_CALLS_COUNTER);
  const renderPassSamples = counterValuesByName(GPU_RENDER_PASSES_COUNTER);
  const bindGroupSamples = counterValuesByName(GPU_BIND_GROUPS_COUNTER);
  const pipelineSwitchSamples = counterValuesByName(GPU_PIPELINE_SWITCHES_COUNTER);
  const gpuDrawDurationSamples = counterValuesByName(GPU_DRAW_DURATION_MS_COUNTER);
  const stateResetSamples = counterValuesByName(GPU_STATE_RESETS_COUNTER);

  const totalTextureUploadBytes = texUploadSamples.reduce((sum, value) => sum + value, 0);
  const totalBufferUploadBytes = bufUploadSamples.reduce((sum, value) => sum + value, 0);
  const combinedSamples =
    explicitTotalSamples.length > 0
      ? explicitTotalSamples
      : texUploadSamples.length > 0 || bufUploadSamples.length > 0
        ? Array.from(
            { length: Math.max(texUploadSamples.length, bufUploadSamples.length) },
            (_, idx) => (texUploadSamples[idx] ?? 0) + (bufUploadSamples[idx] ?? 0),
          )
        : [];
  const totalUploadBytes =
    explicitTotalSamples.length > 0
      ? explicitTotalSamples.reduce((sum, value) => sum + value, 0)
      : totalTextureUploadBytes + totalBufferUploadBytes;
  const uploadMbps =
    captureDurationSeconds > 0
      ? totalUploadBytes / (1024 * 1024) / captureDurationSeconds
      : 0;

  const latestOrNull = (name: string): number | null => {
    const values = counterValuesByName(name);
    return values.length > 0 ? values.at(-1)! : null;
  };
  const peakOrZero = (name: string): number => {
    const values = counterValuesByName(name);
    return values.length > 0 ? Math.max(...values, 0) : 0;
  };

  const liveTextures = latestOrNull(GPU_LIVE_TEXTURES_COUNTER);
  const smallTextures = latestOrNull(GPU_SMALL_TEXTURES_COUNTER);
  const effectiveFrameSamples = Math.max(
    combinedSamples.length,
    drawCallSamples.length,
    renderPassSamples.length,
  );

  const gpuBandwidth: TraceGpuBandwidthSummary = {
    frameSamples: effectiveFrameSamples,
    totalUploadBytes,
    totalTextureUploadBytes,
    totalBufferUploadBytes,
    uploadMegabytesPerSecond: Number(uploadMbps.toFixed(3)),
    meanUploadBytesPerFrame:
      combinedSamples.length > 0 ? totalUploadBytes / combinedSamples.length : 0,
    p95UploadBytesPerFrame: percentile(combinedSamples, 0.95),
    peakUploadBytesPerFrame: Math.max(...combinedSamples, 0),
    peakUploadCallsPerFrame: Math.max(...uploadCallSamples, 0),
    p95DrawCallsPerFrame: percentile(drawCallSamples, 0.95),
    peakDrawCallsPerFrame: Math.max(...drawCallSamples, 0),
    p95RenderPassesPerFrame: percentile(renderPassSamples, 0.95),
    peakRenderPassesPerFrame: Math.max(...renderPassSamples, 0),
    p95BindGroupsPerFrame: percentile(bindGroupSamples, 0.95),
    peakBindGroupsPerFrame: Math.max(...bindGroupSamples, 0),
    p95PipelineSwitchesPerFrame: percentile(pipelineSwitchSamples, 0.95),
    peakPipelineSwitchesPerFrame: Math.max(...pipelineSwitchSamples, 0),
    liveTextures,
    smallTextures,
    p95GpuDrawDurationMs:
      gpuDrawDurationSamples.length > 0
        ? Number(percentile(gpuDrawDurationSamples, 0.95).toFixed(3))
        : null,
    maxGpuDrawDurationMs:
      gpuDrawDurationSamples.length > 0
        ? Number(Math.max(...gpuDrawDurationSamples, 0).toFixed(3))
        : null,
    totalStateResets: stateResetSamples.reduce((sum, value) => sum + value, 0),
  };

  const totalNodes = latestOrNull(SCENE_TOTAL_NODES_COUNTER);
  const activeNodes = latestOrNull(SCENE_ACTIVE_NODES_COUNTER);
  const explicitDisabledNodes = latestOrNull(SCENE_DISABLED_NODES_COUNTER);
  const disabledNodes =
    explicitDisabledNodes ??
    (totalNodes !== null && activeNodes !== null ? Math.max(0, totalNodes - activeNodes) : null);
  const disabledNodeRatio =
    totalNodes !== null && totalNodes > 0 && disabledNodes !== null
      ? Number((disabledNodes / totalNodes).toFixed(4))
      : null;

  const sceneResources: TraceSceneResourceSummary = {
    totalNodes,
    activeNodes,
    disabledNodes,
    disabledNodeRatio,
    totalVertices: latestOrNull(SCENE_TOTAL_VERTICES_COUNTER),
    totalTextures: latestOrNull(SCENE_TEXTURES_COUNTER) ?? liveTextures,
    estimatedVramBytes: latestOrNull(SCENE_ESTIMATED_VRAM_BYTES_COUNTER),
    duplicateAssetLoads: peakOrZero(SCENE_DUPLICATE_ASSET_LOADS_COUNTER),
  };

  const findings: TraceBottleneckFinding[] = [];
  const warnUploadMbps = options.warnGpuUploadMbps ?? 8;
  const criticalUploadMbps = options.criticalGpuUploadMbps ?? 32;
  const warnUploadBpf = options.warnGpuUploadBytesPerFrame ?? 256 * 1024;
  const criticalUploadBpf = options.criticalGpuUploadBytesPerFrame ?? 1024 * 1024;

  if (
    gpuBandwidth.uploadMegabytesPerSecond >= warnUploadMbps ||
    gpuBandwidth.p95UploadBytesPerFrame >= warnUploadBpf
  ) {
    const isCritical =
      gpuBandwidth.uploadMegabytesPerSecond >= criticalUploadMbps ||
      gpuBandwidth.p95UploadBytesPerFrame >= criticalUploadBpf;
    findings.push({
      kind: "sustained-gpu-upload-bandwidth",
      severity: isCritical ? "critical" : "warn",
      title: "High CPU-to-GPU per-frame upload bandwidth",
      summary: `Sustained ${gpuBandwidth.uploadMegabytesPerSecond.toFixed(2)} MB/s (${(gpuBandwidth.p95UploadBytesPerFrame / 1024).toFixed(1)} KiB p95/frame, peak ${(gpuBandwidth.peakUploadBytesPerFrame / 1024).toFixed(1)} KiB/frame). Async driver staging often hides PCIe transfer cost from JS CPU timers while throttling CrGpuMain/compositor throughput.`,
      recommendation:
        "Audit texSubImage2D / writeTexture / bufferSubData callers. Static worlds, tilemaps, terrain, and sprite atlases should upload 0 B/frame during camera panning by using GPU index textures and shader UV indirection instead of CPU software blitting.",
      metrics: {
        uploadMbps: gpuBandwidth.uploadMegabytesPerSecond,
        p95BytesPerFrame: gpuBandwidth.p95UploadBytesPerFrame,
        peakBytesPerFrame: gpuBandwidth.peakUploadBytesPerFrame,
        totalUploadBytes: gpuBandwidth.totalUploadBytes,
      },
    });
  }

  if (sceneResources.duplicateAssetLoads > 0) {
    findings.push({
      kind: "duplicate-asset-pipeline",
      severity: "critical",
      title: "Duplicate asset decoding or parallel rendering pipeline detected",
      summary: `${sceneResources.duplicateAssetLoads} duplicate asset load(s) recorded in scene diagnostics.`,
      recommendation:
        "Trace the asset from disk/archive through CPU decode to VRAM upload and eliminate shadowed/parallel pipelines that decode or upload the same asset twice.",
      metrics: {
        duplicateAssetLoads: sceneResources.duplicateAssetLoads,
      },
    });
  }

  const warnDisabledCount = options.warnDisabledNodeCount ?? 16;
  const warnDisabledRatio = options.warnDisabledNodeRatio ?? 0.25;
  if (
    disabledNodes !== null &&
    disabledNodes >= warnDisabledCount &&
    (disabledNodeRatio === null || disabledNodeRatio >= warnDisabledRatio)
  ) {
    findings.push({
      kind: "shadowed-scene-resources",
      severity: disabledNodeRatio !== null && disabledNodeRatio >= 0.5 ? "critical" : "warn",
      title: "Large number of disabled/hidden scene nodes allocated in memory",
      summary: `${disabledNodes} of ${totalNodes ?? disabledNodes} scene nodes (${disabledNodeRatio !== null ? `${(disabledNodeRatio * 100).toFixed(1)}%` : "unbounded"}) are allocated but disabled.`,
      recommendation:
        "Verify whether static meshes/sprites are built during level load and immediately hidden each frame by an override pass. Skip building unused geometry or dispose shadowed pipelines.",
      metrics: {
        disabledNodes,
        ...(totalNodes !== null ? { totalNodes } : {}),
        ...(disabledNodeRatio !== null ? { disabledNodeRatio } : {}),
      },
    });
  }

  if (gpuBandwidth.totalStateResets > 0 && gpuBandwidth.frameSamples > 0) {
    const resetsPerFrame = gpuBandwidth.totalStateResets / gpuBandwidth.frameSamples;
    if (resetsPerFrame >= 1) {
      findings.push({
        kind: "gpu-state-reset-churn",
        severity: resetsPerFrame >= 4 ? "critical" : "warn",
        title: "Per-frame GPU material/pipeline state cache resets",
        summary: `${gpuBandwidth.totalStateResets} GPU state cache resets across ${gpuBandwidth.frameSamples} frames (${resetsPerFrame.toFixed(2)}/frame), smearing shader/VAO/uniform rebind cost across downstream draw calls.`,
        recommendation:
          "Integrate custom passes with the engine's native material/pipeline state wrapper instead of issuing raw WebGL state mutations followed by resetCachedMaterial().",
        metrics: {
          totalStateResets: gpuBandwidth.totalStateResets,
          resetsPerFrame: Number(resetsPerFrame.toFixed(3)),
        },
      });
    }
  }

  const warnDraws = options.warnDrawCallsPerFrame ?? 1_000;
  const criticalDraws = options.criticalDrawCallsPerFrame ?? 3_000;
  if (gpuBandwidth.p95DrawCallsPerFrame >= warnDraws) {
    findings.push({
      kind: "high-draw-call-rate",
      severity: gpuBandwidth.p95DrawCallsPerFrame >= criticalDraws ? "critical" : "warn",
      title: "High GPU draw-call submission rate",
      summary: `p95 ${gpuBandwidth.p95DrawCallsPerFrame} draw calls/frame (peak ${gpuBandwidth.peakDrawCallsPerFrame}).`,
      recommendation:
        "Batch static geometry, pack shared textures into atlases or 2D texture arrays, and use instanced drawing for repeated sprites/meshes.",
      metrics: {
        p95DrawCalls: gpuBandwidth.p95DrawCallsPerFrame,
        peakDrawCalls: gpuBandwidth.peakDrawCallsPerFrame,
      },
    });
  }

  const explicitBudgets = [
    ...counterValuesByName("Frame budget"),
    ...counterValuesByName("Tick budget"),
  ];
  const budgetMs =
    explicitBudgets.length > 0 ? explicitBudgets.at(-1)! : (options.frameBudgetMs ?? 16.67);
  if (allFrameSamples.length > 0) {
    const durations = allFrameSamples.map((sample) => sample.durationMs);
    const p95FrameMs = percentile(durations, 0.95);
    const maxFrameMs = Math.max(...durations, 0);
    if (p95FrameMs > budgetMs + 0.01) {
      findings.push({
        kind: "frame-budget-exceeded",
        severity: p95FrameMs > budgetMs * 1.5 ? "critical" : "warn",
        title: "Frame or simulation tick p95 exceeds target budget",
        summary: `p95 ${p95FrameMs.toFixed(2)} ms (max ${maxFrameMs.toFixed(2)} ms) exceeds ${budgetMs.toFixed(2)} ms budget.`,
        recommendation:
          "Inspect dominant exclusive timers AND check GPU upload bandwidth / CrGpuMain contention before micro-optimizing leaf allocations.",
        metrics: {
          p95FrameMs: Number(p95FrameMs.toFixed(3)),
          maxFrameMs: Number(maxFrameMs.toFixed(3)),
          budgetMs: Number(budgetMs.toFixed(3)),
        },
      });
    }
  }

  const warnPasses = options.warnRenderPassesPerFrame ?? 8;
  const criticalPasses = options.criticalRenderPassesPerFrame ?? 20;
  if (gpuBandwidth.p95RenderPassesPerFrame >= warnPasses) {
    findings.push({
      kind: "excessive-render-passes",
      severity: gpuBandwidth.p95RenderPassesPerFrame >= criticalPasses ? "critical" : "warn",
      title: "High per-frame GPU render-pass / offscreen RTT count",
      summary: `p95 ${gpuBandwidth.p95RenderPassesPerFrame} render/compute passes per frame (peak ${gpuBandwidth.peakRenderPassesPerFrame}). Each offscreen RenderTexture/Filter pass multiplies scene traversal and GPU bandwidth.`,
      recommendation:
        "Audit per-object Filter attachments, dual-ambient lightmap filters, shadow cascades, and post-process RTTs. Merge lighting/occlusion math inline into the surface shader or dirty-gate static RTTs.",
      metrics: {
        p95RenderPasses: gpuBandwidth.p95RenderPassesPerFrame,
        peakRenderPasses: gpuBandwidth.peakRenderPassesPerFrame,
      },
    });
  }

  const warnBindGroups = options.warnBindGroupsPerFrame ?? 250;
  const criticalBindGroups = options.criticalBindGroupsPerFrame ?? 800;
  if (gpuBandwidth.p95BindGroupsPerFrame >= warnBindGroups) {
    findings.push({
      kind: "high-bind-group-churn",
      severity: gpuBandwidth.p95BindGroupsPerFrame >= criticalBindGroups ? "critical" : "warn",
      title: "High per-frame GPU bind-group / texture-bind churn",
      summary: `p95 ${gpuBandwidth.p95BindGroupsPerFrame} bind-group/texture binds and ${gpuBandwidth.p95PipelineSwitchesPerFrame} pipeline switches per frame across ${gpuBandwidth.p95DrawCallsPerFrame} draws.`,
      recommendation:
        "Pack individual sprite/tile/material textures into shared 2048-4096 atlases or TEXTURE_2D_ARRAY layers so batchers stay within multi-texture batch limits without splitting GPUBindGroups.",
      metrics: {
        p95BindGroups: gpuBandwidth.p95BindGroupsPerFrame,
        peakBindGroups: gpuBandwidth.peakBindGroupsPerFrame,
        p95PipelineSwitches: gpuBandwidth.p95PipelineSwitchesPerFrame,
      },
    });
  }

  const warnSmallTex = options.warnSmallTextureCount ?? 64;
  const criticalSmallTex = options.criticalSmallTextureCount ?? 256;
  const warnTotalTex = options.warnTotalTextureCount ?? 192;
  const observedTextures = sceneResources.totalTextures ?? liveTextures ?? 0;
  const observedSmallTextures = smallTextures ?? 0;
  if (observedSmallTextures >= warnSmallTex || observedTextures >= warnTotalTex) {
    const isCrit =
      observedSmallTextures >= criticalSmallTex || observedTextures >= warnTotalTex * 3;
    findings.push({
      kind: "texture-atlas-fragmentation",
      severity: isCrit ? "critical" : "warn",
      title: "Un-atlased GPU texture fragmentation detected",
      summary:
        observedSmallTextures >= warnSmallTex
          ? `${observedSmallTextures} small GPU textures (<= 128px) out of ${observedTextures} live textures break sprite/tile batchers and inflate descriptor/VRAM overhead.`
          : `${observedTextures} live GPU textures allocated; distinct TextureSources break multi-texture batchers (typically 16 textures/batch).`,
      recommendation:
        "Pack static tiles, props, icons, and multi-direction actor clips into shared mega-atlases or TEXTURE_2D_ARRAY pages instead of 1-frame GPU textures per asset.",
      metrics: {
        totalTextures: observedTextures,
        smallTextures: observedSmallTextures,
      },
    });
  }

  const warnActiveNodes = options.warnActiveNodeCount ?? 4_000;
  const criticalActiveNodes = options.criticalActiveNodeCount ?? 15_000;
  if (activeNodes !== null && activeNodes >= warnActiveNodes) {
    findings.push({
      kind: "excessive-active-scene-nodes",
      severity: activeNodes >= criticalActiveNodes ? "critical" : "warn",
      title: "Bloated active scene-graph node count (CPU traversal/culling bottleneck)",
      summary: `${activeNodes} active scene-graph nodes (total ${totalNodes ?? activeNodes}). Representing static grids, tiles, foliage, or crowds as thousands of JS Sprite/Mesh objects wastes V8 heap and forces O(N) CPU culling.`,
      recommendation:
        "Replace per-tile/per-prop scene-graph objects with hardware-instanced meshes (drawIndexed with instanceCount) or a single-quad GPU index-texture lookup shader.",
      metrics: {
        activeNodes,
        ...(totalNodes !== null ? { totalNodes } : {}),
      },
    });
  }

  // Detect VSync-capped captures hiding true CPU/GPU architectural headroom
  const frameIntervalSamples = counterValuesByName("Frame interval");
  if (frameIntervalSamples.length >= 20) {
    const p50Interval = percentile(frameIntervalSamples, 0.5);
    const p95Interval = percentile(frameIntervalSamples, 0.95);
    const commonRefreshPeriodsMs = [16.667, 13.889, 13.333, 11.111, 8.333, 6.944];
    const matchedPeriod = commonRefreshPeriodsMs.find(
      (period) => Math.abs(p50Interval - period) <= 0.65 && Math.abs(p95Interval - period) <= 1.25,
    );
    if (matchedPeriod !== undefined) {
      const topRenderTimer = timerRows.find(
        (t) =>
          t.category === "renderer" ||
          t.category === "render" ||
          /scene update|renderer frame|draw submission/i.test(t.name),
      );
      const p95CpuMs = topRenderTimer?.p95Ms ?? 0;
      const p95GpuMs = gpuBandwidth.p95GpuDrawDurationMs ?? 0;
      const busiestMeasuredMs = Math.max(p95CpuMs, p95GpuMs);
      if (busiestMeasuredMs < matchedPeriod * 0.7) {
        const approxHz = Math.round(1000 / matchedPeriod);
        findings.push({
          kind: "vsync-masked-headroom",
          severity: options.requireUncapped ? "warn" : "info",
          title: `Capture is VSync-locked (~ ${approxHz} Hz) and masks true CPU/GPU headroom`,
          summary: `Frame interval p50 ${p50Interval.toFixed(2)} ms / p95 ${p95Interval.toFixed(2)} ms is pinned to display refresh while measured CPU p95 (${p95CpuMs.toFixed(2)} ms) and GPU p95 (${p95GpuMs.toFixed(2)} ms) stay under budget—hiding multi-millisecond architectural waste.`,
          recommendation:
            "Benchmark renderer changes uncapped (in Electron/Chromium pass --disable-frame-rate-limit --disable-gpu-vsync) and at worst-case zoomed-out frustums so 10x draw-call/RTT waste cannot hide under the VSync ceiling.",
          metrics: {
            refreshHz: approxHz,
            p50FrameIntervalMs: Number(p50Interval.toFixed(3)),
            p95FrameIntervalMs: Number(p95Interval.toFixed(3)),
            p95CpuRenderMs: Number(p95CpuMs.toFixed(3)),
            p95GpuDrawMs: Number(p95GpuMs.toFixed(3)),
          },
        });
      }
    }
  }

  const warnLifecycleMs = options.warnLifecycleSpanMs ?? 50;
  for (const timer of timerRows) {
    const isLifecycleCategory =
      timer.category === "lifecycle" ||
      timer.category === "load" ||
      timer.category === "scene.load";
    if (isLifecycleCategory && timer.maximumMs >= warnLifecycleMs) {
      findings.push({
        kind: "heavy-lifecycle-stall",
        severity: timer.maximumMs >= warnLifecycleMs * 4 ? "critical" : "warn",
        title: `Heavy lifecycle/load span: ${timer.name}`,
        summary: `${timer.thread}/${timer.name} blocked for ${timer.maximumMs.toFixed(2)} ms (${timer.calls} call(s), self ${timer.exclusiveMs.toFixed(2)} ms).`,
        recommendation:
          "Audit cold scene/map loading for duplicate archive decoding, synchronous PNG/JSON decompression on the main thread, or building geometry that is later disabled.",
        metrics: {
          span: timer.name,
          maximumMs: Number(timer.maximumMs.toFixed(3)),
          exclusiveMs: Number(timer.exclusiveMs.toFixed(3)),
          calls: timer.calls,
        },
      });
    }
  }

  return {
    fileVersion: otherData.schemaVersion ?? null,
    metadata: (otherData.metadata as Readonly<Record<string, unknown>> | undefined) ?? {},
    captureDurationSeconds,
    eventCount: events.length,
    contexts: [...threadNames.values()],
    missingLanes: Array.isArray(otherData.incompleteContexts) ? otherData.incompleteContexts : [],
    droppedEvents: rawContexts.reduce(
      (sum: number, context: { droppedEvents?: number }) =>
        sum + Number(context?.droppedEvents ?? 0),
      0,
    ),
    worstFrames: frameRows,
    dominantTimers: timerRows.slice(0, maxDominantTimers),
    counterPeaks: counters.slice(0, maxCounterPeaks),
    warningsAndErrors: logs,
    gpuBandwidth,
    sceneResources,
    bottleneckFindings: findings,
    profilerOverhead: {
      samples: profilerDurations.length,
      p95Ms: percentile(profilerDurations, 0.95),
      maximumMs: Math.max(...profilerDurations, 0),
      totalMs: profilerDurations.reduce((sum, value) => sum + value, 0),
    },
    profilerCoordination: {
      samples: profilerCoordinationDurations.length,
      p95Ms: percentile(profilerCoordinationDurations, 0.95),
      maximumMs: Math.max(...profilerCoordinationDurations, 0),
    },
  };
}

function formatTable<T>(
  title: string,
  rows: readonly T[],
  columns: readonly [string, (row: T) => unknown][],
): string[] {
  const lines = ["", title];
  if (rows.length === 0) {
    lines.push("  none");
    return lines;
  }
  for (const row of rows) {
    lines.push(`  ${columns.map(([label, value]) => `${label}=${value(row)}`).join(" · ")}`);
  }
  return lines;
}

export function formatTraceAnalysisText(
  report: TraceAnalysisReport,
  options: {
    readonly label?: string;
    readonly worstFramesTitle?: string;
    readonly extraSections?: readonly string[];
  } = {},
): string {
  const appLabel =
    options.label ??
    (typeof report.metadata.application === "string" && report.metadata.application
      ? `${report.metadata.application} profile`
      : "MicroProfiler profile");
  const lines: string[] = [
    `${appLabel} · ${report.captureDurationSeconds.toFixed(2)} s · ${report.eventCount} events · ${report.contexts.length} lanes · ${report.droppedEvents} dropped`,
    `Missing lanes: ${report.missingLanes.join(", ") || "none"}`,
    ...formatTable(
      options.worstFramesTitle ?? "Worst frames and ticks",
      report.worstFrames,
      [
        ["thread", (row) => row.thread],
        ["frame", (row) => row.frameId ?? "—"],
        ["duration", (row) => `${row.durationMs.toFixed(3)} ms`],
      ],
    ),
    ...formatTable("Dominant timers", report.dominantTimers.slice(0, 10), [
      ["timer", (row) => `${row.thread}/${row.name}`],
      ["calls", (row) => row.calls],
      ["inclusive", (row) => `${row.inclusiveMs.toFixed(3)} ms`],
      ["exclusive", (row) => `${row.exclusiveMs.toFixed(3)} ms`],
      ["p95", (row) => `${row.p95Ms.toFixed(3)} ms`],
      ["max", (row) => `${row.maximumMs.toFixed(3)} ms`],
    ]),
    ...formatTable("Counter peaks", report.counterPeaks.slice(0, 10), [
      ["counter", (row) => `${row.thread}/${row.name}`],
      ["peak", (row) => `${row.peak} ${row.unit}`],
      ["latest", (row) => row.latest],
    ]),
    ...(report.gpuBandwidth.frameSamples > 0
      ? [
          "",
          `GPU bandwidth · ${(report.gpuBandwidth.totalUploadBytes / (1024 * 1024)).toFixed(2)} MB total (${report.gpuBandwidth.uploadMegabytesPerSecond.toFixed(2)} MB/s, p95 ${(report.gpuBandwidth.p95UploadBytesPerFrame / 1024).toFixed(1)} KiB/frame) · p95 draws ${report.gpuBandwidth.p95DrawCallsPerFrame} · p95 passes ${report.gpuBandwidth.p95RenderPassesPerFrame} · p95 binds ${report.gpuBandwidth.p95BindGroupsPerFrame}${report.gpuBandwidth.p95GpuDrawDurationMs !== null ? ` · GPU p95 ${report.gpuBandwidth.p95GpuDrawDurationMs.toFixed(2)} ms` : ""}${report.gpuBandwidth.liveTextures !== null ? ` · textures ${report.gpuBandwidth.liveTextures} (${report.gpuBandwidth.smallTextures ?? 0} small)` : ""}`,
        ]
      : []),
    ...formatTable("Bottleneck findings", report.bottleneckFindings, [
      ["severity", (row) => row.severity.toUpperCase()],
      ["kind", (row) => row.kind],
      ["title", (row) => row.title],
      ["summary", (row) => row.summary],
    ]),
    ...formatTable("Warnings and errors", report.warningsAndErrors, [
      ["level", (row) => row.level],
      ["thread", (row) => row.thread],
      ["event", (row) => row.event],
    ]),
    ...(options.extraSections ?? []),
    "",
    `Profiler overhead · ${report.profilerOverhead.samples} spans · p95 ${report.profilerOverhead.p95Ms.toFixed(3)} ms · max ${report.profilerOverhead.maximumMs.toFixed(3)} ms`,
    `Profiler coordination latency · ${report.profilerCoordination.samples} samples · p95 ${report.profilerCoordination.p95Ms.toFixed(3)} ms · max ${report.profilerCoordination.maximumMs.toFixed(3)} ms`,
  ];
  return lines.join("\n");
}
