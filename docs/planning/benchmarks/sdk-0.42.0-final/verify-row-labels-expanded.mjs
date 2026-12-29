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
    lib: { entry: path.join(engineDist, "profiles.js"), formats: ["es"] },
    rollupOptions: { external: [], output: { inlineDynamicImports: true } },
  },
});
const profilesCode = [htmlBundle].flat()[0].output.find(c => c.isEntry).code;

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const results = { testedAt: new Date().toISOString(), sdkVersion: "0.42.0", scenarios: [] };

try {
  for (const cfg of [
    { name: "portrait-dpr1", width: 390, height: 844, dpr: 1 },
    { name: "portrait-dpr2", width: 390, height: 844, dpr: 2 },
    { name: "portrait-dpr3", width: 390, height: 844, dpr: 3 },
    { name: "landscape-dpr2", width: 844, height: 390, dpr: 2 },
  ]) {
    const page = await browser.newPage({ viewport: { width: cfg.width, height: cfg.height }, deviceScaleFactor: cfg.dpr });
    await page.route("**/*", route => {
      const u = new URL(route.request().url());
      if (u.pathname === "/profiles.js") return route.fulfill({ body: profilesCode, contentType: "text/javascript" });
      return route.fulfill({
        body: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}#host{width:${cfg.width}px;height:${cfg.height}px}</style></head><body><div id="host"></div></body></html>`,
        contentType: "text/html",
      });
    });
    await page.goto("http://127.0.0.1:5195/");

    const res = await page.evaluate(async (view) => {
      const { createSceneViewer } = await import("/profiles.js");
      // Symmetric left/right blocks + horizontal aisle + same row labels across zones
      const seats = [];
      const addBlock = (entityId, ox, oz, mirrored = false, rotation = 0) => {
        const rad = rotation * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        for (let r = 0; r < 6; r++) {
          const rowLabel = String.fromCharCode(65 + r);
          const extraZ = r >= 3 ? 1.4 : 0; // horizontal aisle
          for (let c = 0; c < 10; c++) {
            let lx = (c - 4.5) * 0.6;
            if (mirrored) lx = -lx;
            const t = (c / 9) * 2 - 1;
            const lz = (r - 2.5) * 0.9 + extraZ + 1.8 * (t * t - 1);
            seats.push({
              id: `${entityId}-r${r}-c${c}`,
              entityId,
              floorId: "f1",
              position: { x: ox + lx * cos - lz * sin, y: 0, z: oz + lx * sin + lz * cos },
              rotation: rotation + t * 14,
              rowLabel,
              seatLabel: String(c + 1),
              accessible: false,
              companion: false,
              aisleBefore: c === 5,
              rowIndex: r,
              columnIndex: c,
            });
          }
        }
      };
      addBlock("left-blk", -4.5, 0, false, 18);
      addBlock("right-blk", 4.5, 0, true, -18);

      const doc = {
        schemaVersion: 2,
        id: "expanded-rail-doc",
        name: "Expanded Rail Test",
        coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
        floors: [{ id: "f1", name: "1F", elevation: 0 }],
        entities: [
          { id: "left-blk", floorId: "f1", kind: "rows", name: "Left", position: { x: -4.5, y: 0, z: 0 }, rotation: 18, width: 7, depth: 7, height: 0.9 },
          { id: "right-blk", floorId: "f1", kind: "rows", name: "Right", position: { x: 4.5, y: 0, z: 0 }, rotation: -18, width: 7, depth: 7, height: 0.9 },
        ],
        seats,
      };

      const host = document.getElementById("host");
      const viewer = createSceneViewer(doc, { profile: "balanced", renderProfile: "quality" });
      await viewer.mount(host);
      viewer.fit();
      viewer.scale(2.2);

      let checks = 0, hits = 0, overlaps = 0;
      const dxs = [0, 80, -80, 160, -160];
      const times = [];
      const seatById = new Map(seats.map(s => [s.id, s]));
      for (const dx of dxs) {
        viewer.panBy(dx, 0);
        const t0 = performance.now();
        const rail = viewer.projectRowRail({ anchor: "viewport-left", minHeight: 14 });
        times.push(+(performance.now() - t0).toFixed(3));
        const sorted = [...rail].sort((a, b) => a.screenY - b.screenY);
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i].screenY - sorted[i - 1].screenY < 14) overlaps++;
        }
        for (const item of rail) {
          if (item.screenX >= 0 && item.screenX <= view.width && item.screenY >= 0 && item.screenY <= view.height) {
            checks++;
            const hit = viewer.pick({ clientX: item.screenX, clientY: item.screenY });
            const seat = hit ? seatById.get(hit) : null;
            if (seat && seat.rowLabel === item.rowLabel) hits++;
          }
        }
        viewer.panBy(-dx, 0);
      }

      // Custom screenX check
      const customRail = viewer.projectRowRail({ anchor: { screenX: Math.round(view.width * 0.5) }, minHeight: 14 });
      viewer.destroy();
      const s = [...times].sort((a, b) => a - b);
      return {
        checks,
        hits,
        overlaps,
        customRailCount: customRail.length,
        medianProjectionMs: s[Math.floor(s.length / 2)],
        times,
      };
    }, cfg);

    results.scenarios.push({ ...cfg, ...res });
    console.log(cfg.name, res);
    await page.close();
  }

  fs.writeFileSync(path.join(__dirname, "row-labels-expanded-results.json"), JSON.stringify(results, null, 2));
  console.log("Expanded REQ-008 verification DONE!");
} finally {
  await browser.close();
}
