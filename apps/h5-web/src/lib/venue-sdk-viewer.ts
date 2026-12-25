import {
  type EntityKind,
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
  type VenueSpatialFeature,
} from '@itagan/venue-engine';
import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import {
  createEntityRegistry,
  createSceneViewer,
} from '@itagan/venue-engine/profiles';
import type { EntityRenderContext } from '@itagan/venue-engine/viewer';
import type { VenueSceneDocument } from '../types/seating';
import type { ProjectedSeat } from './seating-projection';

type PixiViewerOptions = NonNullable<Parameters<typeof createSceneViewer>[1]>;

export const h5SeatColors = {
  available: '#0f9a78',
  assigned: '#2265dc',
  locked: '#b7790c',
  disabled: '#788492',
} as const;

const EQUIPMENT_KIND_MAP: Record<string, EntityKind> = {
  STAGE: 'stage',
  SCREEN: 'x-screen',
  PODIUM: 'x-podium',
  AV_DESK: 'x-av-desk',
  CAMERA: 'x-camera',
  LIGHT: 'x-light',
  BARRIER: 'x-barrier',
};

const FEATURE_ROLE_MAP: Record<string, VenueSpatialFeature['role']> = {
  ZONE: 'zone',
  ENTRANCE: 'entrance',
  EMERGENCY_EXIT: 'exit',
  CHANNEL: 'corridor',
  COLUMN: 'obstacle',
  NO_PLACEMENT: 'obstacle',
};

/**
 * 将 H5 查座端米制场景与投影席位直出为 v2 VenueDocument 与四态 SeatVisualState 表。
 * 房间外框与空间特征原生写入 `doc.room` 与 `doc.features`；
 * 非舞台设备使用 x-* 语义类型并结构化写入 extension.fields。
 */
export function buildH5VenueDocument(
  scene: VenueSceneDocument,
  seats: readonly ProjectedSeat[] = [],
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  const floorId = scene.room.roomId;
  const doc: VenueDocument = {
    id: scene.sceneId,
    name: scene.room.name,
    schemaVersion: 2,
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
      role: FEATURE_ROLE_MAP[f.kind] ?? 'boundary',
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

  for (const e of scene.entities) {
    const mappedEquip = EQUIPMENT_KIND_MAP[e.kind];
    const kind: EntityKind =
      mappedEquip ?? (e.kind === 'THEATER' ? 'rows' : 'table');
    const isCustomEquip = kind.startsWith('x-');
    const entity: VenueEntity = {
      id: e.entityId,
      floorId,
      name: e.name,
      kind,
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
      ...(isCustomEquip
        ? {
            extension: {
              type: 'meeting-equipment',
              version: 1,
              fields: {
                objectType: e.kind,
                locked: e.locked,
                dimensions: {
                  width: e.width,
                  depth: e.depth,
                  height: e.height,
                },
              },
            },
          }
        : {}),
    };
    doc.entities.push(entity);
  }

  const seatStates = new Map<string, SeatVisualState>();
  const entityRotation = new Map(
    scene.entities.map((e) => [e.entityId, yawRadToClockwiseDeg(e.rotationY)]),
  );

  for (const seat of seats) {
    doc.seats.push({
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
    document: doc,
    seatStates,
  };
}

/**
 * 基于 SDK `createEntityRegistry` 的 H5 端 x-* 自定义设备注册表。
 */
export const h5EntityRegistry = createEntityRegistry({
  'x-screen': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
      g.rect(-hw, -hh, w, h)
        .fill({ color: '#0f172a', alpha: 0.92 })
        .stroke({ color: '#38bdf8', width: 2 });
      const inset = Math.min(3, w * 0.08, h * 0.25);
      g.rect(
        -hw + inset,
        -hh + inset,
        Math.max(2, w - inset * 2),
        Math.max(2, h - inset * 2),
      ).fill({ color: '#1e3a8a', alpha: 0.65 });
      return true;
    },
  },
  'x-podium': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
      g.roundRect(-hw, -hh, w, h, Math.min(6, w * 0.2, h * 0.2))
        .fill({ color: '#78350f', alpha: 0.9 })
        .stroke({ color: '#f59e0b', width: 1.5 });
      g.circle(0, 0, Math.max(2, Math.min(w, h) * 0.16)).fill({
        color: '#fde68a',
        alpha: 0.95,
      });
      return true;
    },
  },
  'x-av-desk': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
      g.roundRect(-hw, -hh, w, h, 3)
        .fill({ color: '#1e293b', alpha: 0.9 })
        .stroke({ color: '#94a3b8', width: 1.5 });
      const cols = Math.max(2, Math.min(4, Math.floor(w / 10)));
      const gap = w / (cols + 1);
      for (let i = 1; i <= cols; i++) {
        g.circle(-hw + gap * i, 0, Math.max(1.2, Math.min(w, h) * 0.1)).fill({
          color: '#38bdf8',
          alpha: 0.85,
        });
      }
      return true;
    },
  },
  'x-camera': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const r = Math.max(3, Math.min(w / 2, h / 2) * 0.8);
      g.circle(0, 0, r)
        .fill({ color: '#334155', alpha: 0.92 })
        .stroke({ color: '#cbd5e1', width: 1.5 });
      g.circle(0, 0, r * 0.45).fill({ color: '#0ea5e9', alpha: 0.9 });
      return true;
    },
  },
  'x-light': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const r = Math.max(3, Math.min(w / 2, h / 2) * 0.75);
      g.circle(0, 0, r)
        .fill({ color: '#fef08a', alpha: 0.75 })
        .stroke({ color: '#eab308', width: 1.5 });
      return true;
    },
  },
  'x-barrier': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      g.rect(-w / 2, -h / 2, w, h)
        .fill({ color: '#475569', alpha: 0.82 })
        .stroke({ color: '#f97316', width: 1.5 });
      return true;
    },
  },
  'x-reception': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      g.roundRect(-w / 2, -h / 2, w, h, Math.min(6, h * 0.35))
        .fill({ color: '#0f766e', alpha: 0.88 })
        .stroke({ color: '#5eead4', width: 1.5 });
      return true;
    },
  },
});

/** 兼容直接调用：委托至声明式 `h5EntityRegistry`。 */
export function drawH5EquipmentEntity(ctx: EntityRenderContext): boolean {
  return h5EntityRegistry.get(ctx.entity.kind)?.draw2D?.(ctx) === true;
}

/**
 * 为 H5 移动端查座创建 Pixi Viewer：
 * 直接复用 venue-engine `profile: 'compact'` 内置的显存预算（4MB/12MB/2MB）
 * 与默认 `onTexturePressure -> trimCaches()` 策略，并直传 `entityRegistry`。
 */
export function createCompactH5Viewer(
  doc: VenueDocument,
  options: PixiViewerOptions = {},
) {
  return createSceneViewer(doc, {
    profile: 'compact',
    entityRegistry: h5EntityRegistry,
    ...options,
  });
}
