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

const bundledLayout = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: {
      entry: path.join(engineDist, "layout.js"),
      formats: ["es"],
    },
  },
});
const layoutCode = [bundledLayout].flat()[0].output.find(c => c.isEntry).code;

const bundledScene = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: {
      entry: path.join(engineDist, "scene.js"),
      formats: ["es"],
    },
  },
});
const sceneCode = [bundledScene].flat()[0].output.find(c => c.isEntry).code;

const bundledRoot = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: {
      entry: path.join(engineDist, "index.js"),
      formats: ["es"],
    },
  },
});
const rootCode = [bundledRoot].flat()[0].output.find(c => c.isEntry).code;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const results = { testedAt: new Date().toISOString(), sdkVersion: "0.42.0-rc.2", cases: {} };

async function setupRoutes(page) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/layout.js") return route.fulfill({ body: layoutCode, contentType: "text/javascript" });
    if (url.pathname === "/scene.js") return route.fulfill({ body: sceneCode, contentType: "text/javascript" });
    if (url.pathname === "/index.js") return route.fulfill({ body: rootCode, contentType: "text/javascript" });
    return route.fulfill({ body: "<!DOCTYPE html><html><head><meta charset='utf-8'></head><body>BUG-002 Test</body></html>", contentType: "text/html" });
  });
}

try {
  // 1. Non-HTTPS LAN IP HTTP context (isSecureContext = false)
  {
    const page = await browser.newPage();
    await setupRoutes(page);
    await page.goto("http://192.168.0.101:5180/");
    const res = await page.evaluate(async () => {
      const uuidBefore = typeof globalThis.crypto?.randomUUID;
      const getRandomBefore = typeof globalThis.crypto?.getRandomValues;
      const secure = globalThis.isSecureContext;
      const layout = await import("/layout.js");
      const { block, splitGrid, seatId, seats, resetSeatIds } = layout;

      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      const ids = new Set();
      const seatIdSet = new Set();
      let splitStableCount = 0;
      let badUuidCount = 0;

      // 500 blocks (rows + table) -> 1000+ unique IDs & namespaces
      for (let i = 0; i < 500; i++) {
        const kind = i % 5 === 0 ? "table" : "rows";
        const b = block(kind, `B-${i}`, i * 20, 0, "main", kind === "table" ? { cols: 8, w: 60, h: 60 } : { rows: 2, cols: 4 });
        if (!uuidRe.test(b.id) || !uuidRe.test(b.seatNamespace)) badUuidCount++;
        ids.add(b.id);
        ids.add(b.seatNamespace);
        for (const s of seats(b)) seatIdSet.add(s.id);

        if (kind === "rows") {
          const origRight = seatId(b, "0-2");
          const pair = splitGrid(b, 2);
          const afterRight = seatId(pair[1], "0-0");
          if (origRight === afterRight) splitStableCount++;
          else throw new Error(`Split seat mismatch: ${origRight} !== ${afterRight}`);
          if (!uuidRe.test(pair[1].id)) badUuidCount++;
          ids.add(pair[1].id);
        }
      }

      // Round table, long/rect table, stage, facilities
      const roundTable = block("table", "圆桌1", 100, 100, "vip", { cols: 10, w: 90, h: 90 });
      const rectTable = block("table", "长桌1", 250, 100, "vip", { tableShape: "rect", cols: 8, w: 140, h: 50 });
      const stage = block("stage", "主舞台", 0, -200, "main", { w: 400, h: 120 });
      const rectCopy = structuredClone(rectTable);
      resetSeatIds(rectCopy);
      const copyNamespaceDiffers = rectCopy.seatNamespace !== rectTable.seatNamespace;
      const copyOriginalSeatUnchanged = seats(rectTable)[0].id !== seats(rectCopy)[0].id;

      // Historical block without seatNamespace
      const legacy = { ...block("rows", "Legacy", 0, 0, "main", { rows: 2, cols: 4 }) };
      delete legacy.seatNamespace;
      const legacySeatId = seatId(legacy, "0-1");
      const legacyUsesBlockId = legacySeatId === `${legacy.id}/0-1`;

      // Round-trip JSON serialize/reload
      const serialized = JSON.stringify({ roundTable, rectTable, rectCopy, stage, legacy });
      const reloaded = JSON.parse(serialized);
      const reloadSeatMatch = seatId(reloaded.roundTable, "0-0") === seatId(roundTable, "0-0");

      const uuidAfter = typeof globalThis.crypto?.randomUUID;

      // Undo/redo & snapshot via scene.js
      const { createSceneSession, sceneSnapshot, serializeScene, restoreScene } = await import("/scene.js");
      const doc = {
        schemaVersion: 2,
        id: "bug002-test",
        name: "BUG-002 Non-HTTPS Test",
        coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
        floors: [{ id: "f1", name: "1F", elevation: 0 }],
        entities: [{
          id: stage.id,
          kind: "stage",
          name: "主舞台",
          floorId: "f1",
          position: { x: 0, y: 0, z: 0 },
          rotation: 0,
          width: 6,
          depth: 2,
          height: 0.4,
        }],
        seats: [],
      };
      const session = createSceneSession(sceneSnapshot(doc, 1));
      const snap1 = session.commit({
        documentId: "bug002-test",
        baseRevision: 1,
        edits: [{
          entityId: stage.id,
          floorId: "f1",
          position: { x: 5, y: 0, z: 3 },
          rotation: 15,
        }],
      });
      const restored = restoreScene(serializeScene(snap1));
      const undoSnap = session.undo(snap1.geometryRevision);
      const redoSnap = session.redo(undoSnap.geometryRevision);

      // Missing both randomUUID and getRandomValues
      let unavailableError = null;
      const origCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
      try {
        Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
        block("rows", "ShouldFail", 0, 0, "main", { rows: 1, cols: 2 });
      } catch (e) {
        unavailableError = String(e?.message ?? e);
      } finally {
        if (origCrypto) Object.defineProperty(globalThis, "crypto", origCrypto);
      }

      return {
        secure,
        uuidBefore,
        getRandomBefore,
        uuidAfter,
        cryptoNotMutated: uuidBefore === uuidAfter && uuidAfter === "undefined",
        uniqueIds: ids.size,
        uniqueSeatIds: seatIdSet.size,
        splitStableCount,
        badUuidCount,
        copyNamespaceDiffers,
        copyOriginalSeatUnchanged,
        legacyUsesBlockId,
        reloadSeatMatch,
        undoX: undoSnap.document.entities[0].position.x,
        redoX: redoSnap.document.entities[0].position.x,
        restoredX: restored.document.entities[0].position.x,
        unavailableError,
      };
    });

    assert.equal(res.secure, false);
    assert.equal(res.uuidBefore, "undefined");
    assert.equal(res.getRandomBefore, "function");
    assert.equal(res.cryptoNotMutated, true);
    assert.equal(res.badUuidCount, 0);
    assert.equal(res.uniqueIds, 1400); // 500 blocks + 500 namespaces + 400 split right blocks
    assert.equal(res.splitStableCount, 400);
    assert.equal(res.copyNamespaceDiffers, true);
    assert.equal(res.copyOriginalSeatUnchanged, true);
    assert.equal(res.legacyUsesBlockId, true);
    assert.equal(res.reloadSeatMatch, true);
    assert.equal(res.undoX, 0);
    assert.equal(res.redoX, 5);
    assert.equal(res.restoredX, 5);
    assert.equal(res.unavailableError, "Secure random source unavailable");
    results.cases.nonHttpsLan = { pass: true, ...res };
    console.log("PASS non-HTTPS LAN:", JSON.stringify(res));
    await page.close();
  }

  // 2. Secure localhost context (isSecureContext = true, native randomUUID path)
  {
    const page = await browser.newPage();
    await setupRoutes(page);
    await page.goto("http://localhost:5180/");
    const res = await page.evaluate(async () => {
      const { block } = await import("/layout.js");
      let nativeCalls = 0;
      const orig = crypto.randomUUID.bind(crypto);
      const patched = () => { nativeCalls++; return orig(); };
      const desc = Object.getOwnPropertyDescriptor(Crypto.prototype, "randomUUID");
      Object.defineProperty(crypto, "randomUUID", { value: patched, configurable: true });
      const b = block("rows", "Secure", 0, 0, "main", { rows: 2, cols: 4 });
      delete crypto.randomUUID;
      return {
        secure: isSecureContext,
        nativeRandomUUID: typeof crypto.randomUUID,
        nativeCalls,
        validId: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(b.id),
        validNs: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(b.seatNamespace),
      };
    });
    assert.equal(res.secure, true);
    assert.equal(res.nativeRandomUUID, "function");
    assert.equal(res.nativeCalls, 2); // id + seatNamespace
    assert.equal(res.validId, true);
    assert.equal(res.validNs, true);
    results.cases.secureLocalhost = { pass: true, ...res };
    console.log("PASS secure localhost:", JSON.stringify(res));
    await page.close();
  }

  // 3. Audit app direct randomUUID calls
  const appCallFiles = [];
  function scan(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(p);
      else if (/\.(ts|vue|js|mjs)$/.test(entry.name)) {
        const lines = fs.readFileSync(p, "utf8").split("\n");
        lines.forEach((line, idx) => {
          if (line.includes("crypto.randomUUID")) {
            appCallFiles.push({ file: path.relative(repoRoot, p), line: idx + 1, code: line.trim() });
          }
        });
      }
    }
  }
  scan(path.join(repoRoot, "apps/admin-web/src"));
  scan(path.join(repoRoot, "apps/h5-web/src"));
  results.appDirectRandomUuidCount = appCallFiles.length;
  results.appDirectRandomUuidFiles = [...new Set(appCallFiles.map(x => x.file))];
  results.appDirectRandomUuidCalls = appCallFiles;
  console.log(`APP AUDIT: ${appCallFiles.length} direct crypto.randomUUID calls in ${results.appDirectRandomUuidFiles.length} files`);

  fs.writeFileSync(path.join(__dirname, "bug002-results.json"), JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
