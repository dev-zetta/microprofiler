#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const typecheckOnly = process.argv.includes("--typecheck-only");

function candidateRoots() {
  const roots = [root];
  if (process.env.MICROPROFILER_TOOLCHAIN_ROOT) {
    roots.push(path.resolve(process.env.MICROPROFILER_TOOLCHAIN_ROOT));
  }
  if (process.env.INIT_CWD) {
    roots.push(path.resolve(process.env.INIT_CWD));
  }
  if (process.cwd() !== root) {
    roots.push(process.cwd());
  }
  const parent = path.resolve(root, "..");
  try {
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== path.basename(root)) {
        roots.push(path.join(parent, entry.name));
      }
    }
  } catch {
    // Standalone checkout without sibling directories
  }
  return roots;
}

function resolveToolBinary(name) {
  for (const base of candidateRoots()) {
    const candidate = path.join(base, "node_modules/.bin", name);
    if (existsSync(candidate)) return candidate;
  }
  return name;
}

function loadEsbuild() {
  for (const base of candidateRoots()) {
    const pkg = path.join(base, "package.json");
    if (!existsSync(pkg)) continue;
    try {
      const req = createRequire(pkg);
      return req("esbuild");
    } catch {
      // Try next candidate
    }
  }
  throw new Error("esbuild not found");
}

function resolveTypeRoots() {
  for (const base of candidateRoots()) {
    const candidate = path.join(base, "node_modules/@types");
    if (existsSync(path.join(candidate, "node"))) return [candidate];
  }
  return [];
}

async function emitCjsDeclarations(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await emitCjsDeclarations(full);
      continue;
    }
    if (!entry.name.endsWith(".d.ts")) continue;
    const content = await readFile(full, "utf8");
    const cjsContent = content.replace(
      /(from\s+["']\.\.?\/[^"']+?)\.js(["'])/g,
      "$1.cjs$2",
    );
    await writeFile(full.replace(/\.d\.ts$/, ".d.cts"), cjsContent, "utf8");
  }
}

const tscBin = resolveToolBinary("tsc");
const typeRoots = resolveTypeRoots();
const tscArgs = ["-p", path.join(root, "tsconfig.json")];
if (typeRoots.length > 0) {
  tscArgs.push("--typeRoots", typeRoots.join(","));
}

if (typecheckOnly) {
  execFileSync(tscBin, [...tscArgs, "--noEmit"], { cwd: root, stdio: "inherit" });
  process.exit(0);
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

execFileSync(tscBin, tscArgs, { cwd: root, stdio: "inherit" });
await emitCjsDeclarations(dist);

const esbuild = loadEsbuild();
const entryPoints = [
  { in: "src/index.ts", out: "index", platform: "neutral" },
  { in: "src/ui/index.ts", out: "ui/index", platform: "browser" },
  { in: "src/node/index.ts", out: "node/index", platform: "node" },
  { in: "src/node/export-worker.ts", out: "node/export-worker", platform: "node" },
];

for (const entry of entryPoints) {
  const shared = {
    entryPoints: [path.join(root, entry.in)],
    bundle: true,
    target: "es2023",
    platform: entry.platform,
    sourcemap: true,
    external: ["node:*"],
    logLevel: "warning",
  };
  await esbuild.build({
    ...shared,
    format: "esm",
    outfile: path.join(dist, `${entry.out}.js`),
  });
  await esbuild.build({
    ...shared,
    format: "cjs",
    outfile: path.join(dist, `${entry.out}.cjs`),
  });
}

await esbuild.build({
  entryPoints: [path.join(root, "src/cli.ts")],
  bundle: true,
  target: "es2023",
  platform: "node",
  format: "esm",
  sourcemap: true,
  external: ["node:*"],
  outfile: path.join(dist, "cli.js"),
  logLevel: "warning",
});
await chmod(path.join(dist, "cli.js"), 0o755);
await copyFile(path.join(root, "src/ui/styles.css"), path.join(dist, "styles.css"));
