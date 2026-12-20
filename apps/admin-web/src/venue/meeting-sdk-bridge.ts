import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import {
  migrateVenueDocument,
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
} from '@itagan/venue-engine/scene';
import type { VenueView } from './venue-view-projection';

export const VENUE_SDK_COLORS = {
  available: '#0f9a78',
  assigned: '#2265dc',
  locked: '#b7790c',
  disabled: '#788492',
  room: '#99aabb',
  zone: '#7096ce',
  feature: '#b58750',
} as const;

const EQUIPMENT_LABELS = new Set([
  '舞台',
  '大屏',
  '讲台',
  '音控台',
  '摄像机位',
  '签到台',
]);

export type SeatStatusSets = {
  occupiedSeats?: readonly string[];
  disabledSeats?: readonly string[];
  lockedSeats?: readonly string[];
};

/**
 * 将工作台投影 VenueView 转为 v2 VenueDocument 与动态席位四态表。
 * - 背景房间与空间特征边界显式标记 spatial.pickable = false；
 * - tableShape 使用英文枚举 'circle' / 'rect'；
 * - 隐藏/移除中的实体不会进入 SDK 文档。
 */
export function viewToVenueDocument(
  view: VenueView,
  status: SeatStatusSets = {},
  contextKey = 'venue',
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  const floorId = `${contextKey}:floor`;
  const occupied = new Set(status.occupiedSeats ?? []);
  const disabled = new Set(status.disabledSeats ?? []);
  const locked = new Set(status.lockedSeats ?? []);

  const rawDoc: VenueDocument = {
    id: contextKey,
    name: view.room.name,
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
        seat: VENUE_SDK_COLORS.available,
        ...VENUE_SDK_COLORS,
      }).map(([id, color]) => ({ id, color })),
    },
    room: {
      width: view.room.width,
      depth: view.room.depth,
      height: view.room.height,
      origin: 'northwest-floor',
    },
    floors: [{ id: floorId, name: view.room.name, elevation: 0 }],
    entities: [],
    seats: [],
  };

  rawDoc.entities.push({
    id: `room:${floorId}`,
    floorId,
    name: '',
    kind: 'boundary',
    styleId: 'room',
    position: { x: view.room.width / 2, y: 0, z: view.room.depth / 2 },
    width: view.room.width,
    depth: view.room.depth,
    height: 0,
    rotation: 0,
    spatial: { pickable: false },
  });

  for (const f of view.features) {
    if (f.muted || f.removing) continue;
    rawDoc.entities.push({
      id: f.businessId ?? f.renderKey,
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

  const seatStates = new Map<string, SeatVisualState>();

  for (const item of view.objects) {
    if (item.muted || item.removing || !item.entity) continue;
    const e = item.entity;
    const id = item.businessId ?? item.entityId;
    const rotation = yawRadToClockwiseDeg(e.rotationY);
    const isEquip = EQUIPMENT_LABELS.has(e.kind);
    const entity: VenueEntity = {
      id,
      floorId,
      name: e.name,
      kind: isEquip ? 'stage' : e.kind === '剧院式' ? 'rows' : 'table',
      position: { x: e.x, y: 0, z: e.z },
      width: e.width,
      depth: e.depth,
      height: e.height,
      rotation,
      appearance: {
        color: '#314d69',
        tableShape: e.kind === '圆桌' ? 'circle' : 'rect',
        objectType: e.kind,
      },
    };
    rawDoc.entities.push(entity);

    const cos = Math.cos(e.rotationY);
    const sin = Math.sin(e.rotationY);
    for (const seat of e.seats) {
      rawDoc.seats.push({
        id: seat.seatId,
        entityId: id,
        floorId,
        position: {
          x: e.x + cos * seat.x + sin * seat.z,
          y: 0,
          z: e.z - sin * seat.x + cos * seat.z,
        },
        rotation,
        rowLabel: '',
        seatLabel: seat.code ?? seat.slot ?? '',
        styleId: 'seat',
        accessible: false,
        companion: false,
        aisleBefore: false,
      });
      const colorKey = disabled.has(seat.seatId)
        ? 'disabled'
        : locked.has(seat.seatId) || seat.locked
          ? 'locked'
          : occupied.has(seat.seatId)
            ? 'assigned'
            : 'available';
      seatStates.set(seat.seatId, { colorKey });
    }
  }

  return {
    document: migrateVenueDocument(rawDoc),
    seatStates,
  };
}
