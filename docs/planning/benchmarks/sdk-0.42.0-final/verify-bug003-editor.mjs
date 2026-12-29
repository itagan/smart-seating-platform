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

// Bundle editor entry from installed npm @itagan/venue-engine@0.42.0
const res = await build({
  configFile: false,
  logLevel: "error",
  resolve: {
    alias: [
      { find: /^@itagan\/venue-engine\/editor$/, replacement: path.join(engineDist, "editor.js") },
      { find: /^@itagan\/venue-engine\/layout$/, replacement: path.join(engineDist, "layout.js") },
      { find: /^@itagan\/venue-engine\/profiles$/, replacement: path.join(engineDist, "profiles.js") },
    ],
  },
  build: {
    write: false,
    lib: { entry: path.join(engineDist, "editor.js"), formats: ["es"] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const editorCode = [res].flat()[0].output.find(c => c.isEntry).code;

const layoutRes = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: { entry: path.join(engineDist, "layout.js"), formats: ["es"] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const layoutCode = [layoutRes].flat()[0].output.find(c => c.isEntry).code;

function countColorsFromPng(pngBuf) {
  // Use browser canvas inside Playwright for reliable RGBA extraction
  return pngBuf;
}

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const report = {
  testedAt: new Date().toISOString(),
  sdkVersion: "0.42.0",
  cases: {},
};

try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push(e.message));

  await page.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.pathname === "/editor.js") return route.fulfill({ body: editorCode, contentType: "text/javascript" });
    if (u.pathname === "/layout.js") return route.fulfill({ body: layoutCode, contentType: "text/javascript" });
    return route.fulfill({
      body: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        html,body{margin:0;padding:0;background:#ffffff}
        #host{width:400px;height:360px;position:relative}
      </style></head><body><div id="host"></div></body></html>`,
      contentType: "text/html",
    });
  });

  await page.goto("http://127.0.0.1:5196/");

  const waitFrames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));

  const countPixels = async (locator) => {
    const buf = await locator.screenshot({ type: "png" });
    const b64 = buf.toString("base64");
    const counts = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let red = 0, blue = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r > 180 && g < 90 && b < 90) red++;
        else if (b > 170 && r < 90 && g < 140) blue++;
      }
      return { red, blue, w: c.width, h: c.height };
    }, b64);
    return { counts, buf };
  };

  // Setup helper to mount editor
  await page.evaluate(async () => {
    const { VenueEditor } = await import("/editor.js");
    const { block } = await import("/layout.js");
    window.__VenueEditor = VenueEditor;
    window.__block = block;

    window.makeBasicPlan = () => {
      const b = block("rows", "A区", 0, 0, "vip", { rows: 3, cols: 5 });
      return {
        id: "bug003-basic",
        name: "BUG-003 Basic 3x5",
        version: 1,
        metersPerUnit: 0.025,
        areas: [{ id: "f1", name: "1F", elevation: 0, blocks: [b] }],
        bands: [{ id: "vip", name: "VIP", color: "#0055ff" }],
      };
    };

    window.makeComplexPlan = () => {
      const b1 = block("rows", "直排", -180, -80, "vip", { rows: 3, cols: 5 });
      const b2 = block("rows", "旋转排", 180, -60, "vip", { rows: 3, cols: 5, rotation: 25 });
      const b3 = block("rows", "镜像排", -180, 120, "vip", { rows: 3, cols: 5, mirrored: true });
      const b4 = block("rows", "弧形排", 140, 120, "vip", { rows: 3, cols: 6, layout: "arc", curve: 32 });
      const b5 = block("rows", "二楼排", 0, 0, "vip", { rows: 2, cols: 4 });
      return {
        id: "bug003-complex",
        name: "BUG-003 Complex",
        version: 1,
        metersPerUnit: 0.025,
        areas: [
          { id: "f1", name: "1F", elevation: 0, blocks: [b1, b2, b3, b4] },
          { id: "f2", name: "2F", elevation: 4, blocks: [b5] },
        ],
        bands: [{ id: "vip", name: "VIP", color: "#0055ff" }],
      };
    };

    window.mountEd = async (plan, showRowLabels) => {
      if (window.__ed) { window.__ed.destroy(); window.__ed = null; }
      const host = document.getElementById("host");
      host.innerHTML = "";
      const lod = showRowLabels === undefined ? {} : { showRowLabels };
      const ed = new VenueEditor({
        container: host,
        data: structuredClone(plan),
        theme: { rowLabelColor: "#ff0000" },
        lod,
      });
      await ed.ready;
      ed.fit();
      window.__ed = ed;
      return {
        seatCount: ed.stats.total,
        areas: ed.stats.areas,
        exported: ed.exportPlan(),
      };
    };
  });

  // 1. Basic 3x5: default, true, false
  const basicPlan = await page.evaluate(() => window.makeBasicPlan());
  for (const mode of ["default", true, false]) {
    const label = mode === "default" ? "default" : mode ? "true" : "false";
    const info = await page.evaluate(
      ([plan, m]) => window.mountEd(plan, m === "default" ? undefined : m),
      [basicPlan, mode],
    );
    await waitFrames();
    const { counts, buf } = await countPixels(page.locator("#host"));
    fs.writeFileSync(path.join(shotDir, `bug003-basic-${label}.png`), buf);
    report.cases[`basic_${label}`] = { ...counts, seatCount: info.seatCount };
    console.log(`basic_${label}:`, counts);
    if (mode === false) {
      assert.equal(counts.red, 0, `Expected 0 red row-label pixels when showRowLabels=false, got ${counts.red}`);
      assert.ok(counts.blue > 200, `Expected blue seats preserved, got ${counts.blue}`);
    } else {
      assert.ok(counts.red > 0, `Expected red row-label pixels when showRowLabels=${label}, got ${counts.red}`);
      assert.ok(counts.blue > 200, `Expected blue seats, got ${counts.blue}`);
    }
  }

  // 2. Verify plan / seatId / doc unmutated when showRowLabels=false
  const parityCheck = await page.evaluate(async () => {
    const plan = window.makeBasicPlan();
    const m1 = await window.mountEd(plan, true);
    const docTrue = window.__ed.exportDocument();
    const m2 = await window.mountEd(plan, false);
    const docFalse = window.__ed.exportDocument();
    const seatIdsTrue = docTrue.seats.map(s => s.id);
    const seatIdsFalse = docFalse.seats.map(s => s.id);
    return {
      planEqual: JSON.stringify(m1.exported) === JSON.stringify(m2.exported),
      seatIdsEqual: JSON.stringify(seatIdsTrue) === JSON.stringify(seatIdsFalse),
      seatCount: seatIdsTrue.length,
    };
  });
  assert.equal(parityCheck.planEqual, true, "Plan must not mutate when showRowLabels=false");
  assert.equal(parityCheck.seatIdsEqual, true, "seatIds must not mutate when showRowLabels=false");
  report.cases.planParity = parityCheck;
  console.log("planParity:", parityCheck);

  // 3. Complex venue: showRowLabels=false across pan/zoom, undo/redo, area switch, save & reload, selection
  const complexPlan = await page.evaluate(() => window.makeComplexPlan());
  await page.evaluate(p => window.mountEd(p, false), complexPlan);
  await waitFrames();
  const cFalseInit = (await countPixels(page.locator("#host"))).counts;
  fs.writeFileSync(path.join(shotDir, "bug003-complex-false.png"), (await countPixels(page.locator("#host"))).buf);
  assert.equal(cFalseInit.red, 0, `Complex initial false expected 0 red, got ${cFalseInit.red}`);

  // Zoom in
  await page.evaluate(() => window.__ed.scale(1.8));
  await waitFrames();
  const cZoom = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cZoom.red, 0, `Complex zoomed false expected 0 red, got ${cZoom.red}`);

  // Create fan section (new geometry) & undo/redo
  await page.evaluate(() => {
    window.__ed.createFanSection({ rows: 2, firstRowSeats: 5, angle: 60, x: 0, y: 260 });
  });
  await waitFrames();
  const cAfterCreate = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cAfterCreate.red, 0, `After createFanSection expected 0 red, got ${cAfterCreate.red}`);

  await page.evaluate(() => window.__ed.undo());
  await waitFrames();
  const cAfterUndo = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cAfterUndo.red, 0, `After undo expected 0 red, got ${cAfterUndo.red}`);

  await page.evaluate(() => window.__ed.redo());
  await waitFrames();
  const cAfterRedo = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cAfterRedo.red, 0, `After redo expected 0 red, got ${cAfterRedo.red}`);

  // Switch floor (area 1)
  await page.evaluate(() => { window.__ed.switchArea(1); window.__ed.fit(); });
  await waitFrames();
  const cFloor2 = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cFloor2.red, 0, `Floor 2 expected 0 red, got ${cFloor2.red}`);

  // Save & reload
  const saveReload = await page.evaluate(() => {
    const saved = window.__ed.exportPlan();
    const idsBefore = window.__ed.exportDocument().seats.map(s => s.id);
    window.__ed.load(JSON.parse(JSON.stringify(saved)));
    window.__ed.switchArea(0);
    window.__ed.fit();
    const idsAfter = window.__ed.exportDocument().seats.map(s => s.id);
    return { sameIds: JSON.stringify(idsBefore) === JSON.stringify(idsAfter), count: idsAfter.length };
  });
  await waitFrames();
  const cReload = (await countPixels(page.locator("#host"))).counts;
  assert.equal(cReload.red, 0, `After reload expected 0 red, got ${cReload.red}`);
  assert.equal(saveReload.sameIds, true, "Reloaded seat IDs must match");

  // Compare with complex showRowLabels=true to confirm row labels DO appear when enabled
  await page.evaluate(p => window.mountEd(p, true), complexPlan);
  await waitFrames();
  const { counts: cComplexTrue, buf: bufComplexTrue } = await countPixels(page.locator("#host"));
  fs.writeFileSync(path.join(shotDir, "bug003-complex-true.png"), bufComplexTrue);
  assert.ok(cComplexTrue.red > 0, `Complex true expected >0 red pixels, got ${cComplexTrue.red}`);

  report.cases.complex = {
    falseInit: cFalseInit,
    falseZoom: cZoom,
    falseAfterCreate: cAfterCreate,
    falseAfterUndo: cAfterUndo,
    falseAfterRedo: cAfterRedo,
    falseFloor2: cFloor2,
    falseReload: cReload,
    saveReload,
    trueInit: cComplexTrue,
  };
  report.pageErrors = pageErrors;
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);

  fs.writeFileSync(path.join(__dirname, "bug003-editor-results.json"), JSON.stringify(report, null, 2));
  console.log("BUG-003 VenueEditor verification PASSED!");
} finally {
  await browser.close();
}
