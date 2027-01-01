import { equipmentKinds } from '../../../shared/meeting-equipment';
import { equipmentSpecs } from '../../../shared/meeting-equipment';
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
  available: '#e2e8f0',
  assigned: '#10b981',
  vip: '#3b82f6',
  locked: '#f59e0b',
  disabled: '#64748b',
} as const;

const EQUIPMENT_KIND_MAP: Record<string, EntityKind> = equipmentKinds;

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
      /* 无损透传 REQ-020 可选多边形轮廓、样式、标签显隐与锁定状态，缺省时不写入额外键。 */
      ...(f.outline ? { outline: f.outline.map((p) => ({ x: p.x, y: p.y, z: p.z })) } : {}),
      ...(f.style ? { style: { ...f.style } } : {}),
      ...(typeof f.showLabel === 'boolean' ? { showLabel: f.showLabel } : {}),
      ...(typeof f.locked === 'boolean' ? { locked: f.locked } : {}),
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
      anchorId: seat.anchorId,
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
      ...(seat.disabled ? { disabled: true } : {}),
    });
    const isVip =
      seat.status === 'occupied' &&
      Boolean(seat.person?.vipLevel && seat.person.vipLevel !== 'NORMAL' && seat.person.vipLevel !== 'STANDARD');
    const colorKey = isVip
      ? 'vip'
      : seat.status === 'occupied'
        ? 'assigned'
        : seat.status;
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
export const h5EntityRegistry = createEntityRegistry(equipmentSpecs);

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
