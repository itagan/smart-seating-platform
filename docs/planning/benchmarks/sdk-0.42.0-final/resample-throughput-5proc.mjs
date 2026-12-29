import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const baseScene = "/Users/agan/.gemini/antigravity/brain/a4bb390c-ec0c-4874-941c-870c21e5c085/scratch/cmp-0.41.0/engine/dist/scene.js";
const candScene = path.join(repoRoot, "apps/admin-web/node_modules/@itagan/venue-engine/dist/scene.js");

const workerCode = `
import { pathToFileURL } from "node:url";
const [scenePath, seatsStr, patchStr] = process.argv.slice(1);
const seats = Number(seatsStr);
const patchSize = Number(patchStr);
const mod = await import(pathToFileURL(scenePath).href);

const initial = new Map();
for (let i = 0; i < seats; i++) initial.set("s-" + i, { color: "#111111", alpha: 1, flags: 0 });
const batch = [];
for (let i = 0; i < patchSize; i++) batch.push(["s-" + i, { color: "#ff5500", alpha: 0.9, flags: 1 }]);

// Warmup
{
  const f = mod.createVisualFeed("w", { setSeatStates() {}, patchSeatStates() {} });
  f.push({ scope: "w", revision: 1, changes: [...initial.entries()] }, true);
  for (let k = 0; k < 20; k++) f.push({ scope: "w", revision: 2 + k, changes: batch });
  const s = mod.createSceneSync({ setSeatStates() {}, patchSeatStates() {} });
  s.update({ seatStates: initial });
  for (let k = 0; k < 20; k++) s.patch({ seatStates: batch });
}

const ITERS = 500;
const f = mod.createVisualFeed("s", { setSeatStates() {}, patchSeatStates() {} });
f.push({ scope: "s", revision: 1, changes: [...initial.entries()] }, true);
const t0 = performance.now();
for (let k = 0; k < ITERS; k++) f.push({ scope: "s", revision: 2 + k, changes: batch });
const feedMs = (performance.now() - t0) / ITERS;

const s = mod.createSceneSync({ setSeatStates() {}, patchSeatStates() {} });
s.update({ seatStates: initial });
const t1 = performance.now();
for (let k = 0; k < ITERS; k++) s.patch({ seatStates: batch });
const syncMs = (performance.now() - t1) / ITERS;

console.log(JSON.stringify({ feedMs: +feedMs.toFixed(6), syncMs: +syncMs.toFixed(6) }));
`;

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function pct(base, cand) {
  return +(((cand - base) / base) * 100).toFixed(1);
}

const cases = [[10000, 1], [30000, 100], [60000, 1], [60000, 100]];
const results = [];

for (const [seats, patchSize] of cases) {
  const bFeed = [], bSync = [], cFeed = [], cSync = [];
  for (let r = 0; r < 5; r++) {
    const bo = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", workerCode, baseScene, String(seats), String(patchSize)], { encoding: "utf8" }).trim());
    const co = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", workerCode, candScene, String(seats), String(patchSize)], { encoding: "utf8" }).trim());
    bFeed.push(bo.feedMs); bSync.push(bo.syncMs);
    cFeed.push(co.feedMs); cSync.push(co.syncMs);
  }
  const row = {
    case: `${seats}/${patchSize}`,
    feedBaseMedMs: median(bFeed),
    feedCandMedMs: median(cFeed),
    feedDeltaPct: pct(median(bFeed), median(cFeed)),
    syncBaseMedMs: median(bSync),
    syncCandMedMs: median(cSync),
    syncDeltaPct: pct(median(bSync), median(cSync)),
    bFeed, cFeed, bSync, cSync,
  };
  results.push(row);
  console.log(`RESAMPLE 5-PROC ${row.case}: feed ${row.feedBaseMedMs}->${row.feedCandMedMs}ms (${row.feedDeltaPct}%), sync ${row.syncBaseMedMs}->${row.syncCandMedMs}ms (${row.syncDeltaPct}%)`);
}

fs.writeFileSync(path.join(__dirname, "perf-throughput-resample-5proc.json"), JSON.stringify({ testedAt: new Date().toISOString(), node: process.version, results }, null, 2));
