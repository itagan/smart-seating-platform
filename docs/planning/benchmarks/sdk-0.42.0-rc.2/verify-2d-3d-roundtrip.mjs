import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "../../../../apps/admin-web/node_modules/vite/dist/node/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const adminRoot = path.join(repoRoot, "apps/admin-web");
const require = createRequire(path.join(adminRoot, "package.json"));
const { chromium } = require("@playwright/test");
const engineDist = path.join(adminRoot, "node_modules/@itagan/venue-engine/dist");
const threeDist = path.join(adminRoot, "node_modules/@itagan/venue-three/dist");

const bundleEntry = async (entry, extraAlias = {}) => {
  const res = await build({
    configFile: false,
    logLevel: "error",
    resolve: {
      alias: [
        { find: /^@itagan\/venue-engine\/profiles$/, replacement: path.join(engineDist, "profiles.js") },
        { find: /^@itagan\/venue-engine\/scene$/, replacement: path.join(engineDist, "scene.js") },
        { find: /^@itagan\/venue-engine\/viewer$/, replacement: path.join(engineDist, "viewer.js") },
        { find: /^@itagan\/venue-engine\/interaction$/, replacement: path.join(engineDist, "interaction.js") },
        { find: /^@itagan\/venue-engine$/, replacement: path.join(engineDist, "index.js") },
      ],
    },
    build: {
      write: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  return [res].flat()[0].output.find(c => c.isEntry).code;
};

const profilesCode = await bundleEntry(path.join(engineDist, "profiles.js"));
const sceneCode = await bundleEntry(path.join(engineDist, "scene.js"));
const threeCode = await bundleEntry(path.join(threeDist, "index.js"));

const browser = await chromium.launch({
  args: ["--enable-unsafe-swiftshader", "--js-flags=--expose-gc"],
});

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.pathname === "/profiles.js") return route.fulfill({ body: profilesCode, contentType: "text/javascript" });
    if (u.pathname === "/scene.js") return route.fulfill({ body: sceneCode, contentType: "text/javascript" });
    if (u.pathname === "/three.js") return route.fulfill({ body: threeCode, contentType: "text/javascript" });
    return route.fulfill({
      body: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        html,body{margin:0;padding:0;background:#fff}
        #host2d,#host3d{width:640px;height:400px;position:relative}
      </style></head><body><div id="host2d"></div><div id="host3d"></div></body></html>`,
      contentType: "text/html",
    });
  });
  await page.goto("http://127.0.0.1:5197/");

  const result = await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const { createSceneSync, createVisualFeed } = await import("/scene.js");
    const { mountThreeVenue } = await import("/three.js");

    const host2d = document.getElementById("host2d");
    const host3d = document.getElementById("host3d");

    // Multi-floor document with seats and stage
    const seats = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 20; c++) {
        seats.push({
          id: `s-f1-${r}-${c}`,
          entityId: "blk-f1",
          floorId: "f1",
          position: { x: (c - 9.5) * 0.6, y: 0, z: (r - 2.5) * 0.9 },
          rotation: 0,
          rowLabel: String(r + 1),
          seatLabel: String(c + 1),
          accessible: r === 0 && c === 0,
          companion: false,
          aisleBefore: c === 10,
          rowIndex: r,
          columnIndex: c,
        });
      }
    }
    const doc = {
      schemaVersion: 2,
      id: "roundtrip-doc",
      name: "2D/3D Roundtrip Doc",
      coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
      floors: [
        { id: "f1", name: "1F", elevation: 0 },
        { id: "f2", name: "2F", elevation: 4 },
      ],
      entities: [
        { id: "stage-1", floorId: "f1", kind: "stage", name: "Main Stage", position: { x: 0, y: 0, z: -5 }, rotation: 0, width: 10, depth: 2.5, height: 0.5 },
        { id: "blk-f1", floorId: "f1", kind: "rows", name: "Block F1", position: { x: 0, y: 0, z: 0 }, rotation: 0, width: 14, depth: 7, height: 0.9 },
      ],
      seats,
    };

    const waitFrames = (n = 2) => new Promise(r => {
      let i = 0;
      const tick = () => (++i >= n ? r() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });

    const heapSamples = [];
    const canvasCounts = [];
    const pixiBytes = [];

    // Initial 2D mount + sync
    let viewer2d = createSceneViewer(doc, { profile: "balanced", renderProfile: "quality" });
    await viewer2d.mount(host2d);
    let sync = createSceneSync(viewer2d);
    sync.update({
      markers: new Map([["m1", { id: "m1", anchor: { kind: "seat", id: "s-f1-0-0" }, label: "VIP" }]]),
      seatStates: new Map([
        ["s-f1-0-0", { color: "#ff5500", alpha: 1, flags: 1 }],
        ["s-f1-0-1", { color: "#00aa66", alpha: 0.9, flags: 0 }],
      ]),
      seatOverlays: new Map([
        ["s-f1-0-0", { label: "张三", ringColor: "#ef4444" }],
        ["s-f1-0-2", { label: "李四", badgeColor: "#f59e0b" }],
      ]),
    });

    let threeApiKind = typeof mountThreeVenue;
    let roundTrips = 0;
    let threeMemorySamples = [];
    let overlayLost = false;
    let stateLost = false;
    let markerLost = false;

    for (let i = 1; i <= 25; i++) {
      // Capture snapshot purely via SDK sync.snapshot() — NO external carryOverlays copy!
      const snapTo3d = sync.snapshot();

      // Mount real Three.js WebGL viewer
      host3d.innerHTML = "";
      const viewer3d = mountThreeVenue(host3d, doc, { background: "#f8fafc" });
      // Pass real Three.js mount directly (without patchSeatOverlays)
      const sync3d = createSceneSync(viewer3d);
      sync3d.update(snapTo3d);

      // Mutate states, markers, and overlays while in 3D mode (including overlay add & delete!)
      sync3d.patch({
        seatStates: [["s-f1-0-1", { color: i % 2 === 0 ? "#2563eb" : "#9333ea", alpha: 1, flags: i }]],
        seatOverlays: [
          ["s-f1-0-2", null], // delete overlay
          [`s-f1-1-${i % 20}`, { label: `R${i}`, ringColor: "#10b981" }], // add overlay
        ],
      });
      await waitFrames(1);

      const threeInfo = viewer3d.getRendererInfo?.() ?? viewer3d.rendererInfo?.() ?? null;
      if (threeInfo) {
        threeMemorySamples.push({ round: i, ...threeInfo });
      }

      // Take snapshot back from 3D sync ONLY (no external overlay cache!)
      const snapTo2d = sync3d.snapshot();

      // Destroy old 2D and 3D targets
      viewer3d.dispose();
      host3d.innerHTML = "";
      viewer2d.destroy();
      host2d.innerHTML = "";

      // Mount fresh real PixiJS 2D viewer
      viewer2d = createSceneViewer(doc, { profile: "balanced", renderProfile: "quality" });
      await viewer2d.mount(host2d);
      sync = createSceneSync(viewer2d);
      sync.update(snapTo2d);
      await waitFrames(1);

      // Verify state integrity purely via sync.snapshot()
      const verifySnap = sync.snapshot();
      if (!verifySnap.markers?.has("m1")) markerLost = true;
      if (verifySnap.seatStates?.get("s-f1-0-1")?.flags !== i) stateLost = true;
      if (verifySnap.seatOverlays?.has("s-f1-0-2")) overlayLost = true; // should be deleted
      if (verifySnap.seatOverlays?.get(`s-f1-1-${i % 20}`)?.label !== `R${i}`) overlayLost = true;

      roundTrips = i;
      if (i === 1 || i === 5 || i === 10 || i === 15 || i === 20 || i === 25) {
        if (typeof globalThis.gc === "function") globalThis.gc();
        canvasCounts.push(document.querySelectorAll("canvas").length);
        const tb = viewer2d.textureBudget?.();
        pixiBytes.push({ round: i, peakBytes: tb?.peakBytes ?? 0, overviewBytes: tb?.overviewBytes ?? 0, rowBytes: tb?.rowBytes ?? 0 });
        heapSamples.push({
          round: i,
          usedHeapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null,
        });
      }
    }

    // Final cleanup check
    viewer2d.destroy();
    host2d.innerHTML = "";
    host3d.innerHTML = "";
    const residualCanvases = document.querySelectorAll("canvas").length;

    // Also verify createVisualFeed out-of-order / resync / cross-scope / late response
    const feedLog = [];
    const appliedStates = new Map();
    const feedTarget = {
      setSeatStates: m => { appliedStates.clear(); for (const [k, v] of m) appliedStates.set(k, v); },
      patchSeatStates: changes => { for (const [k, v] of changes) { if (v === null) appliedStates.delete(k); else appliedStates.set(k, v); } },
    };
    const feed = createVisualFeed("doc:1:geo:1:show:A", feedTarget, {
      onResync: (scope, last, req) => feedLog.push({ scope, last, req }),
    });
    const rFull = feed.push({ scope: "doc:1:geo:1:show:A", revision: 1, changes: [["s-f1-0-0", { color: "#111111" }]] }, true);
    const rStale = feed.push({ scope: "doc:1:geo:1:show:A", revision: 1, changes: [["s-f1-0-0", { color: "#999999" }]] });
    const rGap = feed.push({ scope: "doc:1:geo:1:show:A", revision: 5, changes: [["s-f1-0-0", { color: "#222222" }]] });
    let crossScopeThrew = false;
    try {
      feed.push({ scope: "doc:1:geo:1:show:B", revision: 6, changes: [] });
    } catch (e) {
      crossScopeThrew = e?.code === "INVALID_ARGUMENT";
    }
    const rRecovered = feed.push({ scope: "doc:1:geo:1:show:A", revision: 5, changes: [["s-f1-0-0", { color: "#333333" }]] }, true);

    return {
      threeApiKind,
      roundTrips,
      markerLost,
      stateLost,
      overlayLost,
      residualCanvases,
      canvasCounts,
      pixiBytes,
      threeMemorySamples: threeMemorySamples.slice(-3),
      heapSamples,
      feedChecks: {
        rFull,
        rStale,
        rGap,
        crossScopeThrew,
        rRecovered,
        finalColor: appliedStates.get("s-f1-0-0")?.color,
        resyncEvents: feedLog,
      },
    };
  });

  assert.equal(errors.length, 0, `Page errors: ${errors.join("; ")}`);
  assert.equal(result.roundTrips, 25);
  assert.equal(result.markerLost, false, "Markers lost during 2D/3D round-trips");
  assert.equal(result.stateLost, false, "Seat states lost during 2D/3D round-trips");
  assert.equal(result.overlayLost, false, "Seat overlays lost during 2D/3D round-trips without external carryOverlays!");
  assert.equal(result.residualCanvases, 0, `Expected 0 residual canvases, got ${result.residualCanvases}`);
  assert.equal(result.feedChecks.rFull, "applied");
  assert.equal(result.feedChecks.rStale, "stale");
  assert.equal(result.feedChecks.rGap, "resync");
  assert.equal(result.feedChecks.crossScopeThrew, true);
  assert.equal(result.feedChecks.rRecovered, "applied");
  assert.equal(result.feedChecks.finalColor, "#333333");

  fs.writeFileSync(path.join(__dirname, "roundtrip-results.json"), JSON.stringify(result, null, 2));
  console.log("PASS 25x 2D/3D ROUND-TRIPS:", JSON.stringify({
    threeApiKind: result.threeApiKind,
    roundTrips: result.roundTrips,
    residualCanvases: result.residualCanvases,
    canvasCounts: result.canvasCounts,
    pixiBytes: result.pixiBytes,
    threeMemorySamples: result.threeMemorySamples,
    heapSamples: result.heapSamples,
    feedChecks: result.feedChecks,
  }));
} finally {
  await browser.close();
}
