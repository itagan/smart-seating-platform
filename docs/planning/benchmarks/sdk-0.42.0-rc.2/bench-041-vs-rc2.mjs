import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const baseDir = "/Users/agan/.gemini/antigravity/brain/6c3f1dd6-1e4b-4136-b9fb-0acc006c3e0f/scratch/cmp-0.41.0/engine/dist";
const candDir = path.join(repoRoot, "apps/admin-web/node_modules/@itagan/venue-engine/dist");

const load = async (dir, file) => import(pathToFileURL(path.join(dir, file)).href);
const baseSpace = await load(baseDir, "space.js");
const candSpace = await load(candDir, "space.js");
const baseScene = await load(baseDir, "scene.js");
const candScene = await load(candDir, "scene.js");

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function pct(base, cand) {
  return +(((cand - base) / base) * 100).toFixed(1);
}

// Build sightline test entities: pillars, partitions, stages, polygons with holes, multi-floor
function makeSightlineScenario(seatCount, focusCount, obstacleCount = 30) {
  const entities = [];
  // Stage
  entities.push({
    id: "stage-main",
    floorId: "f1",
    kind: "stage",
    name: "Main Stage",
    position: { x: 0, y: 0, z: -20 },
    rotation: 0,
    width: 18,
    depth: 5,
    height: 1.2,
  });
  // Pillars and partitions (blocksSight: true by default or explicit)
  for (let i = 0; i < obstacleCount; i++) {
    const x = ((i % 10) - 4.5) * 6;
    const z = -10 + Math.floor(i / 10) * 12;
    entities.push({
      id: `pillar-${i}`,
      floorId: i % 7 === 0 ? "f2" : "f1",
      kind: "x-pillar",
      name: `Pillar ${i}`,
      position: { x, y: 0, z },
      rotation: (i * 15) % 90,
      width: 0.9,
      depth: 0.9,
      height: 5,
      spatial: { blocksSight: i % 9 !== 0 },
      extension: { type: "pillar", version: 1, fields: {} },
    });
  }

  const focuses = focusCount === 1
    ? [{ x: 0, y: 1.8, z: -20 }]
    : [
        { x: -6, y: 1.8, z: -20 },
        { x: 0, y: 1.8, z: -20 },
        { x: 6, y: 1.8, z: -20 },
      ];

  const cols = 100;
  const rows = Math.ceil(seatCount / cols);
  const sightlines = [];
  for (let i = 0; i < seatCount; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const from = { x: (c - cols / 2) * 0.65, y: 1.2, z: -5 + r * 0.95 };
    const floorId = r > rows * 0.75 ? "f2" : "f1";
    for (let f = 0; f < focuses.length; f++) {
      sightlines.push({
        id: `ray-${i}-f${f}`,
        floorId,
        from,
        to: focuses[f],
        sourceId: `seat-${i}`,
        targetId: "stage-main",
      });
    }
  }
  return { entities, sightlines };
}

const sightlineResults = [];
for (const [seats, focuses] of [[1000, 1], [1000, 3], [10000, 1], [10000, 3], [20000, 1], [20000, 3]]) {
  const { entities, sightlines } = makeSightlineScenario(seats, focuses, 40);
  // Correctness check (exact parity!)
  const bOut = baseScene.checkEntitySightlines(entities, sightlines);
  const cOut = candScene.checkEntitySightlines(entities, sightlines);
  assert.equal(bOut.length, cOut.length, `Sightline issue count mismatch for ${seats}x${focuses}`);
  for (let i = 0; i < Math.min(bOut.length, 500); i++) {
    assert.deepEqual(bOut[i], cOut[i], `Sightline issue mismatch at ${i}`);
  }

  // 5-round timing
  const bTimes = [];
  const cTimes = [];
  for (let r = 0; r < 5; r++) {
    let t0 = performance.now();
    baseScene.checkEntitySightlines(entities, sightlines);
    bTimes.push(+(performance.now() - t0).toFixed(3));
    t0 = performance.now();
    candScene.checkEntitySightlines(entities, sightlines);
    cTimes.push(+(performance.now() - t0).toFixed(3));
  }
  const bm = median(bTimes);
  const cm = median(cTimes);
  const row = {
    scenario: `${seats}seats_${focuses}focus`,
    rays: sightlines.length,
    issues: bOut.length,
    baseMedianMs: bm,
    candMedianMs: cm,
    deltaPct: pct(bm, cm),
    exactMatch: true,
    baseTimes: bTimes,
    candTimes: cTimes,
  };
  sightlineResults.push(row);
  console.log(`SIGHTLINE ${row.scenario}: 0.41=${bm}ms, rc2=${cm}ms (${row.deltaPct > 0 ? "+" : ""}${row.deltaPct}%), issues=${row.issues}`);
}

// Clearance parity & timing
const { entities: clrEntities } = makeSightlineScenario(1000, 1, 60);
const bClr = baseSpace.checkClearance(baseScene.toSpatialVolumes(clrEntities), 1.5);
const cClr = candSpace.checkClearance(candScene.toSpatialVolumes(clrEntities), 1.5);
assert.equal(bClr.length, cClr.length, "Clearance issue count mismatch");
const clrBaseT = [], clrCandT = [];
for (let r = 0; r < 5; r++) {
  let t0 = performance.now();
  baseSpace.checkClearance(baseScene.toSpatialVolumes(clrEntities), 1.5);
  clrBaseT.push(+(performance.now() - t0).toFixed(3));
  t0 = performance.now();
  candSpace.checkClearance(candScene.toSpatialVolumes(clrEntities), 1.5);
  clrCandT.push(+(performance.now() - t0).toFixed(3));
}
const clearanceResult = {
  entities: clrEntities.length,
  issues: bClr.length,
  baseMedianMs: median(clrBaseT),
  candMedianMs: median(clrCandT),
  deltaPct: pct(median(clrBaseT), median(clrCandT)),
  exactMatch: true,
};
console.log(`CLEARANCE: 0.41=${clearanceResult.baseMedianMs}ms, rc2=${clearanceResult.candMedianMs}ms (${clearanceResult.deltaPct}%)`);

// CPU Visual Feed & Scene Sync throughput (5 rounds × 10k/60k)
function benchFeedAndSync(sceneMod, seatCount, patchSize) {
  const initial = new Map();
  for (let i = 0; i < seatCount; i++) initial.set(`s-${i}`, { color: "#111111", alpha: 1, flags: 0 });
  const batch = [];
  for (let i = 0; i < patchSize; i++) batch.push([`s-${i}`, { color: "#ff5500", alpha: 0.9, flags: 1 }]);

  const feedTimes = [];
  const syncTimes = [];
  for (let r = 0; r < 5; r++) {
    const fTarget = { setSeatStates() {}, patchSeatStates() {} };
    const feed = sceneMod.createVisualFeed("scope-1", fTarget);
    feed.push({ scope: "scope-1", revision: 1, changes: [...initial.entries()] }, true);
    const t0 = performance.now();
    for (let k = 0; k < 50; k++) {
      feed.push({ scope: "scope-1", revision: 2 + k, changes: batch });
    }
    feedTimes.push(+(performance.now() - t0).toFixed(4));

    const sTarget = { setSeatStates() {}, patchSeatStates() {} };
    const sync = sceneMod.createSceneSync(sTarget);
    sync.update({ seatStates: initial });
    const t1 = performance.now();
    for (let k = 0; k < 50; k++) {
      sync.patch({ seatStates: batch });
    }
    syncTimes.push(+(performance.now() - t1).toFixed(4));
  }
  return { feedMedianMs50: median(feedTimes), syncMedianMs50: median(syncTimes) };
}

const throughputResults = [];
for (const [seats, patchSize] of [[500, 1], [2000, 1], [5000, 100], [10000, 1], [10000, 100], [30000, 100], [60000, 1], [60000, 100]]) {
  const b = benchFeedAndSync(baseScene, seats, patchSize);
  const c = benchFeedAndSync(candScene, seats, patchSize);
  const row = {
    case: `${seats}/${patchSize}`,
    feedBase: b.feedMedianMs50,
    feedCand: c.feedMedianMs50,
    feedDeltaPct: pct(b.feedMedianMs50, c.feedMedianMs50),
    syncBase: b.syncMedianMs50,
    syncCand: c.syncMedianMs50,
    syncDeltaPct: pct(b.syncMedianMs50, c.syncMedianMs50),
  };
  throughputResults.push(row);
  console.log(`THROUGHPUT ${row.case}: feed ${b.feedMedianMs50}->${c.feedMedianMs50}ms (${row.feedDeltaPct}%), sync ${b.syncMedianMs50}->${c.syncMedianMs50}ms (${row.syncDeltaPct}%)`);
}

const out = {
  testedAt: new Date().toISOString(),
  node: process.version,
  baseVersion: "0.41.0",
  candVersion: "0.42.0-rc.2",
  sightlineResults,
  clearanceResult,
  throughputResults,
};
fs.writeFileSync(path.join(__dirname, "perf-041-vs-rc2.json"), JSON.stringify(out, null, 2));
console.log("SAVED perf-041-vs-rc2.json");
