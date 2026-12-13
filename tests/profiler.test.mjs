// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Worker } from "node:worker_threads";
import * as api from "../dist/index.js";
import * as nodeApi from "../dist/node/index.js";
import * as uiApi from "../dist/ui/index.js";

function testProfiler(capacity = 64) {
  let milliseconds = 1_000;
  const profiler = api.createProfiler({
    context: { id: "test", processName: "tests", threadName: "main" },
    capacity,
    retentionMs: 10_000,
    clock: () => milliseconds,
    sessionId: "test-session",
  });
  return {
    profiler,
    advance(ms) {
      milliseconds += ms;
    },
  };
}

describe("CircularProfiler unified semantics", () => {
  it("records nested scopes, counters, frames, flows, and logs", () => {
    const { profiler, advance } = testProfiler();
    profiler.markFrame(7, "start");
    const outer = profiler.begin("simulation", "Tick", { tick: 7 }, 7);
    advance(1);
    const inner = profiler.begin("physics", "Jolt", undefined, 7);
    advance(2);
    profiler.end(inner);
    profiler.counter("physics", "contacts", 12, "count", undefined, 7);
    profiler.flowStart("snapshot:7", "network", "snapshot", undefined, 7);
    profiler.log("info", "race.started", { playerId: "p1" });
    profiler.end(outer);
    profiler.markFrame(7, "end");

    const snapshot = profiler.snapshot({ application: "TestApp" });
    const events = snapshot.contexts[0].events;
    assert.ok(events.some((e) => e.kind === "span" && e.name === "Tick" && e.depth === 0 && e.durationUs === 3_000));
    assert.ok(events.some((e) => e.kind === "span" && e.name === "Jolt" && e.depth === 1 && e.durationUs === 2_000));
    assert.ok(events.some((e) => e.kind === "counter" && e.name === "contacts" && e.value === 12));
    assert.ok(events.some((e) => e.kind === "flow" && e.phase === "start"));
    assert.ok(events.some((e) => e.kind === "log" && e.level === "info" && e.name === "race.started"));
    assert.ok(events.some((e) => e.kind === "frame" && e.frameId === 7 && e.phase === "start"));
  });

  it("bounds retained events, reports overwrites, and expires old events cleanly", () => {
    const { profiler } = testProfiler(32);
    for (let index = 0; index < 40; index += 1) {
      profiler.instant("test", `event-${index}`);
    }
    const snapshot = profiler.contextSnapshot();
    assert.equal(snapshot.events.length, 32);
    assert.equal(snapshot.events[0].name, "event-8");
    assert.equal(snapshot.droppedEvents, 8);

    const second = testProfiler(32);
    for (let index = 0; index < 32; index += 1) second.profiler.instant("test", `old-${index}`);
    second.advance(10_001);
    second.profiler.instant("test", "new");
    const expired = second.profiler.contextSnapshot();
    assert.equal(expired.droppedEvents, 0);
    assert.equal(expired.events.length, 1);
    assert.equal(expired.events[0].name, "new");
  });

  it("a frozen capture survives expiry, cleared spans cannot close new spans, and unknown active tokens report mismatch", () => {
    let now = 1_000;
    const recorder = api.createProfiler({
      context: { id: "test", processName: "Test", threadName: "Test" },
      clock: () => now,
      retentionMs: 100,
    });
    const abandoned = recorder.begin("test", "abandoned");
    recorder.clear();
    const parent = recorder.begin("test", "parent");
    now += 5;
    recorder.end(abandoned);
    const child = recorder.begin("test", "child");
    now += 20;
    recorder.end(child);
    now += 5;
    recorder.pause();
    now += 60_000;
    recorder.end(parent);
    const events = recorder.contextSnapshot().events;
    assert.deepEqual(
      events.map((row) => [row.name, row.kind === "span" && row.depth, row.kind === "span" && row.durationUs]),
      [
        ["parent", 0, 30_000],
        ["child", 1, 20_000],
      ],
    );
    assert.equal(events[0].fields?.interrupted, true);
    assert.equal(events[0].sequence, 1);
    assert.equal(recorder.state().mismatchedScopes, 0);

    recorder.resume();
    recorder.end(999_999);
    assert.equal(recorder.state().mismatchedScopes, 1);
  });

  it("keeps dynamic flow IDs out of the intern table during a virtual 30-minute soak", () => {
    const { profiler, advance } = testProfiler(128);
    profiler.flowStart("warmup", "network", "input");
    const interned = profiler.state().internedStringCount;
    for (let second = 0; second < 30 * 60; second += 1) {
      for (let event = 0; event < 60; event += 1) {
        profiler.flowStep(`input:${second}:${event}`, "network", "input");
      }
      advance(1_000);
    }
    const state = profiler.state();
    assert.equal(state.eventCount, 128);
    assert.equal(state.internedStringCount, interned);
  });
});

describe("ProfileLane, redaction, HTML & Trace export, and analysis", () => {
  it("admits only the current session, redacts secrets, and analyzes timer exclusive time", () => {
    const lane = new api.ProfileLane({ id: "test", processName: "Test", threadName: "Test" }, 64);
    const request = (action, session = "first") =>
      lane.request({ version: api.PROFILE_IPC_VERSION, action, session, requestId: 1 });
    assert.equal(lane.begin("test", "inactive"), undefined);
    request("start");
    const oldSpan = lane.begin("test", "old");
    request("stop");
    request("start", "second");
    lane.end(oldSpan);
    const parent = lane.begin("sim", "Frame");
    const child = lane.begin("sim", "Step");
    lane.end(child);
    lane.end(parent);
    lane.log("warn", "sample", { sessionToken: "private", detail: "Bearer private" });
    const response = request("pause", "second");
    assert.equal(request("stop").status, "unavailable");
    const logEvent = response.snapshot.events.find((e) => e.kind === "log");
    assert.deepEqual(logEvent.fields, { sessionToken: "[redacted]", detail: "[redacted]" });

    const merged = api.mergeProfileCapture(
      "second",
      0,
      true,
      [response.snapshot],
      ["test", "missing"],
      "unit-test",
    );
    const trace = api.profilerSnapshotToTrace(merged);
    assert.deepEqual(trace.otherData.incompleteContexts, ["missing"]);
    const html = api.createProfilerHtml(trace);
    assert.match(html, /<!doctype html>/);
    assert.doesNotMatch(JSON.stringify(trace), /Bearer private/);

    const report = api.analyzeProfileTrace(trace);
    assert.equal(report.missingLanes[0], "missing");
    assert.equal(report.dominantTimers.length, 2);
    assert.equal(report.warningsAndErrors.length, 1);
  });
});

describe("SupportTraceLease, Worker MessagePort transport, and Node export worker", () => {
  it("coordinates controls, support trace leases, and snapshots across a real worker thread", async () => {
    const distEntry = new URL("../dist/index.js", import.meta.url).href;
    const worker = new Worker(
      `
      import { parentPort } from "node:worker_threads";
      const api = await import(${JSON.stringify(distEntry)});
      const p = api.createProfiler({
        context: { id: "real-worker", processName: "tests", threadName: "worker" },
        enabled: false
      });
      parentPort.on("message", (m) => {
        if (api.isProfilerPortAttachment(m)) {
          api.installProfilerPortHost(p, m.port);
        } else if (m === "probe") {
          p.instant("worker", "probed");
          parentPort.postMessage(p.state());
        }
      });
      parentPort.postMessage("ready");
      `,
      { eval: true, type: "module" },
    );
    await new Promise((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
    });

    const connection = api.connectProfilerWorker("real-worker", worker, "lease-session", 1_000);
    const probe = () =>
      new Promise((resolve) => {
        worker.once("message", resolve);
        worker.postMessage("probe");
      });
    try {
      const alignment = await connection.synchronize();
      assert.ok(Number.isFinite(alignment.offsetUs));
      assert.equal((await probe()).enabled, false);
      const leaseId = "a".repeat(32);
      await connection.startSupportTrace({ leaseId, expiresAtEpochMs: Date.now() + 5_000 });
      const activeState = await probe();
      assert.equal(activeState.enabled, true);
      assert.equal(activeState.eventCount, 1);
      const snapshots = await connection.snapshot();
      assert.equal(snapshots[0].events[0].name, "probed");
      await connection.stopSupportTrace(leaseId);
      assert.equal((await probe()).enabled, false);
    } finally {
      connection.close();
      await worker.terminate();
    }
  });

  it("writes HTML + Trace pairs via off-thread export worker and validates ruler steps", async () => {
    for (const width of [250, 1200, 3000]) {
      for (const font of [12, 16, 24]) {
        const step = uiApi.profilerTimelineTickStep(1_000_000, width, font);
        assert.ok(step > 0);
        assert.ok([1, 2, 5].includes(step / 10 ** Math.floor(Math.log10(step))));
      }
    }

    const dir = await mkdtemp(path.join(tmpdir(), "microprofiler-test-"));
    try {
      const p = api.createProfiler({
        context: { id: "export-test", processName: "Test", threadName: "Main" },
        sessionId: "valid-session-1",
      });
      p.instant("test", "hello");
      p.pause();
      const snapshot = p.snapshot({ application: "TestSuite" });
      assert.equal(nodeApi.isProfileExport(snapshot), true);
      const workerEntry = new URL("../dist/node/export-worker.js", import.meta.url);
      const result = await nodeApi.saveDesktopProfile(workerEntry, dir, snapshot, {
        prefix: "test-cap",
      });
      assert.equal(result.ok, true);
      if (result.ok) {
        const parsed = JSON.parse(await readFile(result.files.trace, "utf8"));
        const analysis = api.analyzeProfileTrace(parsed);
        assert.equal(analysis.contexts[0], "Main");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
