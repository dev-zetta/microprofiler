// SPDX-License-Identifier: MIT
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

  const frameRows = (counterFrameRows.length > 0 ? counterFrameRows : spanFrameRows)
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

  return {
    fileVersion: otherData.schemaVersion ?? null,
    metadata: (otherData.metadata as Readonly<Record<string, unknown>> | undefined) ?? {},
    captureDurationSeconds:
      (Number(otherData.captureEndUs ?? 0) - Number(otherData.captureStartUs ?? 0)) / 1_000_000,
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
