import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import {
  type EntityKind,
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
  type VenueSpatialFeature,
} from '@itagan/venue-engine';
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

const EQUIPMENT_KIND_MAP: Record<string, EntityKind> = {
  舞台: 'stage',
  大屏: 'x-screen',
  讲台: 'x-podium',
  音控台: 'x-av-desk',
  摄像机位: 'x-camera',
  签到台: 'x-reception',
};

const FEATURE_ROLE_MAP: Record<string, VenueSpatialFeature['role']> = {
  ZONE: 'zone',
  ENTRANCE: 'entrance',
  EMERGENCY_EXIT: 'exit',
  CHANNEL: 'corridor',
  COLUMN: 'obstacle',
  NO_PLACEMENT: 'obstacle',
};

export type SeatStatusSets = {
  occupiedSeats?: readonly string[];
  disabledSeats?: readonly string[];
  lockedSeats?: readonly string[];
};

/**
 * 将工作台投影 VenueView 直出为 v2 VenueDocument 与动态席位四态表。
 * - 房间外框与空间特征原生写入 `doc.room` 与 `doc.features`；
 * - 非舞台设备使用 x-* 语义类型并结构化写入 extension.fields；
 * - tableShape 使用英文枚举 'circle' / 'rect'；
 * - 隐藏/移除中的实体与特征不会进入 SDK 文档。
 */
export function viewToVenueDocument(
  view: VenueView,
  status: SeatStatusSets = {},
  contextKey = 'venue',
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  return {document: projectViewGeometry(view, contextKey), seatStates: projectSeatStates(view,status)};
}

/**
 * 席位四态独立于几何，锁定变更不重建三维实例。
 */
export function projectSeatStates(view: VenueView,status: SeatStatusSets) {

  const occupied = new Set(status.occupiedSeats ?? []);
  const disabled = new Set(status.disabledSeats ?? []);
  const locked = new Set(status.lockedSeats ?? []);

  const seatStates = new Map<string, SeatVisualState>();

  for(const item of view.objects){
    if(item.muted||item.removing||!item.entity)continue;
    for(const seat of item.entity.seats){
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

  return seatStates;
}

/**
 * 仅在换图、确认几何或候选变化时构建文档。
 */
export function projectViewGeometry(view: VenueView, contextKey='venue'): VenueDocument {
  const floorId = `${contextKey}:floor`;
  const doc: VenueDocument = {
    id: contextKey,
    name: view.room.name,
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
    features: view.features
      .filter((f) => !f.muted && !f.removing)
      .map((f) => ({
        id: f.businessId ?? f.renderKey,
        floorId,
        role: FEATURE_ROLE_MAP[f.kind] ?? 'boundary',
        name: f.name,
        position: { x: f.x, y: 0, z: f.z },
        rotation: 0,
        width: f.width,
        depth: f.depth,
        /* 若视图项携带 REQ-020 扩展字段则无损透传。 */
        ...('outline' in f && Array.isArray((f as { outline?: unknown }).outline)
          ? { outline: ((f as { outline: { x: number; y: number; z: number }[] }).outline).map((p) => ({ x: p.x, y: p.y, z: p.z })) }
          : {}),
        ...('style' in f && (f as { style?: unknown }).style
          ? { style: { ...(f as { style: Record<string, unknown> }).style } }
          : {}),
        ...('showLabel' in f && typeof (f as { showLabel?: unknown }).showLabel === 'boolean'
          ? { showLabel: (f as { showLabel: boolean }).showLabel }
          : {}),
        ...('locked' in f && typeof (f as { locked?: unknown }).locked === 'boolean'
          ? { locked: (f as { locked: boolean }).locked }
          : {}),
      })),
    floors: [{ id: floorId, name: view.room.name, elevation: 0 }],
    entities: [],
    seats: [],
  };

  for (const item of view.objects) {
    if (item.muted || item.removing || !item.entity) continue;
    const e = item.entity;
    const id = item.businessId ?? item.entityId;
    const rotation = yawRadToClockwiseDeg(e.rotationY);
    const mappedEquip = EQUIPMENT_KIND_MAP[e.kind];
    const kind: EntityKind =
      mappedEquip ?? (e.kind === '剧院式' ? 'rows' : 'table');
    const isCustomEquip = kind.startsWith('x-');
    const entity: VenueEntity = {
      id,
      floorId,
      name: e.name,
      kind,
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
      ...(isCustomEquip
        ? {
            extension: {
              type: 'meeting-equipment',
              version: 1,
              fields: {
                objectType: e.kind,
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

    const cos = Math.cos(e.rotationY);
    const sin = Math.sin(e.rotationY);
    for (const seat of e.seats) {
      doc.seats.push({
        id: seat.seatId,
        anchorId: seat.anchorId,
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
    }
  }
  return doc;
}
