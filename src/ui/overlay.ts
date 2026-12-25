// SPDX-License-Identifier: MIT
import { createProfilerHtml } from "../html.ts";
import { profilerSnapshotToTrace } from "../trace.ts";
import type { ProfilerSnapshot } from "../types.ts";
import {
  type MicroProfilerBridge,
  MicroProfilerCaptureClient,
  type MicroProfilerCaptureOptions,
  type ProfileSaveResult,
} from "./capture-client.ts";
import { MicroProfilerTimeline } from "./timeline.ts";

export const MICROPROFILER_DEFAULT_CSS = `
.microprofiler {
  position: fixed;
  inset: 12px 12px auto 12px;
  z-index: 9999;
  padding: 10px 12px;
  border: 1px solid #385363;
  border-radius: 4px;
  background: rgba(11, 20, 28, 0.96);
  color: #dce9ee;
  font: 12px/1.4 system-ui, -apple-system, sans-serif;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
}
.microprofiler[hidden], .microprofiler [hidden] { display: none; }
.microprofiler header, .microprofiler-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.microprofiler header { justify-content: space-between; }
.microprofiler h2 { margin: 0; font: 600 16px system-ui, sans-serif; color: inherit; }
.microprofiler p { margin: 6px 0; }
.microprofiler label { display: inline-flex; align-items: center; gap: 4px; }
.microprofiler :is(button, input, select) {
  border: 1px solid #385363;
  border-radius: 3px;
  background: #122533;
  color: #dce9ee;
  padding: 4px 8px;
  font: inherit;
}
.microprofiler :is(button, input, select):focus-visible { outline: 2px solid #8ee3da; outline-offset: 2px; }
.microprofiler canvas { display: block; }
.microprofiler-graph { width: 100%; height: 40px; margin-top: 7px; cursor: crosshair; }
.microprofiler-timeline { width: 100%; height: 165px; cursor: grab; touch-action: none; }
.microprofiler-list { max-height: 210px; overflow: auto; margin: 8px 0 0; padding-left: 22px; }
.microprofiler-list li { padding: 3px 0; }
`;

export function injectMicroProfilerStyles(doc: Document = document): HTMLStyleElement {
  const existing = doc.querySelector<HTMLStyleElement>("style[data-microprofiler-styles]");
  if (existing) return existing;
  const style = doc.createElement("style");
  style.dataset.microprofilerStyles = "true";
  style.textContent = MICROPROFILER_DEFAULT_CSS;
  doc.head.append(style);
  return style;
}

export interface MicroProfilerOverlayDomOptions {
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly durations?: readonly number[];
  readonly doc?: Document;
}

export function createMicroProfilerOverlayElement(
  options: MicroProfilerOverlayDomOptions = {},
): HTMLElement {
  const doc = options.doc ?? document;
  const durations = options.durations ?? [2, 5, 10, 30];
  const title = options.title ?? "MicroProfiler";
  const ariaLabel = options.ariaLabel ?? title;

  const section = doc.createElement("section");
  section.className = "microprofiler";
  section.hidden = true;
  section.setAttribute("aria-label", ariaLabel);
  section.dataset.microprofiler = "";

  const timedButtons = durations
    .map(
      (seconds) =>
        `<button type="button" data-profile-action="timed" data-seconds="${seconds}">${seconds} s</button>`,
    )
    .join("");

  section.innerHTML = `
  <header>
    <h2></h2>
    <button type="button" data-profile-action="close" title="Close (Ctrl+F6)">Close</button>
  </header>
  <div class="microprofiler-controls" aria-label="Capture controls">
    <button type="button" data-profile-action="pause" title="Pause (Ctrl+P)">Pause</button>
    <button type="button" data-profile-action="resume" title="Resume (Ctrl+P)">Resume</button>
    <button type="button" data-profile-action="clear">Clear</button>
    ${timedButtons}
    <button type="button" data-profile-action="export">Save HTML + Trace</button>
  </div>
  <p role="status" data-profile-status></p>
  <div class="microprofiler-controls" aria-label="Timeline controls">
    <label>Search <input type="search" maxlength="80" data-profile-filter="query"></label>
    <label>Lane <select data-profile-filter="lane"><option value="">All lanes</option></select></label>
    <label>Category <select data-profile-filter="category"><option value="">All categories</option></select></label>
    <label>View <select data-profile-filter="view">
      <option value="timeline">Timeline</option><option value="timers">Timers</option>
      <option value="counters">Counters</option><option value="diagnostics">Diagnostics</option>
      <option value="logs">Logs</option>
    </select></label>
    <button type="button" data-profile-action="zoom-in" aria-label="Zoom in">+</button>
    <button type="button" data-profile-action="zoom-out" aria-label="Zoom out">−</button>
    <button type="button" data-profile-action="reset">Fit</button>
  </div>
  <div data-profile-timeline>
    <canvas class="microprofiler-graph" data-profile-graph aria-label="Select a renderer frame or authority tick"></canvas>
    <canvas class="microprofiler-timeline" data-profile-canvas aria-label="Timeline by process"></canvas>
    <p data-profile-details>Hover a span to inspect it, or select it to zoom.</p>
  </div>
  <ol class="microprofiler-list" data-profile-list hidden></ol>`;
  section.querySelector("h2")!.textContent = title;
  return section;
}

function browserDownloadSaveProfile(
  snapshot: ProfilerSnapshot,
  title: string,
  filePrefix: string,
): ProfileSaveResult {
  try {
    const stamp = new Date()
      .toISOString()
      .replaceAll(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    const base = `${filePrefix}-${stamp}`;
    const trace = profilerSnapshotToTrace(snapshot);
    const traceJson = `${JSON.stringify(trace)}\n`;
    const html = createProfilerHtml(trace, { title });
    for (const [blob, filename] of [
      [new Blob([traceJson], { type: "application/json;charset=utf-8" }), `${base}.trace.json`],
      [new Blob([html], { type: "text/html;charset=utf-8" }), `${base}.html`],
    ] as const) {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Could not export capture.",
    };
  }
}

export interface MountMicroProfilerOverlayOptions<
  TRemoteLane extends string = "host" | "authority",
> extends MicroProfilerOverlayDomOptions {
  /** Existing `[data-microprofiler]` element (e.g. from Ember/HTML template). Created automatically when omitted. */
  readonly panel?: HTMLElement;
  /** Parent container when `panel` is created automatically. Defaults to `document.body`. */
  readonly container?: HTMLElement;
  /** Inject default overlay CSS when `panel` is auto-created (or when explicitly `true`). */
  readonly injectStyles?: boolean;
  /** Bridge or factory returning the active profiler bridge when opened. */
  readonly getBridge: () => MicroProfilerBridge<TRemoteLane> | null | undefined;
  readonly captureOptions?: MicroProfilerCaptureOptions<TRemoteLane>;
  readonly refreshIntervalMs?: number;
  readonly downloadFilePrefix?: string;
}

export interface MountedMicroProfilerOverlay<TRemoteLane extends string = "host" | "authority"> {
  readonly panel: HTMLElement;
  readonly timeline: MicroProfilerTimeline;
  open(): void;
  close(): void;
  toggle(): void;
  attachWorker(id: string, worker: Worker): Promise<void>;
  dispose(): void;
}

/**
 * Mount a complete, framework-agnostic MicroProfiler overlay (`Ctrl+F6` toggle,
 * `Ctrl+P` pause/resume, `Escape` close, timed captures, filters, and HTML + Trace export).
 */
export function mountMicroProfilerOverlay<TRemoteLane extends string = "host" | "authority">(
  options: MountMicroProfilerOverlayOptions<TRemoteLane>,
): MountedMicroProfilerOverlay<TRemoteLane> {
  const durations = options.durations ?? [2, 5, 10, 30];
  const title = options.title ?? "MicroProfiler";
  const filePrefix = options.downloadFilePrefix ?? "microprofile";
  const refreshMs = options.refreshIntervalMs ?? 250;
  const createdPanel = !options.panel;
  if (options.injectStyles ?? createdPanel) {
    injectMicroProfilerStyles(options.doc ?? document);
  }
  const panel = options.panel ?? createMicroProfilerOverlayElement(options);
  if (createdPanel) {
    (options.container ?? (options.doc ?? document).body).append(panel);
  }

  const canvas = panel.querySelector<HTMLCanvasElement>("[data-profile-canvas]")!;
  const graph = panel.querySelector<HTMLCanvasElement>("[data-profile-graph]")!;
  const details = panel.querySelector<HTMLElement>("[data-profile-details]")!;
  const list = panel.querySelector<HTMLElement>("[data-profile-list]")!;
  const timeline = new MicroProfilerTimeline(canvas, graph, details, list);
  const events = new AbortController();
  const { signal } = events;

  let capture: MicroProfilerCaptureClient<TRemoteLane> | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let limitTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let polling: MicroProfilerCaptureClient<TRemoteLane> | undefined;
  let paused = false;
  let view = "timeline";
  let previousFocus: HTMLElement | undefined;
  let status = "";
  let shown: ProfilerSnapshot | undefined;
  let drag: { x: number; start: number } | undefined;
  const categories = new Map<string, string>();
  const categorySequences = new Map<string, number>();

  const setMessage = (message: string) => {
    const statusEl = panel.querySelector<HTMLElement>("[data-profile-status]");
    if (statusEl) statusEl.textContent = message;
  };

  const run = (work: () => Promise<void>) => {
    if (busy || !capture) return;
    const current = capture;
    busy = true;
    void work()
      .catch(() => {
        if (capture === current) setMessage("Capture operation could not complete.");
      })
      .finally(() => {
        if (capture === current) busy = false;
      });
  };

  const show = (snapshot: ProfilerSnapshot) => {
    if (shown === snapshot) return;
    shown = snapshot;
    const present = snapshot.contexts.map((lane) => lane.context.threadName).join(", ");
    const dropped = snapshot.contexts.reduce((sum, lane) => sum + lane.droppedEvents, 0);
    const missing = snapshot.incompleteContexts.length
      ? ` · Incomplete: ${snapshot.incompleteContexts.join(", ")}`
      : "";
    setMessage(
      `${status || (snapshot.paused ? "Frozen" : "Live")} · ${present} · ${dropped} dropped${missing}`,
    );
    panel.dataset.profileState = snapshot.paused ? "frozen" : "live";
    const syncSelectOptions = (kind: "lane" | "category", values: Map<string, string>) => {
      const select = panel.querySelector<HTMLSelectElement>(`[data-profile-filter="${kind}"]`);
      if (!select) return;
      const old = select.value;
      const keys = [...values.keys()];
      if (
        select.options.length - 1 === keys.length &&
        keys.every((key, i) => select.options[i + 1]?.value === key)
      ) {
        return;
      }
      select.length = 1;
      for (const [key, label] of values) select.add(new Option(label, key));
      if (values.has(old)) select.value = old;
      else timeline[kind] = "";
    };
    syncSelectOptions(
      "lane",
      new Map(snapshot.contexts.map((row) => [row.context.id, row.context.threadName])),
    );
    for (const { context, events: laneEvents } of snapshot.contexts) {
      const previous = categorySequences.get(context.id) ?? 0;
      let highest = previous;
      for (let index = laneEvents.length - 1; index >= 0; index -= 1) {
        const event = laneEvents[index]!;
        if (event.sequence <= previous && !snapshot.paused) break;
        highest = Math.max(highest, event.sequence);
        categories.set(event.category, event.category);
      }
      categorySequences.set(context.id, highest);
    }
    syncSelectOptions("category", categories);
    timeline.update(snapshot);
    if (view !== "timeline") timeline.table(view);
  };

  const poll = async () => {
    const current = capture!;
    polling = current;
    try {
      const snapshot = await current.snapshot();
      if (capture === current && !paused) {
        const before = performance.now();
        show(snapshot);
        current.refreshTiming(performance.now() - before);
      }
    } finally {
      if (polling === current) polling = undefined;
    }
  };

  const setPaused = async (nextPaused: boolean, reason = "manual") => {
    const current = capture!;
    clearTimeout(limitTimer);
    status = "";
    paused = nextPaused;
    if (nextPaused) {
      const snapshot = await current.snapshot(true, reason);
      if (capture === current) show(snapshot);
    } else {
      await current.resume();
      if (capture === current) await poll();
    }
  };

  const open = () => {
    if (capture) return;
    const bridge = options.getBridge();
    if (!bridge) return;
    previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    panel.hidden = false;
    delete panel.dataset.profileState;
    panel.querySelector<HTMLElement>('[data-profile-action="close"]')?.focus();
    paused = false;
    categories.clear();
    categorySequences.clear();
    status = "Connecting profiler lanes…";
    setMessage(status);
    timeline.reset();
    capture = new MicroProfilerCaptureClient(bridge, options.captureOptions);
    run(async () => {
      const current = capture!;
      await current.start();
      if (capture !== current) return;
      status = "";
      await poll();
      if (capture === current) {
        refreshTimer = setInterval(() => {
          if (!paused && !busy && !polling) void poll().catch(() => {});
        }, refreshMs);
      }
    });
  };

  const close = () => {
    const current = capture;
    capture = undefined;
    shown = undefined;
    if (!current) return;
    busy = false;
    clearInterval(refreshTimer);
    clearTimeout(limitTimer);
    panel.hidden = true;
    timeline.clear();
    previousFocus?.focus();
    previousFocus = undefined;
    void current.close().catch(() => {});
  };

  const onShortcut = (event: KeyboardEvent) => {
    if (event.repeat) return;
    const toggle = event.ctrlKey && event.code === "F6";
    const freeze = event.ctrlKey && event.code === "KeyP" && !!capture;
    if (!toggle && !freeze && !(event.code === "Escape" && capture)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (freeze) run(() => setPaused(!paused));
    else if (capture) close();
    else open();
  };

  const onClick = (event: Event) => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    switch (button.dataset.profileAction) {
      case "close":
        close();
        break;
      case "pause":
        run(() => setPaused(true));
        break;
      case "resume":
        run(() => setPaused(false));
        break;
      case "clear":
        run(async () => {
          const current = capture!;
          clearTimeout(limitTimer);
          status = "";
          await current.clear();
          if (current !== capture) return;
          timeline.reset();
          if (paused) show(await current.snapshot(true, "clear"));
          else await poll();
        });
        break;
      case "timed":
        run(async () => {
          const current = capture!;
          const seconds = Number(button.dataset.seconds);
          if (!durations.includes(seconds)) return;
          clearTimeout(limitTimer);
          await current.clear();
          await current.resume();
          if (current !== capture) return;
          paused = false;
          status = `Recording ${seconds} seconds`;
          setMessage(status);
          timeline.reset();
          const finish = () => {
            if (current !== capture) return;
            if (busy) limitTimer = setTimeout(finish, 15);
            else run(() => setPaused(true, "timed"));
          };
          limitTimer = setTimeout(finish, 1_000 * seconds);
        });
        break;
      case "export":
        run(async () => {
          const current = capture!;
          if (!paused) await setPaused(true, "export");
          if (current !== capture) return;
          const snapshot = await current.exportSnapshot();
          if (current !== capture) return;
          show(snapshot);
          const reply = current.desktop.saveProfile
            ? await current.desktop.saveProfile(snapshot)
            : browserDownloadSaveProfile(snapshot, title, filePrefix);
          if (current === capture) {
            setMessage(reply.ok ? "Saved HTML and Trace JSON." : reply.message);
          }
        });
        break;
      case "zoom-in":
        timeline.zoom(panel.clientWidth / 2, 0.5);
        break;
      case "zoom-out":
        timeline.zoom(panel.clientWidth / 2, 2);
        break;
      case "reset":
        timeline.reset();
        break;
    }
  };

  const onFilter = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const type = target.dataset.profileFilter;
    if (type === "query") timeline.query = target.value.toLowerCase();
    if (type === "lane" || type === "category") timeline[type] = target.value;
    if (type === "view") view = target.value;
    const timelineWrap = panel.querySelector<HTMLElement>("[data-profile-timeline]");
    const listWrap = panel.querySelector<HTMLElement>("[data-profile-list]");
    if (timelineWrap) timelineWrap.hidden = view !== "timeline";
    if (listWrap) listWrap.hidden = view === "timeline";
    if (view === "timeline") timeline.draw();
    else timeline.table(view);
  };

  window.addEventListener("keydown", onShortcut, { capture: true, signal });
  window.addEventListener(
    "resize",
    () => {
      if (!panel.hidden) timeline.draw();
    },
    { signal },
  );
  panel.addEventListener("click", onClick, { signal });
  panel.addEventListener("input", onFilter, { signal });
  panel.addEventListener("change", onFilter, { signal });
  graph.addEventListener("click", (event) => timeline.selectFrame(event.offsetX), { signal });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      timeline.zoom(event.offsetX, event.deltaY > 0 ? 1.25 : 0.8);
    },
    { passive: false, signal },
  );
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      drag = { x: event.clientX, start: event.clientX };
      canvas.setPointerCapture(event.pointerId);
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (!drag) {
        timeline.inspect(event.offsetX, event.offsetY);
      } else if (Math.abs(drag.start - event.clientX) > 3) {
        timeline.pan(drag.x - event.clientX);
        drag.x = event.clientX;
      }
    },
    { signal },
  );
  canvas.addEventListener(
    "pointerup",
    (event) => {
      if (drag && Math.abs(drag.start - event.clientX) <= 3) {
        timeline.inspect(event.offsetX, event.offsetY, true);
      }
      drag = undefined;
    },
    { signal },
  );
  canvas.addEventListener(
    "pointercancel",
    () => {
      drag = undefined;
    },
    { signal },
  );
  canvas.addEventListener("dblclick", () => timeline.reset(), { signal });

  return {
    panel,
    timeline,
    open,
    close,
    toggle() {
      if (capture) close();
      else open();
    },
    async attachWorker(id, worker) {
      if (!capture) throw new Error("MicroProfiler capture is not active");
      await capture.attachWorker(id, worker);
    },
    dispose() {
      events.abort();
      close();
      if (createdPanel) panel.remove();
    },
  };
}
