import {
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
} from '@itagan/venue-engine';
import { migrateVenueDocument } from '@itagan/venue-engine/scene';
import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import {
  createSceneViewer,
} from '@itagan/venue-engine/profiles';
import type { VenueSceneDocument } from '../types/seating';
import type { ProjectedSeat } from './seating-projection';

type PixiViewerOptions = NonNullable<Parameters<typeof createSceneViewer>[1]>;

export const h5SeatColors = {
  available: '#0f9a78',
  assigned: '#2265dc',
  locked: '#b7790c',
  disabled: '#788492',
} as const;

const EQUIPMENT_KINDS = new Set([
  'STAGE',
  'SCREEN',
  'PODIUM',
  'AV_DESK',
  'CAMERA',
  'LIGHT',
  'BARRIER',
]);

/**
 * 将 H5 查座端米制场景与投影席位转为 v2 VenueDocument 与四态 SeatVisualState 表。
 * 背景房间与空间特征边界显式标记 spatial.pickable = false。
 */
export function buildH5VenueDocument(
  scene: VenueSceneDocument,
  seats: readonly ProjectedSeat[] = [],
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  const floorId = scene.room.roomId;
  const rawDoc: VenueDocument = {
    id: scene.sceneId,
    name: scene.room.name,
    schemaVersion: 1,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    presentation: {
      metersPerUnit: 0.025,
      palette: Object.entries({
        seat: h5SeatColors.available,
        ...h5SeatColors,
        room: '#99aabb',
        zone: '#7096ce',
        feature: '#b58750',
      }).map(([id, color]) => ({ id, color })),
    },
    room: {
      width: scene.room.width,
      depth: scene.room.depth,
      height: scene.room.height,
      origin: 'northwest-floor',
    },
    features: scene.features.map((f) => ({
      id: f.featureId,
      floorId,
      role:
        f.kind === 'ZONE'
          ? 'zone'
          : f.kind === 'ENTRANCE'
            ? 'entrance'
            : f.kind === 'EMERGENCY_EXIT'
              ? 'exit'
              : f.kind === 'CHANNEL'
                ? 'corridor'
                : 'boundary',
      name: f.name,
      position: { x: f.x, y: 0, z: f.z },
      rotation: 0,
      width: f.width,
      depth: f.depth,
    })),
    floors: [{ id: floorId, name: scene.room.name, elevation: 0 }],
    entities: [],
    seats: [],
  };

  rawDoc.entities.push({
    id: `room:${floorId}`,
    floorId,
    name: '',
    kind: 'boundary',
    styleId: 'room',
    position: { x: scene.room.width / 2, y: 0, z: scene.room.depth / 2 },
    width: scene.room.width,
    depth: scene.room.depth,
    height: 0,
    rotation: 0,
    spatial: { pickable: false },
  });

  for (const f of scene.features) {
    rawDoc.entities.push({
      id: f.featureId,
      floorId,
      name: f.name,
      kind: 'boundary',
      styleId: f.kind === 'ZONE' ? 'zone' : 'feature',
      position: { x: f.x, y: 0, z: f.z },
      width: f.width,
      depth: f.depth,
      height: 0,
      rotation: 0,
      spatial: { pickable: false },
    });
  }

  for (const e of scene.entities) {
    const isEquip = EQUIPMENT_KINDS.has(e.kind);
    const entity: VenueEntity = {
      id: e.entityId,
      floorId,
      name: e.name,
      kind: isEquip ? 'stage' : e.kind === 'THEATER' ? 'rows' : 'table',
      position: { x: e.x, y: 0, z: e.z },
      width: e.width,
      depth: e.depth,
      height: e.height,
      rotation: yawRadToClockwiseDeg(e.rotationY),
      appearance: {
        color: '#314d69',
        tableShape: e.kind === 'ROUND_TABLE' ? 'circle' : 'rect',
        objectType: e.kind,
      },
    };
    rawDoc.entities.push(entity);
  }

  const seatStates = new Map<string, SeatVisualState>();
  const entityRotation = new Map(
    scene.entities.map((e) => [e.entityId, yawRadToClockwiseDeg(e.rotationY)]),
  );

  for (const seat of seats) {
    rawDoc.seats.push({
      id: seat.seatId,
      entityId: seat.entityId,
      floorId,
      position: { x: seat.x, y: 0, z: seat.z },
      rotation: entityRotation.get(seat.entityId) ?? 0,
      rowLabel: '',
      seatLabel: seat.code,
      styleId: 'seat',
      accessible: false,
      companion: false,
      aisleBefore: false,
    });
    const colorKey =
      seat.status === 'occupied' ? 'assigned' : seat.status;
    seatStates.set(seat.seatId, { colorKey });
  }

  return {
    document: migrateVenueDocument(rawDoc),
    seatStates,
  };
}

/**
 * 为 H5 移动端查座创建 Pixi Viewer：默认使用 auto（跟随设备 DPR 与抗锯齿），
 * 同时保留显存水位告警与缓存裁剪；低端设备可显式传入 renderProfile: 'compact'。
 */
export function createCompactH5Viewer(
  rawDoc: VenueDocument,
  options: PixiViewerOptions = {},
) {
  const { onTexturePressure, ...rest } = options;
  const doc = migrateVenueDocument(rawDoc);
  const viewer = createSceneViewer(doc, {
    preset: 'meeting',
    ...rest,
    cacheBudget: {
      overviewBytes: 4 * 1024 ** 2,
      rowBytes: 12 * 1024 ** 2,
      stampBytes: 2 * 1024 ** 2,
      ...rest.config?.cacheBudget,
      ...rest.cacheBudget,
    },
    onTexturePressure(bytes) {
      viewer.trimCaches();
      onTexturePressure?.(bytes);
    },
  });
  return viewer;
}
