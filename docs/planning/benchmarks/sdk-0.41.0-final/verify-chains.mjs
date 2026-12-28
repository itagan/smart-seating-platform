import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const adminWebDir = fileURLToPath(new URL('../../../../apps/admin-web', import.meta.url));

function resolveEsm(pkgName, subpath = '.') {
  const pkgDir = resolve(adminWebDir, 'node_modules', pkgName);
  const pkgJson = JSON.parse(readFileSync(resolve(pkgDir, 'package.json'), 'utf8'));
  const exp = pkgJson.exports?.[subpath];
  const rel = typeof exp === 'string' ? exp : (exp?.import?.default ?? exp?.import ?? exp?.default);
  if (!rel) throw new Error(`Cannot resolve ${pkgName} ${subpath}`);
  return import(pathToFileURL(resolve(pkgDir, rel)).href);
}

const sceneMod = await resolveEsm('@itagan/venue-engine', './scene');
const interactionMod = await resolveEsm('@itagan/venue-engine', './interaction');
const coreMod = await resolveEsm('@itagan/venue-engine', './core');
const profilesMod = await resolveEsm('@itagan/venue-engine', './profiles');
const geometryMod = await resolveEsm('@itagan/venue-engine', './geometry');
const spaceMod = await resolveEsm('@itagan/venue-engine', './space');

const { createSceneSync, createVisualFeed } = sceneMod;
const { resolveEditorShortcut } = interactionMod;

const results = {
  timestamp: new Date().toISOString(),
  node: process.version,
  sdkVersion: require('../../../../apps/admin-web/node_modules/@itagan/venue-engine/package.json').version,
  seatingVersion: require('../../../../apps/admin-web/node_modules/@itagan/venue-seating/package.json').version,
  threeVersion: require('../../../../apps/admin-web/node_modules/@itagan/venue-three/package.json').version,
  checks: {},
};

function record(name, fn) {
  const t0 = performance.now();
  try {
    const detail = fn();
    results.checks[name] = { status: 'pass', ms: +(performance.now() - t0).toFixed(3), detail };
  } catch (err) {
    results.checks[name] = { status: 'fail', ms: +(performance.now() - t0).toFixed(3), error: err?.message || String(err) };
    throw err;
  }
}

// 1. Deleted legacy exports must NOT exist at runtime on npm 0.41.0.
record('deleted_legacy_exports_runtime', () => {
  assert.equal('editorCommand' in interactionMod, false, 'interaction.editorCommand should be deleted');
  assert.equal('editorCommand' in coreMod, false, 'core.editorCommand should be deleted');
  assert.equal('bounds' in coreMod, false, 'core.bounds should be deleted');
  assert.equal('bounds' in interactionMod, false, 'interaction.bounds should be deleted');
  assert.equal('createSceneSync' in profilesMod, false, 'profiles.createSceneSync should be deleted');
  assert.equal('bounds' in spaceMod, false, 'space.bounds should be deleted');
  assert.equal('Point' in geometryMod, false, 'geometry.Point should be deleted');
  assert.equal('Point' in spaceMod, false, 'space.Point should be deleted');
  assert.equal(typeof createSceneSync, 'function', 'scene.createSceneSync should exist');
  assert.equal(typeof resolveEditorShortcut, 'function', 'interaction.resolveEditorShortcut should exist');
  return {
    confirmedDeleted: [
      'interaction.editorCommand',
      'core.editorCommand',
      'core.bounds',
      'interaction.bounds',
      'profiles.createSceneSync',
      'space.bounds',
      'geometry.Point',
      'space.Point',
    ],
  };
});

// 2. resolveEditorShortcut checks
record('resolveEditorShortcut_semantics', () => {
  const mk = (overrides) => ({
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  });
  const del = resolveEditorShortcut(mk({ key: 'Delete', code: 'Delete' }));
  const bs = resolveEditorShortcut(mk({ key: 'Backspace', code: 'Backspace' }));
  const undo = resolveEditorShortcut(mk({ key: 'z', code: 'KeyZ', metaKey: true }));
  const redo = resolveEditorShortcut(mk({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true }));
  assert.equal(del, 'delete');
  assert.equal(bs, 'delete');
  assert.equal(undo, 'undo');
  assert.equal(redo, 'redo');
  return { del, bs, undo, redo };
});

const OCC = { colorKey: 'occupied', color: 0x3b82f6, alpha: 1, flags: 1 };
const LOCK = { colorKey: 'locked', color: 0xf59e0b, alpha: 1, flags: 2 };
const DIS = { colorKey: 'disabled', color: 0x9ca3af, alpha: 0.5, flags: 4 };
const MARKER_STAGE = { id: 'm-stage', label: '主舞台', anchor: { kind: 'world', x: 10, z: 2 } };
const OVERLAY_VIP = { text: 'VIP', color: '#ff5500' };

// 3. createVisualFeed: full, delta, stale, gap -> resync, cross-scope -> INVALID_ARGUMENT, recovery
record('visual_feed_consistency', () => {
  const store = new Map();
  const resyncEvents = [];
  const feed = createVisualFeed(
    'event-final-041',
    {
      setSeatStates(states) {
        store.clear();
        for (const [k, v] of states) store.set(k, v);
      },
      patchSeatStates(changes) {
        for (const [k, v] of changes) {
          if (v == null) store.delete(k);
          else store.set(k, v);
        }
      },
    },
    {
      onResync(scope, lastRevision, requiredSnapshotRevision) {
        resyncEvents.push({ scope, lastRevision, requiredSnapshotRevision });
      },
    }
  );

  const r1 = feed.push(
    {
      scope: 'event-final-041',
      revision: 1,
      changes: [
        ['s-1', OCC],
        ['s-2', LOCK],
      ],
    },
    true
  );
  assert.equal(r1, 'applied');
  assert.equal(store.size, 2);

  const r2 = feed.push({
    scope: 'event-final-041',
    revision: 2,
    changes: [['s-3', OCC]],
  });
  assert.equal(r2, 'applied');
  assert.equal(store.size, 3);

  // Stale revision
  const stale = feed.push({
    scope: 'event-final-041',
    revision: 2,
    changes: [['s-4', DIS]],
  });
  assert.equal(stale, 'stale');
  assert.equal(store.has('s-4'), false);

  // Gap revision triggers resync
  const gap = feed.push({
    scope: 'event-final-041',
    revision: 6,
    changes: [['s-4', OCC]],
  });
  assert.equal(gap, 'resync');
  assert.equal(resyncEvents.length, 1);

  // Cross-scope throws INVALID_ARGUMENT
  let crossCode = null;
  try {
    feed.push(
      {
        scope: 'other-event',
        revision: 1,
        changes: [],
      },
      true
    );
  } catch (err) {
    crossCode = err?.code || err?.message;
  }
  assert.equal(crossCode, 'INVALID_ARGUMENT');

  // Authoritative full recovers (revision >= requiredSnapshotRevision)
  const rec = feed.push(
    {
      scope: 'event-final-041',
      revision: resyncEvents[0].requiredSnapshotRevision,
      changes: [
        ['s-1', OCC],
        ['s-4', DIS],
      ],
    },
    true
  );
  assert.equal(rec, 'applied');
  assert.equal(store.size, 2);
  assert.equal(store.get('s-4').colorKey, 'disabled');
  return { r1, r2, stale, gap, crossCode, rec, resyncEvents };
});

// 4. SS-041-002: createSceneSync initial failure recovery (patch-only vs setSeatStates)
record('scene_sync_failure_recovery_semantics', () => {
  // 4a: patchSeatStates ONLY -> initial snapshot failure can be repaired by delta
  const patchOnlyStore = new Map();
  let failNextPatch = true;
  const syncPatchOnly = createSceneSync({
    patchSeatStates(changes) {
      if (failNextPatch) {
        failNextPatch = false;
        throw new Error('host transient error');
      }
      for (const [k, v] of changes) {
        if (v == null) patchOnlyStore.delete(k);
        else patchOnlyStore.set(k, v);
      }
    },
  });
  let patchOnlyInitErr = null;
  try {
    syncPatchOnly.seatStates.update(new Map([['s-1', OCC]]));
  } catch (e) {
    patchOnlyInitErr = e.message;
  }
  assert.equal(patchOnlyInitErr, 'host transient error');
  syncPatchOnly.seatStates.patch([['s-1', LOCK]]);
  assert.equal(patchOnlyStore.get('s-1').colorKey, 'locked');

  // 4b: WITH setSeatStates -> setSeatStates throws -> delta throws CONFLICT until full OR clear
  const fullStore = new Map();
  let failSet = true;
  const syncFull = createSceneSync({
    setSeatStates(states) {
      if (failSet) {
        failSet = false;
        throw new Error('full snapshot rejected');
      }
      fullStore.clear();
      for (const [k, v] of states) fullStore.set(k, v);
    },
    patchSeatStates(changes) {
      for (const [k, v] of changes) {
        if (v == null) fullStore.delete(k);
        else fullStore.set(k, v);
      }
    },
  });
  let initErr = null;
  try {
    syncFull.seatStates.update(new Map([['s-1', OCC]]));
  } catch (e) {
    initErr = e.message;
  }
  assert.equal(initErr, 'full snapshot rejected');

  let conflictCode = null;
  try {
    syncFull.seatStates.patch([['s-1', LOCK]]);
  } catch (e) {
    conflictCode = e?.code || e?.message;
  }
  assert.equal(conflictCode, 'CONFLICT');

  // Authoritative full recovers
  syncFull.seatStates.update(
    new Map([
      ['s-1', OCC],
      ['s-2', LOCK],
    ])
  );
  assert.equal(fullStore.size, 2);
  assert.equal(fullStore.get('s-1').colorKey, 'occupied');

  // Delta works again after recovery
  syncFull.seatStates.patch([['s-2', DIS]]);
  assert.equal(fullStore.get('s-2').colorKey, 'disabled');

  // Fail again on a fresh sync and recover via clear()
  const clearStore = new Map();
  let failClearSet = true;
  const syncClear = createSceneSync({
    setSeatStates(states) {
      if (failClearSet) {
        failClearSet = false;
        throw new Error('full snapshot rejected 2');
      }
      clearStore.clear();
      for (const [k, v] of states) clearStore.set(k, v);
    },
    patchSeatStates(changes) {
      for (const [k, v] of changes) {
        if (v == null) clearStore.delete(k);
        else clearStore.set(k, v);
      }
    },
  });
  try {
    syncClear.seatStates.update(new Map([['s-9', OCC]]));
  } catch {}
  let conflictAfterSecondFail = null;
  try {
    syncClear.seatStates.patch([['s-9', LOCK]]);
  } catch (e) {
    conflictAfterSecondFail = e?.code || e?.message;
  }
  assert.equal(conflictAfterSecondFail, 'CONFLICT');
  syncClear.seatStates.clear();
  syncClear.seatStates.patch([['s-9', OCC]]);
  assert.equal(clearStore.get('s-9').colorKey, 'occupied');

  return {
    patchOnlyRecoveredByDelta: true,
    fullTargetConflictCode: conflictCode,
    recoveredByFullSnapshot: true,
    conflictAfterSecondFail,
    recoveredByClear: true,
  };
});

// 5. Host mutates/clears received batch
record('scene_sync_host_batch_mutation_isolation', () => {
  const store = new Map();
  const sync = createSceneSync({
    setSeatStates(states) {
      store.clear();
      for (const [k, v] of states) store.set(k, v);
      // Host attempts to clear the received batch if mutable
      if (typeof states.clear === 'function') {
        try { states.clear(); } catch {}
      }
    },
    patchSeatStates(changes) {
      const arr = Array.isArray(changes) ? changes : [...changes];
      for (const [k, v] of arr) {
        if (v == null) store.delete(k);
        else store.set(k, v);
      }
      if (Array.isArray(changes)) changes.length = 0;
    },
  });
  sync.seatStates.update(new Map([['s-1', OCC], ['s-2', LOCK]]));
  assert.equal(sync.seatStates.size, 2);
  sync.seatStates.patch([['s-2', DIS]]);
  assert.equal(sync.seatStates.snapshot().get('s-1').colorKey, 'occupied');
  assert.equal(sync.seatStates.snapshot().get('s-2').colorKey, 'disabled');
  return { internalSnapshotIntact: true, sizeAfterPatch: sync.seatStates.size };
});

// 6. 2D -> 3D -> 2D roundtrip 25 times preserving overlays, markers, seat states
record('scene_sync_2d_3d_roundtrip_25x', () => {
  const makeTarget = (withOverlays) => {
    const state = { markers: new Map(), seats: new Map(), overlays: new Map() };
    const t = {
      state,
      patchMarkers(changes) {
        for (const [k, v] of changes) {
          if (v == null) state.markers.delete(k);
          else state.markers.set(k, v);
        }
      },
      setSeatStates(map) {
        state.seats.clear();
        for (const [k, v] of map) state.seats.set(k, v);
      },
      patchSeatStates(changes) {
        for (const [k, v] of changes) {
          if (v == null) state.seats.delete(k);
          else state.seats.set(k, v);
        }
      },
    };
    if (withOverlays) {
      t.setSeatOverlays = (map) => {
        state.overlays.clear();
        for (const [k, v] of map) state.overlays.set(k, v);
      };
      t.patchSeatOverlays = (changes) => {
        for (const [k, v] of changes) {
          if (v == null) state.overlays.delete(k);
          else state.overlays.set(k, v);
        }
      };
    }
    return t;
  };

  let carryMarkers = new Map([['m-stage', MARKER_STAGE]]);
  let carrySeats = new Map([
    ['floor1-A-1', OCC],
    ['floor2-R1-1', LOCK],
  ]);
  let carryOverlays = new Map([['floor1-A-1', OVERLAY_VIP]]);

  for (let i = 0; i < 25; i++) {
    const t2d = makeTarget(true);
    const s2d = createSceneSync(t2d);
    s2d.markers.update(carryMarkers);
    s2d.seatStates.update(carrySeats);
    s2d.seatOverlays.update(carryOverlays);
    assert.equal(t2d.state.markers.size, 1);
    assert.equal(t2d.state.seats.get('floor1-A-1').colorKey, 'occupied');
    assert.equal(t2d.state.seats.get('floor2-R1-1').colorKey, 'locked');
    assert.equal(t2d.state.overlays.size, 1);

    carryMarkers = s2d.markers.snapshot();
    carrySeats = s2d.seatStates.snapshot();
    carryOverlays = s2d.seatOverlays.snapshot();

    const t3d = makeTarget(false);
    const s3d = createSceneSync(t3d);
    assert.equal(s3d.seatOverlays, undefined, '3D target without overlay channel has undefined seatOverlays');
    s3d.markers.update(carryMarkers);
    s3d.seatStates.update(carrySeats);
    assert.equal(t3d.state.markers.size, 1);
    assert.equal(t3d.state.seats.get('floor1-A-1').colorKey, 'occupied');
    assert.equal(t3d.state.seats.get('floor2-R1-1').colorKey, 'locked');

    carryMarkers = s3d.markers.snapshot();
    carrySeats = s3d.seatStates.snapshot();
  }

  return { roundtrips: 25, overlaysPreserved: carryOverlays.size, markersPreserved: carryMarkers.size, seatsPreserved: carrySeats.size };
});

mkdirSync(new URL('./', import.meta.url), { recursive: true });
writeFileSync(new URL('./chains-final.json', import.meta.url), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
