// SPDX-License-Identifier: MIT
import {
  analyzeProfileTrace,
  type LocatedProfilerEvent,
  locatedEventMatches,
  locatedProfilerEvents,
  summarizeProfilerTimers,
} from "../analyze.ts";
import { profilerSnapshotToTrace } from "../trace.ts";
import type {
  ProfilerContextSnapshot,
  ProfilerEvent,
  ProfilerSnapshot,
  ProfilerSpanEvent,
} from "../types.ts";

export const PROFILER_TIMELINE_PALETTE = [
  "#39d5ef",
  "#f0a415",
  "#2dcf9b",
  "#cf71f2",
  "#ff6b63",
  "#62a5ff",
] as const;

const categoryColorCache = new Map<string, string>();

/** Choose a 1/2/5 ruler interval with enough CSS-pixel space for scaled localized labels. */
export function profilerTimelineTickStep(
  rangeUs: number,
  plotWidth: number,
  fontSize: number,
): number {
  const desired = Math.max(1, rangeUs / Math.max(1, Math.floor(plotWidth / (fontSize * 9))));
  const magnitude = 10 ** Math.floor(Math.log10(desired));
  return ([1, 2, 5, 10].find((factor) => factor * magnitude >= desired) ?? 10) * magnitude;
}

export function colorForCategory(
  category: string,
  palette: readonly string[] = PROFILER_TIMELINE_PALETTE,
): string {
  if (palette === PROFILER_TIMELINE_PALETTE) {
    const cached = categoryColorCache.get(category);
    if (cached) return cached;
  }
  let hash = 0;
  for (const character of category) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  const color = palette[Math.abs(hash) % palette.length] ?? "#39d5ef";
  if (palette === PROFILER_TIMELINE_PALETTE) {
    categoryColorCache.set(category, color);
  }
  return color;
}

export interface TimelineViewRange {
  readonly startUs: number;
  readonly endUs: number;
}

export interface TimelineHitRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly located: LocatedProfilerEvent<ProfilerSpanEvent>;
}

export function hitTestTimelineRegions(
  regions: readonly TimelineHitRegion[],
  x: number,
  y: number,
): TimelineHitRegion | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const candidate = regions[index];
    if (
      candidate &&
      x >= candidate.x &&
      x <= candidate.x + candidate.width &&
      y >= candidate.y &&
      y <= candidate.y + candidate.height
    ) {
      return candidate;
    }
  }
  return undefined;
}

export function zoomTimelineRange(
  current: TimelineViewRange | null,
  natural: TimelineViewRange,
  ratio: number,
  factor: number,
  minRangeUs = 100,
  maxRangeUs = Number.POSITIVE_INFINITY,
): TimelineViewRange {
  const active = current ?? natural;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const center = active.startUs + (active.endUs - active.startUs) * clampedRatio;
  const nextRange = Math.min(
    maxRangeUs,
    Math.max(minRangeUs, (active.endUs - active.startUs) * factor),
  );
  return {
    startUs: center - nextRange * clampedRatio,
    endUs: center + nextRange * (1 - clampedRatio),
  };
}

export function panTimelineRange(
  current: TimelineViewRange | null,
  natural: TimelineViewRange,
  shiftUs: number,
): TimelineViewRange {
  const active = current ?? natural;
  return {
    startUs: active.startUs + shiftUs,
    endUs: active.endUs + shiftUs,
  };
}

export interface DrawProfilerTimelineOptions {
  readonly canvas: HTMLCanvasElement;
  readonly snapshot: ProfilerSnapshot;
  readonly spansByContext: ReadonlyMap<string, readonly LocatedProfilerEvent<ProfilerSpanEvent>[]>;
  readonly width: number;
  readonly height: number;
  readonly rasterScale: number;
  readonly fontSize: number;
  readonly threadFilter?: string;
  readonly viewRange?: TimelineViewRange | null;
  readonly fontFamily?: string;
  readonly formatNumber?: (value: number) => string;
  readonly frameGraphContextId?: string;
  readonly frameGraphSpanName?: string;
  readonly frameBudgetMs?: number;
  readonly frameScaleMaxMs?: number;
  readonly hitBuffer?: TimelineHitRegion[];
}

/**
 * High-DPI Canvas2D timeline renderer shared across framework wrappers (React, Ember, Vanilla DOM).
 * Plot coordinates remain in CSS pixels while backing dimensions track `rasterScale`.
 */
export function drawProfilerTimelineCanvas(
  options: DrawProfilerTimelineOptions,
): readonly TimelineHitRegion[] {
  const { canvas, snapshot, spansByContext, width, height, rasterScale } = options;
  const context = canvas.getContext("2d");
  if (!context || width <= 0 || height <= 0) return [];

  const labelFont = Math.max(12, options.fontSize * 0.8);
  const backingWidth = Math.round(width * rasterScale);
  const backingHeight = Math.round(height * rasterScale);
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;

  const formatNumber = options.formatNumber ?? ((value: number) => String(Math.round(value * 1000) / 1000));
  context.setTransform(rasterScale, 0, 0, rasterScale, 0, 0);
  context.clearRect(0, 0, width, height);

  const naturalStart = snapshot.captureStartUs;
  const naturalEnd = Math.max(naturalStart + 1, snapshot.captureEndUs);
  const startUs = options.viewRange?.startUs ?? naturalStart;
  const endUs = options.viewRange?.endUs ?? naturalEnd;
  const rangeUs = Math.max(100, endUs - startUs);
  const labelWidth = Math.min(width * 0.35, labelFont * 15);
  const graphHeight = 78;
  const plotWidth = Math.max(1, width - labelWidth - 8);
  const microsecondsPerPixel = rangeUs / plotWidth;
  const laneContexts = snapshot.contexts.filter(
    (candidate) => !options.threadFilter || candidate.context.id === options.threadFilter,
  );
  const laneHeight = Math.max(34, (height - graphHeight) / Math.max(1, laneContexts.length));
  const xFor = (timestampUs: number) =>
    labelWidth + ((timestampUs - startUs) / rangeUs) * (width - labelWidth - 8);

  context.font = `${labelFont}px ${options.fontFamily ?? 'system-ui, -apple-system, sans-serif'}`;
  context.strokeStyle = "#243b48";
  context.fillStyle = "#8ca2ae";
  const divisionUs = profilerTimelineTickStep(rangeUs, plotWidth, labelFont);
  for (let marker = 0; marker <= rangeUs; marker += divisionUs) {
    const x = xFor(startUs + marker);
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
    if (x + labelFont * 9 < width) {
      context.fillText(`${formatNumber(marker / 1_000)} ms`, x + 2, labelFont);
    }
  }

  const frameContextId = options.frameGraphContextId ?? "renderer-main";
  const frameSpanName = options.frameGraphSpanName ?? "Renderer frame";
  const frameBudgetMs = options.frameBudgetMs ?? 16.67;
  const frameScaleMaxMs = options.frameScaleMaxMs ?? 33.34;

  context.strokeStyle = "#39d5ef";
  context.beginPath();
  let rendererFrameIndex = 0;
  for (const located of spansByContext.get(frameContextId) ?? []) {
    const event = located.event;
    if (
      event.name !== frameSpanName ||
      event.timestampUs < startUs ||
      event.timestampUs > endUs
    ) {
      continue;
    }
    const x = xFor(event.timestampUs);
    const y = graphHeight - 8 - Math.min(60, (event.durationUs / 1_000 / frameScaleMaxMs) * 60);
    if (rendererFrameIndex === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
    rendererFrameIndex += 1;
  }
  context.stroke();

  const referenceY = graphHeight - 8 - (frameBudgetMs / frameScaleMaxMs) * 60;
  context.strokeStyle = "#f0a415";
  context.beginPath();
  context.moveTo(labelWidth, referenceY);
  context.lineTo(width, referenceY);
  context.stroke();
  context.fillStyle = "#f0a415";
  context.fillText(`${formatNumber(frameBudgetMs)} ms`, 5, referenceY + 3);

  const hits = options.hitBuffer ?? [];
  hits.length = 0;
  const compactSpans: (LocatedProfilerEvent<ProfilerSpanEvent> | undefined)[] = [];
  const drawSpan = (
    located: LocatedProfilerEvent<ProfilerSpanEvent>,
    x: number,
    right: number,
    top: number,
  ): void => {
    const event = located.event;
    const y = top + 3 + Math.min(5, event.depth) * 5;
    const barHeight = Math.max(4, laneHeight - 9 - Math.min(5, event.depth) * 5);
    const barWidth = Math.max(1, right - x);
    context.fillStyle = colorForCategory(event.category);
    context.fillRect(x, y, barWidth, barHeight);
    if (barWidth > 55) {
      context.fillStyle = "#031017";
      context.fillText(event.name, x + 3, y + labelFont, Math.max(1, barWidth - 6));
    }
    hits.push({ x, y, width: barWidth, height: barHeight, located });
  };

  laneContexts.forEach((lane, laneIndex) => {
    const top = graphHeight + laneIndex * laneHeight;
    context.fillStyle = "#9db2bc";
    context.fillText(lane.context.threadName, 5, top + labelFont + 2, labelWidth - 10);
    const compactBucketWidth = 64;
    compactSpans.length = 0;
    for (const located of spansByContext.get(lane.context.id) ?? []) {
      const event = located.event;
      if (event.timestampUs + event.durationUs < startUs || event.timestampUs > endUs) continue;
      if (event.depth > 0 && microsecondsPerPixel > 500) continue;
      const x = Math.max(labelWidth, xFor(event.timestampUs));
      const right = Math.min(width, xFor(event.timestampUs + event.durationUs));
      if (right - x < 8) {
        const bucket = Math.max(0, Math.floor((x - labelWidth) / compactBucketWidth));
        const previous = compactSpans[bucket];
        if (!previous || event.durationUs > previous.event.durationUs) {
          compactSpans[bucket] = located;
        }
        continue;
      }
      drawSpan(located, x, right, top);
    }
    compactSpans.forEach((located, bucket) => {
      if (!located) return;
      const x = labelWidth + bucket * compactBucketWidth;
      drawSpan(located, x, Math.min(width, x + 2), top);
    });
  });

  return hits;
}

type OverlayEntry = { lane: string; context: ProfilerContextSnapshot; event: ProfilerEvent };
const OVERLAY_COLORS = ["#63bcac", "#7da6ec", "#e6aa69", "#bc98da", "#dc8881", "#a9c978"];
const formatMs = (value: number) => `${value.toFixed(2)} ms`;

function lastMatch<T>(rows: readonly T[], matches: (row: T) => boolean): T | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (matches(rows[index]!)) return rows[index];
  }
  return undefined;
}

/**
 * Framework-agnostic two-canvas (`graph` + `timeline`) and list controller
 * for lightweight DOM / Ember / Vanilla game overlays.
 */
export class MicroProfilerTimeline {
  #snapshot?: ProfilerSnapshot;
  #range?: [number, number];
  #hits: { x: number; y: number; width: number; height: number; entry: OverlayEntry }[] = [];
  #frames: { x: number; width: number; time: number; frameId?: number; lane: string }[] = [];
  readonly #canvas: HTMLCanvasElement;
  readonly #graph: HTMLCanvasElement;
  readonly #details: HTMLElement;
  readonly #list: HTMLElement;
  query = "";
  lane = "";
  category = "";

  constructor(
    canvas: HTMLCanvasElement,
    graph: HTMLCanvasElement,
    details: HTMLElement,
    list: HTMLElement,
  ) {
    this.#canvas = canvas;
    this.#graph = graph;
    this.#details = details;
    this.#list = list;
  }

  update(snapshot: ProfilerSnapshot): void {
    this.#snapshot = snapshot;
    this.draw();
  }

  #entries(): OverlayEntry[] {
    return (
      this.#snapshot?.contexts.flatMap((context) =>
        context.events.map((event) => ({ lane: context.context.id, context, event })),
      ) ?? []
    );
  }

  reset(): void {
    this.#range = undefined;
    this.draw();
  }

  clear(): void {
    this.#snapshot = undefined;
    this.#range = undefined;
    this.#hits = [];
    this.#frames = [];
    this.#list.replaceChildren();
  }

  #bounds(): [number, number] {
    const from = this.#snapshot?.captureStartUs ?? 0;
    return this.#range ?? [from, Math.max(from + 1_000, this.#snapshot?.captureEndUs ?? 1_000)];
  }

  zoom(x: number, factor: number): void {
    const [from, to] = this.#bounds();
    const ratio = Math.max(0, Math.min(1, (x - 92) / Math.max(1, this.#canvas.clientWidth - 92)));
    const length = Math.min(30_000_000, Math.max(1_000, (to - from) * factor));
    const center = from + ratio * (to - from);
    this.#range = [center - ratio * length, center + (1 - ratio) * length];
    this.draw();
  }

  pan(pixels: number): void {
    const [from, to] = this.#bounds();
    const shift = ((to - from) * pixels) / Math.max(1, this.#canvas.clientWidth - 92);
    this.#range = [from + shift, to + shift];
    this.draw();
  }

  inspect(x: number, y: number, focus = false): void {
    const hit = lastMatch(
      this.#hits,
      (row) => x >= row.x && x <= row.x + row.width && y >= row.y && y <= row.y + row.height,
    );
    if (!hit) return;
    const { lane, event } = hit.entry;
    if (event.kind !== "span") return;
    this.#details.textContent = `${lane} · ${event.name} · ${formatMs(event.durationUs / 1_000)}`;
    if (focus) {
      const margin = Math.max(500, event.durationUs * 0.1);
      this.#range = [event.timestampUs - margin, event.timestampUs + event.durationUs + margin];
      this.draw();
    }
  }

  selectFrame(x: number): void {
    const frame = lastMatch(this.#frames, (row) => x >= row.x && x <= row.x + row.width);
    if (!frame) return;
    const events = this.#snapshot?.contexts.find((row) => row.context.id === frame.lane)?.events;
    const markers =
      events?.filter((event) => event.frameId === frame.frameId && event.kind === "frame") ?? [];
    const start =
      markers.find((event) => event.kind === "frame" && event.phase === "start")?.timestampUs ??
      frame.time - 50_000;
    const end =
      markers.find((event) => event.kind === "frame" && event.phase === "end")?.timestampUs ??
      frame.time;
    this.#range = [start - 2_000, Math.max(start, end) + 2_000];
    this.draw();
  }

  #surface(canvas: HTMLCanvasElement) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const scale = globalThis.devicePixelRatio || 1;
    if (!w || !h) return undefined;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.fillStyle = "#12191f";
    context.fillRect(0, 0, w, h);
    context.font = "11px system-ui";
    return { context, w, h };
  }

  #matches({ context, event }: OverlayEntry): boolean {
    return locatedEventMatches({ context, event }, this.query, this.lane, this.category);
  }

  draw(): void {
    this.#drawGraph();
    const surface = this.#surface(this.#canvas);
    if (!surface) return;
    const { context: ctx, w, h } = surface;
    const [from, to] = this.#bounds();
    const left = 92;
    const x = (time: number) => left + ((time - from) / (to - from)) * (w - left);
    const overview = !this.#snapshot?.paused && !this.#range && !this.query && !this.category;
    const selected =
      this.#snapshot?.contexts.filter((lane) => !this.lane || lane.context.id === this.lane) ?? [];
    const laneHeight = (h - 20) / Math.max(1, selected.length);
    this.#hits = [];
    ctx.fillStyle = "#c0ccd3";
    for (let index = 0; index < 6; index += 1) {
      const at = left + (index * (w - left)) / 6;
      ctx.fillText(formatMs(((to - from) * index) / 6_000), at, 14);
    }
    const buckets = new Set<string>();
    for (const [index, laneContext] of selected.entries()) {
      const { context: lane, events } = laneContext;
      const y = 20 + index * laneHeight;
      ctx.fillStyle = "#c0ccd3";
      ctx.fillText(lane.threadName.slice(0, 16), 5, y + 14);
      ctx.fillStyle = "#36424b";
      ctx.fillRect(0, y, w, 1);
      const bars = new Map<string, { x: number; y: number; width: number }[]>();
      for (const event of events) {
        if (
          event.kind !== "span" ||
          (overview && event.depth > 1) ||
          event.timestampUs > to ||
          event.timestampUs + event.durationUs < from
        ) {
          continue;
        }
        const entry: OverlayEntry = { event, context: laneContext, lane: lane.id };
        if ((this.query || this.category) && !this.#matches(entry)) continue;
        const xx = Math.max(left, x(event.timestampUs));
        const width = Math.max(1, Math.min(w, x(event.timestampUs + event.durationUs)) - xx);
        const depth = Math.min(Math.floor((laneHeight - 12) / 10), event.depth);
        const yy = y + Math.max(0, depth) * 10 + 2;
        const color = OVERLAY_COLORS[(event.category.length + index) % OVERLAY_COLORS.length]!;
        if (width < 2 || overview) {
          const bucket = `${index}/${Math.floor(xx / (overview ? 5 : 2))}/${depth}`;
          if (buckets.has(bucket)) continue;
          buckets.add(bucket);
        }
        const group = bars.get(color) ?? [];
        group.push({ x: xx, y: yy, width });
        bars.set(color, group);
        this.#hits.push({ x: xx, y: yy, width, height: 9, entry });
      }
      for (const [color, group] of bars) {
        ctx.fillStyle = color;
        ctx.beginPath();
        for (const bar of group) ctx.rect(bar.x, bar.y, bar.width, 9);
        ctx.fill();
      }
      ctx.fillStyle = "#111820";
      for (const hit of this.#hits) {
        if (hit.width > 78 && hit.entry.lane === lane.id) {
          ctx.fillText(hit.entry.event.name, hit.x + 3, hit.y + 8, hit.width - 4);
        }
      }
    }
  }

  #drawGraph(): void {
    const surface = this.#surface(this.#graph);
    if (!surface || !this.#snapshot) return;
    const { context: ctx, w, h } = surface;
    const { captureStartUs: start, captureEndUs: end } = this.#snapshot;
    let budgetMs = 50;
    const rows: { lane: string; event: ProfilerEvent }[] = [];
    for (const { context, events } of this.#snapshot.contexts) {
      for (const event of events) {
        if (event.kind !== "counter") continue;
        if (event.name === "Tick budget") budgetMs = event.value;
        else if (event.name === "Tick wall time" || event.name === "Frame interval") {
          rows.push({ lane: context.id, event });
        }
      }
    }
    let max = budgetMs;
    for (const { event } of rows) {
      if (event.kind === "counter") max = Math.max(max, event.value);
    }
    this.#frames = [];
    for (const { lane, event } of rows) {
      if (event.kind !== "counter") continue;
      const x = Math.min(w - 4, ((event.timestampUs - start) / Math.max(1, end - start)) * w);
      const height = Math.max(1, ((h - 4) * event.value) / max);
      ctx.fillStyle =
        lane === "authority" ? (event.value > budgetMs ? "#e6aa69" : "#63bcac") : "#7da6ec";
      ctx.fillRect(x, h - height, 4, height);
      this.#frames.push({
        x: x - 2,
        width: 8,
        time: event.timestampUs,
        frameId: event.frameId,
        lane,
      });
    }
    this.#graph.title = `Renderer frame intervals and authority tick durations. Budget ${budgetMs} ms.`;
  }

  table(view: string): void {
    this.#list.replaceChildren();
    const entries = this.#entries();
    const rows = entries.filter((row) => this.#matches(row));
    if (view === "diagnostics") {
      if (!this.#snapshot) return;
      const report = analyzeProfileTrace(profilerSnapshotToTrace(this.#snapshot));
      if (report.gpuBandwidth.frameSamples > 0) {
        this.#line(
          `GPU pipeline · ${(report.gpuBandwidth.totalUploadBytes / (1024 * 1024)).toFixed(2)} MB (${report.gpuBandwidth.uploadMegabytesPerSecond.toFixed(2)} MB/s) · p95 draws ${report.gpuBandwidth.p95DrawCallsPerFrame} · p95 passes ${report.gpuBandwidth.p95RenderPassesPerFrame} · p95 binds ${report.gpuBandwidth.p95BindGroupsPerFrame}${report.gpuBandwidth.p95GpuDrawDurationMs !== null ? ` · GPU p95 ${report.gpuBandwidth.p95GpuDrawDurationMs.toFixed(2)} ms` : ""}`,
        );
      }
      if (report.sceneResources.totalNodes !== null || report.sceneResources.disabledNodes !== null) {
        this.#line(
          `Scene inventory · total nodes ${report.sceneResources.totalNodes ?? "—"} · active ${report.sceneResources.activeNodes ?? "—"} · disabled ${report.sceneResources.disabledNodes ?? "—"} · textures ${report.sceneResources.totalTextures ?? "—"} · duplicate loads ${report.sceneResources.duplicateAssetLoads}`,
        );
      }
      if (report.bottleneckFindings.length === 0) {
        this.#line("No architectural or GPU upload bandwidth findings detected in current capture.");
        return;
      }
      for (const finding of report.bottleneckFindings) {
        this.#line(
          `[${finding.severity.toUpperCase()}] ${finding.title} — ${finding.summary} · Fix: ${finding.recommendation}`,
        );
      }
      return;
    }
    if (view === "logs") {
      for (const { lane, event } of rows
        .filter((row) => row.event.kind === "log")
        .slice(-150)
        .reverse()) {
        if (event.kind === "log") {
          this.#line(
            `${lane} · ${event.level} · ${event.name} ${JSON.stringify(event.fields ?? {})}`,
          );
        }
      }
      return;
    }
    if (view === "counters") {
      const counters = new Map<string, number[]>();
      for (const { lane, event } of rows) {
        if (event.kind !== "counter") continue;
        const key = `${lane} · ${event.name} (${event.unit})`;
        const history = counters.get(key) ?? [];
        history.push(event.value);
        counters.set(key, history);
      }
      for (const [key, history] of counters) {
        const line = this.#line(
          `${key} · latest ${history.at(-1)?.toFixed(2)} · ${history.length} samples`,
        );
        const plot = document.createElement("canvas");
        plot.width = 160;
        plot.height = 24;
        plot.setAttribute("aria-label", `${key} history`);
        const ctx = plot.getContext("2d");
        if (ctx) {
          const values = history.slice(-120);
          const min = Math.min(...values);
          const max = Math.max(...values);
          ctx.strokeStyle = "#63bcac";
          ctx.beginPath();
          values.forEach((value, index) => {
            const x = (index / Math.max(1, values.length - 1)) * 159;
            const y = 23 - ((value - min) / Math.max(0.001, max - min)) * 22;
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
        line.append(plot);
      }
      return;
    }
    const allSpans = locatedProfilerEvents(this.#snapshot, "span");
    const matchingSpans = allSpans.filter((located) =>
      locatedEventMatches(located, this.query, this.lane, this.category),
    );
    const summaries = summarizeProfilerTimers(matchingSpans, {
      allSpans,
      excludeInterrupted: true,
    });
    for (const summary of summaries.slice(0, 150)) {
      this.#line(
        `${summary.contextId} · ${summary.category} · ${summary.name} · ${summary.calls} calls · total ${formatMs(summary.inclusiveMs)} · self ${formatMs(summary.exclusiveMs)} · p95 ${formatMs(summary.p95Ms)} · max ${formatMs(summary.maximumMs)}`,
      );
    }
  }

  #line(text: string): HTMLLIElement {
    const row = document.createElement("li");
    row.textContent = text;
    this.#list.append(row);
    return row;
  }
}
