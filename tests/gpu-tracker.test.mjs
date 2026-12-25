// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import * as api from "../dist/index.js";
import { runAnalyzeCli } from "../dist/cli.js";

describe("Universal GPU bandwidth tracker, WebGL/WebGPU interceptors, and bottleneck diagnostics", () => {
  it("intercepts WebGL1/WebGL2 texture & buffer uploads and draw calls idempotently and restores cleanly", () => {
    const lane = new api.ProfileLane({
      id: "renderer",
      processName: "Game Client",
      threadName: "Renderer main",
      processId: 1,
      threadId: 1,
    });
    lane.request({ version: 1, action: "start", session: "gpu-test-1", requestId: 1 });

    const tracker = api.createGpuBandwidthTracker(lane);
    const calls = [];
    const mockGl = {
      texImage2D(...args) {
        calls.push(["texImage2D", args.length]);
      },
      texSubImage2D(...args) {
        calls.push(["texSubImage2D", args.length]);
      },
      bufferData(...args) {
        calls.push(["bufferData", args.length]);
      },
      bufferSubData(...args) {
        calls.push(["bufferSubData", args.length]);
      },
      drawElements(...args) {
        calls.push(["drawElements", args.length]);
      },
      drawElementsInstanced(...args) {
        calls.push(["drawElementsInstanced", args.length]);
      },
    };

    const handle1 = api.instrumentWebGLContext(mockGl, tracker);
    const handle2 = api.instrumentWebGLContext(mockGl, tracker);
    assert.equal(handle1, handle2, "instrumentWebGLContext must be idempotent per context");

    const GL_TEXTURE_2D = 0x0de1;
    const GL_RGBA = 0x1908;
    const GL_RG = 0x8227;
    const GL_UNSIGNED_BYTE = 0x1401;
    const GL_ARRAY_BUFFER = 0x8892;
    const GL_DYNAMIC_DRAW = 0x88e8;

    // 1. RG8 packed floor upload: 1024x768 x 2 B/px = 1,572,864 bytes
    const rg8Pixels = new Uint8Array(1024 * 768 * 2);
    mockGl.texSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 1024, 768, GL_RG, GL_UNSIGNED_BYTE, rg8Pixels);

    // 2. DOM canvas upload: 256x256 RGBA8 = 262,144 bytes
    mockGl.texImage2D(GL_TEXTURE_2D, 0, GL_RGBA, GL_RGBA, GL_UNSIGNED_BYTE, {
      width: 256,
      height: 256,
    });

    // 3. Empty VRAM allocation bufferData(target, byteSize, usage) must NOT count as CPU->GPU upload
    mockGl.bufferData(GL_ARRAY_BUFFER, 65_536, GL_DYNAMIC_DRAW);

    // 4. Actual bufferSubData upload: 1024 floats = 4096 bytes
    mockGl.bufferSubData(GL_ARRAY_BUFFER, 0, new Float32Array(1024));

    // 5. Draw calls + raw GL state reset
    mockGl.drawElements(4, 36, 0x1403, 0);
    mockGl.drawElementsInstanced(4, 6, 0x1403, 0, 128);
    tracker.recordStateReset(2);

    const frameSnap = tracker.frameSnapshot();
    assert.equal(frameSnap.textureUploadBytes, 1_572_864 + 262_144);
    assert.equal(frameSnap.textureUploadCalls, 2);
    assert.equal(frameSnap.bufferUploadBytes, 4_096);
    assert.equal(frameSnap.bufferUploadCalls, 1);
    assert.equal(frameSnap.drawCalls, 2);
    assert.equal(frameSnap.stateResets, 2);

    const flushedBytes = tracker.flushFrame(1);
    assert.equal(flushedBytes, 1_572_864 + 262_144 + 4_096);
    assert.equal(tracker.frameSnapshot().totalUploadBytes, 0);
    assert.equal(tracker.totalsSnapshot().framesFlushed, 1);

    handle1.restore();
    mockGl.drawElements(4, 6, 0x1403, 0);
    assert.equal(tracker.frameSnapshot().drawCalls, 0, "restore() must unwrap GL methods");
  });

  it("intercepts WebGPU GPUQueue.writeTexture and writeBuffer accurately", () => {
    const tracker = api.createGpuBandwidthTracker();
    const mockQueue = {
      writeTexture() {},
      writeBuffer() {},
    };
    const handle = api.instrumentWebGPUQueue(mockQueue, tracker);

    // 512x512 RG8 texture (bytesPerRow = 1024) = 524,288 bytes
    mockQueue.writeTexture(
      { texture: {} },
      new Uint8Array(524_288),
      { offset: 0, bytesPerRow: 1024, rowsPerImage: 512 },
      { width: 512, height: 512, depthOrArrayLayers: 1 },
    );

    // TypedArray writeBuffer uses element offsets/sizes per WebGPU spec: 256 Float32 elements = 1024 bytes
    mockQueue.writeBuffer({}, 0, new Float32Array(1024), 128, 256);

    const snap = tracker.frameSnapshot();
    assert.equal(snap.textureUploadBytes, 524_288);
    assert.equal(snap.bufferUploadBytes, 1_024);

    handle.restore();
  });

  it("detects sustained GPU upload bandwidth, shadowed scene meshes, duplicate asset loads, and state resets in analyzeProfileTrace and CLI gates", async () => {
    let clockMs = 1_000;
    const profiler = api.createProfiler({
      context: {
        id: "renderer",
        processName: "Game Client",
        threadName: "Renderer main",
        processId: 1,
        threadId: 1,
      },
      clock: () => clockMs,
      sessionId: "audit-session-1",
    });
    const tracker = api.createGpuBandwidthTracker(profiler);

    // Cold lifecycle map load span (180 ms) + duplicate asset load + 30 disabled meshes out of 40
    const loadToken = profiler.begin("lifecycle", "Load map");
    clockMs += 180;
    tracker.recordDuplicateAssetLoad(1);
    tracker.recordSceneInventory({
      totalNodes: 40,
      activeNodes: 10,
      totalVertices: 120_000,
      totalTextures: 8,
      estimatedVramBytes: 64 * 1024 * 1024,
    });
    profiler.end(loadToken);

    // Simulate 60 frames over 1 second uploading 4 MiB/frame (~240 MB/s) + 2 state resets/frame
    for (let frame = 1; frame <= 60; frame += 1) {
      const fToken = profiler.begin("render", "Renderer frame", undefined, frame);
      tracker.recordTextureUpload(4 * 1024 * 1024, 2);
      tracker.recordDrawCall(45);
      tracker.recordStateReset(2);
      clockMs += 16.67;
      tracker.flushFrame(frame);
      profiler.end(fToken);
    }

    profiler.pause();
    const snapshot = profiler.snapshot({ application: "UniversalAuditTest" });
    const trace = api.profilerSnapshotToTrace(snapshot);
    const report = api.analyzeProfileTrace(trace);

    assert.equal(report.gpuBandwidth.frameSamples, 60);
    assert.equal(report.gpuBandwidth.totalUploadBytes, 60 * 4 * 1024 * 1024);
    assert.ok(report.gpuBandwidth.uploadMegabytesPerSecond > 150);
    assert.equal(report.sceneResources.totalNodes, 40);
    assert.equal(report.sceneResources.disabledNodes, 30);
    assert.equal(report.sceneResources.duplicateAssetLoads, 1);

    const kinds = new Set(report.bottleneckFindings.map((f) => f.kind));
    assert.ok(kinds.has("sustained-gpu-upload-bandwidth"));
    assert.ok(kinds.has("duplicate-asset-pipeline"));
    assert.ok(kinds.has("shadowed-scene-resources"));
    assert.ok(kinds.has("gpu-state-reset-churn"));
    assert.ok(kinds.has("heavy-lifecycle-stall"));

    const formatted = api.formatTraceAnalysisText(report);
    assert.match(formatted, /GPU bandwidth/);
    assert.match(formatted, /Bottleneck findings/);
    assert.match(formatted, /CRITICAL/);

    const html = api.createProfilerHtml(trace, { title: "Audit HTML" });
    assert.match(html, /data-tab="diagnostics"/);
    assert.match(html, /sustained-gpu-upload-bandwidth/);

    const tmp = await mkdtemp(path.join(tmpdir(), "mp-cli-gate-"));
    try {
      const tracePath = path.join(tmp, "audit.trace.json");
      await writeFile(tracePath, JSON.stringify(trace), "utf8");
      const prevExit = process.exitCode;
      const origLog = console.log;
      let cliOut = "";
      console.log = (msg) => {
        cliOut += String(msg);
      };
      try {
        process.exitCode = 0;
        await runAnalyzeCli([tracePath, "--json", "--fail-on-findings"]);
        assert.equal(process.exitCode, 2, "--fail-on-findings must set exitCode = 2 on findings");
        const parsedCli = JSON.parse(cliOut);
        assert.ok(parsedCli.bottleneckFindings.length >= 4);
      } finally {
        console.log = origLog;
        process.exitCode = prevExit ?? 0;
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
