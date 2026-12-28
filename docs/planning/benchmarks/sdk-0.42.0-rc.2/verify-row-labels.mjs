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
const shotDir = path.join(__dirname, "screenshots");
fs.mkdirSync(shotDir, { recursive: true });

const htmlBundle = await build({
  configFile: false,
  logLevel: "error",
  resolve: {
    alias: {
      "@itagan/venue-engine/profiles": path.join(engineDist, "profiles.js"),
      "@itagan/venue-engine/viewer": path.join(engineDist, "viewer.js"),
    },
  },
  build: {
    write: false,
    lib: {
      entry: path.join(engineDist, "profiles.js"),
      formats: ["es"],
    },
    rollupOptions: {
      external: [],
      output: { inlineDynamicImports: true },
    },
  },
});
const profilesCode = [htmlBundle].flat()[0].output.find(c => c.isEntry).code;

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const report = {
  testedAt: new Date().toISOString(),
  sdkVersion: "0.42.0-rc.2",
  req001: {},
  req002: {},
  req008: {},
};

try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2 });
  await page.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.pathname === "/profiles.js") return route.fulfill({ body: profilesCode, contentType: "text/javascript" });
    return route.fulfill({
      body: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        html, body { margin: 0; padding: 0; background: #ffffff; }
        #host { width: 900px; height: 600px; position: relative; }
      </style></head><body><div id="host"></div></body></html>`,
      contentType: "text/html",
    });
  });

  await page.goto("http://127.0.0.1:5198/");

  // Helper to build complex test docs inside browser
  const setupHelpers = async () => {
    await page.evaluate(() => {
      window.makeRectDoc = (opts = {}) => {
        const rows = opts.rows ?? 4;
        const cols = opts.cols ?? 12;
        const curve = opts.curve ?? 0;
        const rotation = opts.rotation ?? 0;
        const mirrored = opts.mirrored ?? false;
        const aisleCol = opts.aisleCol ?? -1;
        const seatSkip = opts.seatSkip ?? (() => false);
        const seats = [];
        const rad = rotation * Math.PI / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const pitch = opts.pitch ?? 0.6;
        const rowStep = opts.rowStep ?? 0.9;
        for (let r = 0; r < rows; r++) {
          const rowLabel = String.fromCharCode(65 + (r % 26)) + (r >= 26 ? String(Math.floor(r / 26)) : "");
          for (let c = 0; c < cols; c++) {
            if (seatSkip(r, c)) continue;
            let lx = (c - (cols - 1) / 2) * pitch + (aisleCol > 0 && c >= aisleCol ? 1.2 : 0);
            if (mirrored) lx = -lx;
            const t = cols > 1 ? (c / (cols - 1)) * 2 - 1 : 0;
            const lz = (r - (rows - 1) / 2) * rowStep + curve * (t * t - 1);
            const wx = lx * cos - lz * sin;
            const wz = lx * sin + lz * cos;
            seats.push({
              id: `${opts.entityId ?? "blk1"}-r${r}-c${c}`,
              entityId: opts.entityId ?? "blk1",
              floorId: opts.floorId ?? "f1",
              position: { x: wx + (opts.ox ?? 0), y: 0, z: wz + (opts.oz ?? 0) },
              rotation: rotation + (curve ? t * 18 : 0),
              rowLabel,
              seatLabel: String(c + 1),
              accessible: r === 0 && c === 0,
              companion: false,
              aisleBefore: aisleCol > 0 && c === aisleCol,
              rowIndex: r,
              columnIndex: c,
            });
          }
        }
        return {
          schemaVersion: 2,
          id: opts.id ?? "row-test-doc",
          name: "Row Label Verification",
          coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
          floors: opts.floors ?? [{ id: "f1", name: "1F", elevation: 0 }],
          entities: opts.entities ?? [{
            id: opts.entityId ?? "blk1",
            floorId: opts.floorId ?? "f1",
            kind: "rows",
            name: "Main Block",
            position: { x: opts.ox ?? 0, y: 0, z: opts.oz ?? 0 },
            rotation,
            width: cols * pitch + 2,
            depth: rows * rowStep + 2,
            height: 0.9,
          }],
          seats,
        };
      };

      window.sampleLeftLabelZone = (colorCheck) => {
        const canvas = document.querySelector("#host canvas");
        const c2 = document.createElement("canvas");
        c2.width = canvas.width;
        c2.height = canvas.height;
        const ctx = c2.getContext("2d");
        ctx.drawImage(canvas, 0, 0);
        const data = ctx.getImageData(0, 0, c2.width, c2.height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a > 128 && colorCheck(r, g, b)) count++;
        }
        return { count, width: c2.width, height: c2.height };
      };
    });
  };
  await setupHelpers();

  // Helper to count matching colors in a Playwright PNG screenshot buffer via browser 2D canvas
  const countColorsFromPng = async (pngBuf) => {
    const b64 = pngBuf.toString("base64");
    return page.evaluate(async (src) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let red = 0, blue = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a > 128 && r > 170 && g < 80 && b < 80) red++;
        if (a > 128 && b > 170 && r < 80 && g < 130) blue++;
      }
      return { red, blue, width: c.width, height: c.height };
    }, b64);
  };

  // ---- REQ-001 & REQ-002: showRowLabels false vs true + red -> blue dynamic theme ----
  const waitMs = (ms = 250) => page.waitForTimeout(ms);
  await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const host = document.getElementById("host");
    window._testDoc = window.makeRectDoc({
      rows: 5,
      cols: 12,
      curve: 1.6,
      rotation: 0,
      aisleCol: 6,
      seatSkip: (r, c) => r === 2 && c === 3,
    });
    window._docSnapshotBefore = JSON.stringify(window._testDoc);
    host.innerHTML = "";
    window._vRed = createSceneViewer(window._testDoc, {
      profile: "balanced", renderProfile: "quality",
      lod: { showRowLabels: true, seatLabelPolicy: "settle" },
      theme: { background: "#ffffff", rowLabelColor: "#ff0000" },
    });
    await window._vRed.mount(host);
    window._vRed.fit({ padding: 60 });
  });
  await waitMs(350);
  const bufRed = await page.locator("#host").screenshot({ path: path.join(shotDir, "req002-vector-red.png") });
  const redStats = await countColorsFromPng(bufRed);

  await page.evaluate(() => {
    window._vRed.patchAppearance({ theme: { rowLabelColor: "#0055ff" } });
  });
  await waitMs(350);
  const bufBlue = await page.locator("#host").screenshot({ path: path.join(shotDir, "req002-vector-blue.png") });
  const blueStats = await countColorsFromPng(bufBlue);

  const hiddenInfo = await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const host = document.getElementById("host");
    window._vRed.destroy();
    host.innerHTML = "";
    window._vHidden = createSceneViewer(window._testDoc, {
      profile: "balanced", renderProfile: "quality",
      lod: { showRowLabels: false, seatLabelPolicy: "settle" },
      theme: { background: "#ffffff", rowLabelColor: "#ff0000" },
    });
    await window._vHidden.mount(host);
    window._vHidden.fit({ padding: 60 });
    return true;
  });
  await waitMs(350);
  const bufHidden = await page.locator("#host").screenshot({ path: path.join(shotDir, "req001-hidden.png") });
  const hiddenStats = await countColorsFromPng(bufHidden);
  const hiddenChecks = await page.evaluate(() => {
    const rail = window._vHidden.projectRowRail({ anchor: "viewport-left" });
    const first = rail[0];
    const hit = first ? window._vHidden.pick({ clientX: first.screenX, clientY: first.screenY }) : null;
    window._vHidden.destroy();
    return { railCount: rail.length, hit, first, docUnmutated: JSON.stringify(window._testDoc) === window._docSnapshotBefore };
  });

  // Compact profile (row-raster path) with dark background
  await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const host = document.getElementById("host");
    host.innerHTML = "";
    window._vCompact = createSceneViewer(window._testDoc, {
      profile: "compact",
      lod: { showRowLabels: true, seatLabelPolicy: "settle" },
      theme: { background: "#0f172a", rowLabelColor: "#ff0000" },
    });
    await window._vCompact.mount(host);
    window._vCompact.fit({ padding: 60 });
  });
  await waitMs(350);
  const bufCompactRed = await page.locator("#host").screenshot({ path: path.join(shotDir, "req002-compact-dark-red.png") });
  const compactRedStats = await countColorsFromPng(bufCompactRed);

  await page.evaluate(() => {
    window._vCompact.patchAppearance({ theme: { rowLabelColor: "#0055ff" } });
  });
  await waitMs(350);
  const bufCompactBlue = await page.locator("#host").screenshot({ path: path.join(shotDir, "req002-compact-dark-blue.png") });
  const compactBlueStats = await countColorsFromPng(bufCompactBlue);
  await page.evaluate(() => window._vCompact.destroy());

  // Default (omitted showRowLabels)
  const defaultRailCount = await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const host = document.getElementById("host");
    host.innerHTML = "";
    const vDefault = createSceneViewer(window._testDoc, {
      profile: "balanced", renderProfile: "quality",
      theme: { background: "#ffffff" },
    });
    await vDefault.mount(host);
    vDefault.fit({ padding: 60 });
    const count = vDefault.projectRowRail().length;
    vDefault.destroy();
    return count;
  });

  assert.equal(hiddenChecks.docUnmutated, true, "VenueDocument must not be mutated");
  assert.ok(redStats.red > 20, `Expected red row labels, got ${redStats.red}`);
  assert.equal(blueStats.red, 0, `Expected 0 stale red pixels after patchAppearance, got ${blueStats.red}`);
  assert.ok(blueStats.blue > 20, `Expected blue row labels after patchAppearance, got ${blueStats.blue}`);
  assert.equal(hiddenStats.red, 0, `Expected 0 red pixels when showRowLabels=false, got ${hiddenStats.red}`);
  assert.equal(hiddenChecks.railCount, 5, "projectRowRail must still work when showRowLabels=false");
  assert.ok(hiddenChecks.hit, "seat picking must still work when showRowLabels=false");
  assert.ok(compactRedStats.red > 10, `Compact red pixels expected >10, got ${compactRedStats.red}`);
  assert.equal(compactBlueStats.red, 0, `Compact stale red pixels must be 0 after switch, got ${compactBlueStats.red}`);
  assert.ok(compactBlueStats.blue > 10, `Compact blue pixels expected >10 after switch, got ${compactBlueStats.blue}`);

  report.req001 = {
    pass: true,
    redWhenShown: redStats.red,
    redWhenHidden: hiddenStats.red,
    railWhenHiddenCount: hiddenChecks.railCount,
    hitWhenHidden: hiddenChecks.hit,
    defaultRailCount,
    docUnmutated: hiddenChecks.docUnmutated,
  };
  report.req002 = {
    pass: true,
    vectorRedBefore: redStats.red,
    vectorRedAfterBlue: blueStats.red,
    vectorBlueAfterSwitch: blueStats.blue,
    compactRedBefore: compactRedStats.red,
    compactRedAfterBlue: compactBlueStats.red,
    compactBlueAfterSwitch: compactBlueStats.blue,
  };
  console.log("PASS REQ-001:", JSON.stringify(report.req001));
  console.log("PASS REQ-002:", JSON.stringify(report.req002));

  // ---- REQ-008: projectRowRail anchors, hitTest reverse check, offscreen, multi-floor, filter, perf ----
  const req008 = await page.evaluate(async () => {
    const { createSceneViewer } = await import("/profiles.js");
    const host = document.getElementById("host");
    const waitFrames = (n = 3) => new Promise(resolve => {
      let i = 0;
      const tick = () => (++i >= n ? resolve() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });

    // Multi-block, curved & rotated 32 deg, with aisle, multi-floor
    const d1 = window.makeRectDoc({ entityId: "sec-left", rows: 6, cols: 24, curve: 2.2, rotation: 32, aisleCol: 12, ox: -8, oz: 0 });
    const d2 = window.makeRectDoc({ entityId: "sec-right", rows: 6, cols: 16, curve: 0, rotation: 0, ox: 12, oz: 0 });
    const d3 = window.makeRectDoc({ entityId: "sec-f2", floorId: "f2", rows: 3, cols: 10, ox: 0, oz: 0 });
    const doc = {
      ...d1,
      floors: [
        { id: "f1", name: "1F", elevation: 0 },
        { id: "f2", name: "2F", elevation: 5 },
      ],
      entities: [...d1.entities, ...d2.entities, ...d3.entities],
      seats: [...d1.seats, ...d2.seats, ...d3.seats],
    };
    const seatById = new Map(doc.seats.map(s => [s.id, s]));

    host.innerHTML = "";
    const viewer = createSceneViewer(doc, {
      profile: "balanced", renderProfile: "quality",
      lod: { showRowLabels: true, seatLabelPolicy: "settle" },
    });
    await viewer.mount(host);
    viewer.fit({ padding: 20 });
    await waitFrames(4);

    // Zoom in and pan across so row centers go off-screen while edges stay visible
    viewer.scale(3.0);
    await waitFrames(3);

    const anchors = ["row-center", "viewport-left", "viewport-right", { screenX: 180 }];
    let totalChecks = 0;
    let exactRowHits = 0;
    const hitMisses = [];
    const panOffsets = [0, 120, -140, 220];

    for (const dx of panOffsets) {
      viewer.panBy(dx, 0);
      await waitFrames(3);
      for (const anchor of anchors) {
        const items = viewer.projectRowRail({ anchor, entityId: "sec-left" });
        for (const item of items) {
          if (anchor === "row-center") continue; // center may be off-screen intentionally
          if (item.screenX >= 0 && item.screenX <= 900 && item.screenY >= 0 && item.screenY <= 600) {
            totalChecks++;
            const hit = viewer.pick({ clientX: item.screenX, clientY: item.screenY });
            const seat = hit ? seatById.get(hit) : null;
            if (seat && seat.rowLabel === item.rowLabel && seat.entityId === "sec-left") {
              exactRowHits++;
            } else {
              hitMisses.push({ dx, anchor, rowLabel: item.rowLabel, x: item.screenX, y: item.screenY, hitRow: seat?.rowLabel });
            }
          }
        }
      }
    }

    // Filter + formatRowLabel (fit first so accessible seat r0-c0 is visible)
    viewer.fit({ padding: 20 });
    await waitFrames(3);
    const filtered = viewer.projectRowRail({
      anchor: "viewport-left",
      entityId: "sec-left",
      filter: s => s.accessible,
      formatRowLabel: s => `VIP-${s.rowLabel}`,
    });

    // All seats off-screen -> empty array
    viewer.moveCenter(9999, 9999);
    await waitFrames(3);
    const offscreenItems = viewer.projectRowRail({ anchor: "viewport-left" });

    // Multi-floor switch
    viewer.switchFloor("f2");
    viewer.fit({ padding: 40 });
    await waitFrames(3);
    const floor2Items = viewer.projectRowRail({ anchor: "viewport-left" });

    viewer.destroy();

    // Benchmark 10k and 60k projectRowRail (5 rounds median)
    const benchScale = async (seatCount) => {
      const cols = 100;
      const rows = Math.floor(seatCount / cols);
      const bDoc = window.makeRectDoc({ id: `bench-${seatCount}`, rows, cols, curve: 1.5, rotation: 15 });
      host.innerHTML = "";
      const bv = createSceneViewer(bDoc, { profile: "compact", lod: { showRowLabels: false } });
      await bv.mount(host);
      bv.fit({ padding: 10 });
      await waitFrames(3);
      const times = [];
      let count = 0;
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const out = bv.projectRowRail({ anchor: "viewport-left" });
        times.push(+(performance.now() - t0).toFixed(3));
        count = out.length;
      }
      bv.destroy();
      return { seatCount, rowsProjected: count, times };
    };

    const bench10k = await benchScale(10000);
    const bench60k = await benchScale(60000);

    return {
      totalChecks,
      exactRowHits,
      hitMissCount: hitMisses.length,
      hitMisses: hitMisses.slice(0, 5),
      filteredLabels: filtered.map(x => x.rowLabel),
      offscreenCount: offscreenItems.length,
      floor2Count: floor2Items.length,
      bench10k,
      bench60k,
    };
  });

  req008.bench10k.medianMs = median(req008.bench10k.times);
  req008.bench60k.medianMs = median(req008.bench60k.times);

  assert.ok(req008.totalChecks > 0, "Must perform at least 1 hitTest reverse check");
  assert.equal(req008.hitMissCount, 0, `HitTest misses: ${JSON.stringify(req008.hitMisses)}`);
  assert.deepEqual(req008.filteredLabels, ["VIP-A"]);
  assert.equal(req008.offscreenCount, 0, "Offscreen rows must return empty array");
  assert.equal(req008.floor2Count, 3, "Floor 2 should project 3 rows");

  report.req008 = { pass: true, ...req008 };
  console.log("PASS REQ-008:", JSON.stringify(report.req008));

  fs.writeFileSync(path.join(__dirname, "row-labels-results.json"), JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
