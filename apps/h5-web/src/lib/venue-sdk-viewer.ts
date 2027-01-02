import { equipmentKinds } from '../../../shared/meeting-equipment';
import { equipmentSpecs } from '../../../shared/meeting-equipment';
import { meetingTableParts } from '../../../shared/meeting-geometry';
import {
  type EntityKind,
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
} from '@itagan/venue-engine';
import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import { toSdkSpatialFeature } from '../../../shared/spatial-feature-projection';
import {
  createEntityRegistry,
  createSceneViewer,
} from '@itagan/venue-engine/profiles';
import type { EntityRenderContext } from '@itagan/venue-engine/viewer';
import type { VenueSceneDocument } from '../types/seating';
import type { ProjectedSeat } from './seating-projection';
import { computeSeatFacingYaw } from './three-furniture';

type PixiViewerOptions = NonNullable<Parameters<typeof createSceneViewer>[1]>;

export const h5SeatColors = {
  available: '#cbd5e1',
  assigned: '#10b981',
  vip: '#3b82f6',
  locked: '#f59e0b',
  disabled: '#64748b',
} as const;

export type H5SeatColorKey = keyof typeof h5SeatColors;

/**
 * 统一计算席位在 H5 2D/3D 中的调色板键。
 * 全量挂载与增量更新共用同一判定，避免状态刷新时 VIP 蓝标被误降级为普通已排绿色。
 */
export function seatColorKey(seat: ProjectedSeat): H5SeatColorKey {
  const isVip =
    seat.status === 'occupied' &&
    Boolean(
      seat.person?.vipLevel &&
        seat.person.vipLevel !== 'NORMAL' &&
        seat.person.vipLevel !== 'STANDARD',
    );
  if (isVip) return 'vip';
  return seat.status === 'occupied' ? 'assigned' : seat.status;
}

const EQUIPMENT_KIND_MAP: Record<string, EntityKind> = equipmentKinds;

/**
 * 将 H5 查座端米制场景与投影席位直出为 v2 VenueDocument 与四态 SeatVisualState 表。
 * 房间外框与空间特征原生写入 `doc.room` 与 `doc.features`；
 * 非舞台设备使用 x-* 语义类型并结构化写入 extension.fields。
 */
export function buildH5VenueDocument(
  scene: VenueSceneDocument,
  seats: readonly ProjectedSeat[] = [],
  options: { showZones?: boolean } = {},
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  const showZones = options.showZones !== false;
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
    features: scene.features
      .filter((f) => showZones || f.kind !== 'ZONE')
      .map((f) => toSdkSpatialFeature(f, floorId)),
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
        // 3D 自定义顶点色模型（圆桌/长桌/舞台/大屏/演讲台/音控台/摄像机/签到台）需传浅白避免 instanceColor 压暗固有色。
        color:
          kind === 'stage' ||
          isCustomEquip ||
          (kind === 'table' && e.kind !== 'U_SHAPE' && e.kind !== 'CLASSROOM' && e.kind !== 'VIP_SOFA')
            ? '#f8fafc'
            : '#314d69',
        tableShape: e.kind === 'ROUND_TABLE' ? 'circle' : 'rect',
        parts: meetingTableParts(e),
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
  const entityById = new Map(scene.entities.map((e) => [e.entityId, e]));
  const focalStageEntity =
    scene.entities.find((e) => e.kind === 'STAGE') ??
    scene.entities.find((e) => e.kind === 'SCREEN');
  const focalStage = focalStageEntity
    ? { x: focalStageEntity.x, z: focalStageEntity.z }
    : undefined;

  for (const seat of seats) {
    const owner = entityById.get(seat.entityId);
    /*
     * 朝向约定桥接：
     * - SDK（@itagan/venue-engine / @itagan/venue-three）默认座椅正面朝向 -Z（靠背在 +Z），
     *   故 `rotation = 0°` 面向正北（舞台方向），与 THEATER / U_SHAPE 桌体朝向一致；
     * - `computeSeatFacingYaw` 来自 `three-furniture.ts`，其旧椅模约定正面朝向 +Z（靠背在 -Z），
     *   转换为 SDK 角度时必须加 180° 并归一化到 (-180, 180]，否则圆桌/长桌/课桌座椅全部背对桌子。
     */
    let facingDeg: number;
    if (owner && (owner.kind === 'THEATER' || owner.kind === 'U_SHAPE')) {
      facingDeg = yawRadToClockwiseDeg(owner.rotationY);
    } else {
      const rawDeg = yawRadToClockwiseDeg(computeSeatFacingYaw(seat, owner, focalStage)) + 180;
      const wrapped = ((((rawDeg + 180) % 360) + 360) % 360) - 180;
      facingDeg = wrapped === -180 ? 180 : wrapped;
    }
    doc.seats.push({
      id: seat.seatId,
      anchorId: seat.anchorId,
      entityId: seat.entityId,
      floorId,
      position: { x: seat.x, y: 0, z: seat.z },
      rotation: facingDeg,
      rowLabel: '',
      seatLabel: seat.code,
      styleId: 'seat',
      accessible: false,
      companion: false,
      aisleBefore: false,
      ...(seat.disabled ? { disabled: true } : {}),
    });
    seatStates.set(seat.seatId, { colorKey: seatColorKey(seat) });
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
 * 计算 H5 2D 画布的设备像素比上限（1～2）：
 * SDK `profile: 'compact'` 默认 `renderProfile: 'compact'` 会把画布锁定在 1× 且关闭 MSAA，
 * 在高 DPR 手机上会出现明显锯齿与座位发虚；
 * 显式将上限设为 `min(2, max(1, dpr))` 可在保持移动显存可控的同时显著提升清晰度。
 */
function resolveH5MaxResolution(): number {
  const dpr = globalThis.devicePixelRatio;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.min(2, Math.max(1, safeDpr));
}

/**
 * 为 H5 移动端查座创建 Pixi Viewer：
 * - 复用 venue-engine `profile: 'compact'` 的显存预算（4MB/12MB/2MB）
 *   与默认 `onTexturePressure -> trimCaches()` 策略，并直传 `entityRegistry`；
 * - 显式覆盖 `renderProfile: 'auto'` 与 `maxResolution`（最高 2×），在常规会场启用 MSAA 与高清渲染，
 *   万人以上触摸或低内存设备仍由 SDK 自动切换至 compact 管线并保留最高 2× 分辨率；
 * - 开启 `lod.seatLabelPolicy: 'settle'` 与 `deferDetailDuringTransition: true`，兼顾缩放流畅度与停稳后清晰度；
 * - 设置 `minHitRadiusPx: 12` 改善移动端全景下的点选容错。
 */
export function createCompactH5Viewer(
  doc: VenueDocument,
  options: PixiViewerOptions = {},
) {
  return createSceneViewer(doc, {
    profile: 'compact',
    renderProfile: 'auto',
    maxResolution: resolveH5MaxResolution(),
    minHitRadiusPx: 12,
    entityRegistry: h5EntityRegistry,
    ...options,
    lod: {
      deferDetailDuringTransition: true,
      seatLabelPolicy: 'settle',
      detailLabelMinScale: 1.65,
      ...options.lod,
    },
  });
}
