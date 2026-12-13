// SPDX-License-Identifier: MIT
const assert = require("node:assert/strict");
const { test } = require("node:test");

const core = require("../dist/index.cjs");
const ui = require("../dist/ui/index.cjs");
const nodeApi = require("../dist/node/index.cjs");

test("CommonJS require() resolves core, ui, and node subpaths cleanly", () => {
  assert.equal(typeof core.createProfiler, "function");
  assert.equal(typeof core.ProfileLane, "function");
  assert.equal(typeof core.analyzeProfileTrace, "function");
  assert.equal(typeof ui.profilerTimelineTickStep, "function");
  assert.equal(typeof ui.MicroProfilerTimeline, "function");
  assert.equal(typeof ui.mountMicroProfilerOverlay, "function");
  assert.equal(typeof nodeApi.HostMicroProfiler, "function");
  assert.equal(typeof nodeApi.writeProfilePair, "function");
  assert.equal(typeof nodeApi.saveDesktopProfile, "function");
});
