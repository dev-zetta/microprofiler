// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("the npm-installed CLI runs through its POSIX bin link", {
  skip: process.platform === "win32",
  timeout: 45_000,
}, (t) => {
  const consumer = mkdtempSync(join(tmpdir(), "microprofiler-cli-"));
  t.after(() => rmSync(consumer, { recursive: true, force: true }));

  const [packed] = JSON.parse(execFileSync("npm", [
    "pack", "--json", "--offline", "--ignore-scripts", "--pack-destination", consumer,
  ], { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 15_000 }));

  writeFileSync(join(consumer, "package.json"), JSON.stringify({
    name: "microprofiler-cli-smoke", version: "0.0.0", private: true,
  }));
  execFileSync("npm", [
    "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
    join(consumer, packed.filename),
  ], { cwd: consumer, timeout: 15_000 });

  const filename = "fixture.trace.json";
  writeFileSync(join(consumer, filename), JSON.stringify({
    traceEvents: [
      { name: "Renderer frame", cat: "render", ph: "X", ts: 1000, dur: 2500, pid: 1, tid: 1 },
    ],
  }));

  const cli = join(consumer, "node_modules", ".bin", "microprofiler-analyze");
  const opts = { cwd: consumer, encoding: "utf8", timeout: 5_000 };
  const stdout = execFileSync(cli, [filename, "--json"], opts);
  assert.ok(stdout.trim(), "the installed command should print a report");
  const report = JSON.parse(stdout);
  assert.equal(report.eventCount, 1);
  assert.equal(report.worstFrames[0].durationMs, 2.5);

  const usage = spawnSync(cli, [], opts);
  assert.ifError(usage.error);
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /usage: microprofiler-analyze/);
});
