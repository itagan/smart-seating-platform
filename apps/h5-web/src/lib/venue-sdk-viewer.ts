import {
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
} from '@itagan/venue-engine';
import type { EntityKind } from '@itagan/venue-engine/scene';
import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import {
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

/**
 * 将 H5 查座端米制场景与投影席位直出为 v2 VenueDocument 与四态 SeatVisualState 表。
 * 背景房间与空间特征边界显式标记 spatial.pickable = false；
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

  doc.entities.push({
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
    doc.entities.push({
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
 * 为 H5 2D 视图按 x-* 设备语义差异化绘制轮廓与特征符号。
 * 返回 true 表示已接管绘制，其余实体继续走 SDK 默认渲染。
 */
export function drawH5EquipmentEntity(ctx: EntityRenderContext): boolean {
  const { entity, width: w, height: h, graphics: g } = ctx;
  const hw = w / 2;
  const hh = h / 2;

  switch (entity.kind) {
    case 'x-screen': {
      g.rect(-hw, -hh, w, h)
        .fill({ color: '#0f172a', alpha: 0.92 })
        .stroke({ color: '#38bdf8', width: 2 });
      const inset = Math.min(3, w * 0.08, h * 0.25);
      g.rect(-hw + inset, -hh + inset, Math.max(2, w - inset * 2), Math.max(2, h - inset * 2))
        .fill({ color: '#1e3a8a', alpha: 0.65 });
      return true;
    }
    case 'x-podium': {
      g.roundRect(-hw, -hh, w, h, Math.min(6, w * 0.2, h * 0.2))
        .fill({ color: '#78350f', alpha: 0.9 })
        .stroke({ color: '#f59e0b', width: 1.5 });
      g.circle(0, 0, Math.max(2, Math.min(w, h) * 0.16))
        .fill({ color: '#fde68a', alpha: 0.95 });
      return true;
    }
    case 'x-av-desk': {
      g.roundRect(-hw, -hh, w, h, 3)
        .fill({ color: '#1e293b', alpha: 0.9 })
        .stroke({ color: '#94a3b8', width: 1.5 });
      const cols = Math.max(2, Math.min(4, Math.floor(w / 10)));
      const gap = w / (cols + 1);
      for (let i = 1; i <= cols; i++) {
        g.circle(-hw + gap * i, 0, Math.max(1.2, Math.min(w, h) * 0.1))
          .fill({ color: '#38bdf8', alpha: 0.85 });
      }
      return true;
    }
    case 'x-camera': {
      const r = Math.max(3, Math.min(hw, hh) * 0.8);
      g.circle(0, 0, r)
        .fill({ color: '#334155', alpha: 0.92 })
        .stroke({ color: '#cbd5e1', width: 1.5 });
      g.circle(0, 0, r * 0.45).fill({ color: '#0ea5e9', alpha: 0.9 });
      return true;
    }
    case 'x-light': {
      const r = Math.max(3, Math.min(hw, hh) * 0.75);
      g.circle(0, 0, r)
        .fill({ color: '#fef08a', alpha: 0.75 })
        .stroke({ color: '#eab308', width: 1.5 });
      return true;
    }
    case 'x-barrier': {
      g.rect(-hw, -hh, w, h)
        .fill({ color: '#475569', alpha: 0.82 })
        .stroke({ color: '#f97316', width: 1.5 });
      return true;
    }
    case 'x-reception': {
      g.roundRect(-hw, -hh, w, h, Math.min(6, h * 0.35))
        .fill({ color: '#0f766e', alpha: 0.88 })
        .stroke({ color: '#5eead4', width: 1.5 });
      return true;
    }
    default:
      return false;
  }
}

/**
 * 为 H5 移动端查座创建 Pixi Viewer：
 * 直接复用 venue-engine@a6b5b7b `preset: 'meeting'` 内置的显存预算（4MB/12MB/2MB）
 * 与默认 `onTexturePressure -> trimCaches()` 策略，并挂载 x-* 设备差异化绘制钩子。
 */
export function createCompactH5Viewer(
  doc: VenueDocument,
  options: PixiViewerOptions = {},
) {
  return createSceneViewer(doc, {
    preset: 'meeting',
    ...options,
    renderHooks: {
      drawEntity: drawH5EquipmentEntity,
      ...options.renderHooks,
    },
  });
}
